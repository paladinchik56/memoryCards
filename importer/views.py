"""Website pages of the AI import: upload, progress, review (design variant D),
source viewer, and the AI settings in the profile."""
import json
from datetime import timedelta

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.files.storage import default_storage
from django.db.models import Count
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_POST

from cards.images import clean_masks
from cards.models import Collection
from web.i18n import get_language, strings, tr

from . import keystore, pipeline, providers, sources
from .models import AiSettings, DraftCard, ImportJob

KIND_KEYS = {k: f'imp_kind_{k}' for k, _ in DraftCard.KINDS}


STALE = timedelta(minutes=10)  # a running job not updated for this long was cut off by a server restart


def _job(request, uuid):
    job = get_object_or_404(ImportJob, user=request.user, uuid=uuid)
    if job.status in (ImportJob.PENDING, ImportJob.RUNNING) and timezone.now() - job.updated_at > STALE:
        job.status, job.error = ImportJob.FAILED, 'interrupted'
        job.save(update_fields=['status', 'error', 'updated_at'])
    return job


def _error_text(request, code):
    t = strings(request)
    return t.get(f'imp_err_{code}', t['imp_err_internal'])


def fragment(text, quote, around=350):
    """(before, quote, after) around the quote in a text page, for highlighting; None if not found."""
    if not text:
        return None
    i = text.find(quote) if quote else -1
    if i < 0 and quote:
        i = text.lower().find(quote[:40].lower())
        quote = text[i:i + len(quote)] if i >= 0 else quote
    if i < 0:
        return (text[:around * 2] + ('…' if len(text) > around * 2 else ''), '', '')
    start, end = max(0, i - around), min(len(text), i + len(quote) + around)
    return (('…' if start else '') + text[start:i], text[i:i + len(quote)], text[i + len(quote):end] + ('…' if end < len(text) else ''))


def _provider_line(request):
    """What will do the import: the user's key or the server's, or nothing."""
    own = AiSettings.objects.filter(user=request.user).first()
    if own and own.key_encrypted:
        name = dict(AiSettings.PROVIDERS)[own.provider]
        return tr(request, 'imp_using_own', provider=name, model=own.model or providers.DEFAULT_MODELS[own.provider] or '—'), True
    if settings.AI_SERVER_KEY:
        return tr(request, 'imp_using_server', n=providers.server_pages_left(request.user)), True
    return strings(request)['imp_no_provider'], False


@login_required
def new(request):
    topics = Collection.objects.filter(owner=request.user).order_by('name')
    line, ready = _provider_line(request)
    error = None
    if request.method == 'POST':
        files = request.FILES.getlist('files')
        kinds = {sources.kind_of(f.name) for f in files}
        if not files:
            error = strings(request)['imp_err_nofile']
        elif None in kinds or len(kinds) > 1 or (kinds != {'images'} and len(files) > 1):
            error = strings(request)['imp_err_format']
        elif sum(f.size for f in files) > settings.AI_IMPORT_MAX_BYTES:
            error = strings(request)['imp_err_size']
        elif not ready:
            error = strings(request)['imp_no_provider']
        else:
            target = topics.filter(uuid=request.POST.get('topic') or None).first() if request.POST.get('topic') else None
            names = ', '.join(f.name for f in files)
            job = ImportJob.objects.create(
                user=request.user, filename=names[:255], kind=kinds.pop(), target=target,
                language=request.POST.get('language') if request.POST.get('language') in pipeline.LANGUAGES else 'ru',
            )
            pipeline.start(job.pk, [f.read() for f in files])
            return redirect('importer:job', uuid=job.uuid)
    jobs = ImportJob.objects.filter(user=request.user).annotate(n=Count('drafts'))[:10]
    return render(request, 'importer/new.html', {
        'tab': 'library', 'topics': topics, 'jobs': jobs, 'provider_line': line, 'ready': ready, 'error': error,
        'lang_default': get_language(request),
    })


