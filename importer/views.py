"""Website pages of the AI import: upload, progress, review (design variant D),
source viewer, and the AI settings in the profile."""
import json

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db.models import Count
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.views.decorators.http import require_POST

from cards.models import Collection
from web.i18n import get_language, strings, tr

from . import pipeline, providers, services
from .models import AiSettings, DraftCard, ImportJob

KIND_KEYS = {k: f'imp_kind_{k}' for k in services.KINDS}


def _job(request, uuid):
    job = services.get_job(request.user, uuid)
    if job is None:
        raise Http404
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
    st = services.provider_status(request.user)
    if st['source'] == 'own':
        return tr(request, 'imp_using_own', provider=st['provider_name'], model=st['model'] or '—'), True
    if st['source'] == 'server':
        return tr(request, 'imp_using_server', n=st['pages_left']), True
    return strings(request)['imp_no_provider'], False


@login_required
def new(request):
    topics = Collection.objects.filter(owner=request.user).order_by('name')
    line, ready = _provider_line(request)
    error = None
    if request.method == 'POST':
        job, code = services.start_import(request.user, request.FILES.getlist('files'),
                                          request.POST.get('topic') or None, request.POST.get('language'))
        if job:
            return redirect('importer:job', uuid=job.uuid)
        error = strings(request)['imp_no_provider' if code == 'no_provider' else f'imp_err_{code}']
    services.expire_stale(request.user)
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
    if not services.update_draft(d, request.POST):
        return JsonResponse({'ok': False}, status=400)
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
    try:
        services.draft_action(request.user, d, request.POST.get('op'))
    except providers.ProviderError as e:
        messages.info(request, _error_text(request, e.code))
    return redirect(reverse('importer:job', args=[uuid]) + f'?c={d.position}')


@login_required
@require_POST
def add(request, uuid):
    job = _job(request, uuid)
    n, target = services.add_cards(job, request.POST.get('topic', ''), request.POST.get('new_name', ''),
                                   request.POST.get('blitz') == '1')
    messages.success(request, tr(request, 'imp_added', n=n))
    if target:
        return redirect('web:topic', token=target.share_token)
    return redirect('web:no_topic')


@login_required
@require_POST
def delete(request, uuid):
    services.delete_job(_job(request, uuid))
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
    if request.method == 'POST':
        if request.POST.get('op') == 'remove':
            services.remove_ai_key(request.user)
            request.session.pop('ai_models', None)
            messages.success(request, t['ai_removed'])
            return redirect('importer:settings')
        try:
            own, models_list = services.save_ai_settings(
                request.user, request.POST.get('provider'), request.POST.get('key'), request.POST.get('model'))
            request.session['ai_models'] = models_list
            if models_list:
                messages.success(request, t['ai_key_ok'])
        except providers.ProviderError as e:
            messages.info(request, _error_text(request, e.code))
        return redirect('importer:settings')
    return render(request, 'importer/settings.html', {
        'tab': 'profile', 'own': own, 'providers': AiSettings.PROVIDERS, 'models': request.session.get('ai_models') or [],
        'server_key': bool(settings.AI_SERVER_KEY), 'server_pages': settings.AI_SERVER_DAILY_PAGES,
    })