@login_required
def job(request, uuid):
    job = _job(request, uuid)
    if job.status in (ImportJob.PENDING, ImportJob.RUNNING):
        progress = tr(request, 'imp_progress', done=job.pages_done, total=job.pages_total, cards=job.drafts.count()) \
            if job.pages_total else strings(request)['imp_preparing']
        return render(request, 'importer/progress.html', {'tab': 'library', 'job': job, 'progress': progress})
    drafts = list(job.drafts.select_related('page'))
    if job.status == ImportJob.FAILED and not drafts:
        return render(request, 'importer/progress.html', {'tab': 'library', 'job': job, 'error': _error_text(request, job.error)})
    t = strings(request)
    current = None
    if drafts:
        try:
            pos = int(request.GET.get('c', drafts[0].position))
        except ValueError:
            pos = drafts[0].position
        current = next((d for d in drafts if d.position == pos), drafts[0])
    counts = {k: sum(1 for d in drafts if d.kind == k) for k in KIND_KEYS}
    return render(request, 'importer/review.html', {
        'tab': 'library', 'job': job, 'drafts': drafts, 'current': current,
        'kind_labels': {k: t[v] for k, v in KIND_KEYS.items()},
        'counts': counts, 'duplicates': sum(1 for d in drafts if d.duplicate),
        'selected': sum(1 for d in drafts if d.selected and not d.added),
        'topics': Collection.objects.filter(owner=request.user).order_by('name'),
        'masks_json': json.dumps(current.masks) if current else '[]',
        'fragment': fragment(current.page.text, current.quote) if current and current.page and not current.page.image else None,
        'error': _error_text(request, job.error) if job.status == ImportJob.FAILED else None,
    })


@login_required
def status(request, uuid):
    job = _job(request, uuid)
    return JsonResponse({'status': job.status, 'done': job.pages_done, 'total': job.pages_total, 'cards': job.drafts.count()})


def _draft(request, uuid, pos):
    return get_object_or_404(DraftCard, job__user=request.user, job__uuid=uuid, position=pos)


@login_required
@require_POST
def draft_update(request, uuid, pos):
    """Autosave from the review page: any of question, answer, kind, selected, masks."""
    d = _draft(request, uuid, pos)
    fields = []
    for name in ('question', 'answer'):
        if name in request.POST:
            setattr(d, name, request.POST[name].strip())
            fields.append(name)
    if request.POST.get('kind') in KIND_KEYS:
        d.kind = request.POST['kind']
        fields.append('kind')
    if 'selected' in request.POST:
        d.selected = request.POST['selected'] == '1'
        fields.append('selected')
    if 'masks' in request.POST:
        try:
            d.masks = clean_masks(json.loads(request.POST['masks']))
        except ValueError:
            return JsonResponse({'ok': False}, status=400)
        fields.append('masks')
    if fields:
        d.save(update_fields=fields)
    selected = d.job.drafts.filter(selected=True, added=False).count()
    return JsonResponse({'ok': True, 'selected': selected, 'edited': d.question != d.ai_question or d.answer != d.ai_answer})


@login_required
@require_POST
def draft_select_all(request, uuid):
    job = _job(request, uuid)
    job.drafts.filter(added=False).update(selected=request.POST.get('selected') == '1')
    return redirect(reverse('importer:job', args=[job.uuid]) + '?c=' + request.POST.get('c', ''))


@login_required
@require_POST
def draft_action(request, uuid, pos):
    """revert / shorter / precise / take / keep."""
    d = _draft(request, uuid, pos)
    op = request.POST.get('op')
    if op == 'revert':
        d.question, d.answer, d.proposal = d.ai_question, d.ai_answer, ''
        d.save(update_fields=['question', 'answer', 'proposal'])
    elif op in pipeline.REWRITE:
        try:
            pipeline.rewrite(request.user, d, op)
        except providers.ProviderError as e:
            messages.info(request, _error_text(request, e.code))
    elif op == 'take' and d.proposal:
        d.answer, d.proposal = d.proposal, ''
        d.save(update_fields=['answer', 'proposal'])
    elif op == 'keep':
        d.proposal = ''
        d.save(update_fields=['proposal'])
    return redirect(reverse('importer:job', args=[uuid]) + f'?c={d.position}')


@login_required
@require_POST
def add(request, uuid):
    job = _job(request, uuid)
    target = None
    value = request.POST.get('topic', '')
    if value == 'new':
        name = request.POST.get('new_name', '').strip() or job.filename.rsplit('.', 1)[0][:100]
        target = Collection.objects.create(owner=request.user, name=name)
    elif value:
        target = Collection.objects.filter(owner=request.user, uuid=value).first()
    n = pipeline.add_cards(job, target, request.POST.get('blitz') == '1')
    if target and target != job.target:
        job.target = target
        job.save(update_fields=['target'])
    messages.success(request, tr(request, 'imp_added', n=n))
    if target:
        return redirect('web:topic', token=target.share_token)
    return redirect('web:no_topic')


@login_required
@require_POST
def delete(request, uuid):
    job = _job(request, uuid)
    for name in job.pages.exclude(image='').values_list('image', flat=True):
        default_storage.delete(name)
    for name in job.drafts.filter(added=False).exclude(image='').values_list('image', flat=True):
        default_storage.delete(name)
    job.delete()
    return redirect('importer:new')


@login_required
def source(request, uuid, number):
    job = _job(request, uuid)
    page = job.pages.filter(number=number).first()
    if page is None:
        raise Http404
    drafts = list(page.drafts.all())
    return render(request, 'importer/source.html', {
        'tab': 'library', 'job': job, 'page': page, 'drafts': drafts,
        'prev': number - 1 if number > 1 else None, 'next': number + 1 if number < job.pages_total else None,
        'highlight': next((d for d in drafts if str(d.position) == request.GET.get('c')), None),
        'fragments': [(d, fragment(page.text, d.quote)) for d in drafts] if not page.image else [],
        'thumbs': job.pages.annotate(n=Count('drafts')).values('number', 'n'),
    })


@login_required
def ai_settings(request):
    t = strings(request)
    own, _ = AiSettings.objects.get_or_create(user=request.user)
    models_list = request.session.get('ai_models') or []
    if request.method == 'POST':
        op = request.POST.get('op', 'save')
        if op == 'remove':
            own.key_encrypted, own.key_hint, own.model = '', '', ''
            own.save()
            request.session.pop('ai_models', None)
            messages.success(request, t['ai_removed'])
            return redirect('importer:settings')
        provider = request.POST.get('provider')
        if provider not in providers.CLASSES:
            provider = own.provider
        key = request.POST.get('key', '').strip()
        if provider != own.provider and not key:
            own.key_encrypted, own.key_hint = '', ''
        own.provider = provider
        if key:
            own.key_encrypted, own.key_hint = keystore.encrypt(key), '…' + key[-4:]
        own.model = request.POST.get('model', '').strip()[:100]
        current_key = keystore.decrypt(own.key_encrypted)
        if current_key:
            # Checking the key = listing the models it can use.
            try:
                models_list = providers.make(own.provider, current_key).list_models()
                request.session['ai_models'] = models_list
                if not own.model or own.model not in models_list:
                    default = providers.DEFAULT_MODELS[own.provider]
                    own.model = default if default in models_list else (models_list[0] if models_list else own.model)
                messages.success(request, t['ai_key_ok'])
            except providers.ProviderError as e:
                messages.info(request, _error_text(request, e.code))
        own.save()
        return redirect('importer:settings')
    return render(request, 'importer/settings.html', {
        'tab': 'profile', 'own': own, 'providers': AiSettings.PROVIDERS, 'models': models_list,
        'server_key': bool(settings.AI_SERVER_KEY), 'server_pages': settings.AI_SERVER_DAILY_PAGES,
    })
