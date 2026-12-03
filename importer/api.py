"""AI import for the app (/api/import/..., token auth like the rest of api/).

The app is offline-first, but an import needs the server: the app uploads the
file, polls the job, edits drafts here, and after "Add" runs a normal sync to
get the new cards. Pictures are names under /media/ (like card images).

  GET    import/                       {provider: {...}, jobs: [job]}
  POST   import/                       multipart files[], topic, language -> job (201)
  GET    import/<uuid>/                job + drafts (+ pages list without text)
  DELETE import/<uuid>/
  GET    import/<uuid>/pages/          pages with text and the drafts on each
  PATCH  import/<uuid>/d/<pos>/        {question, answer, kind, selected, masks} -> draft
  POST   import/<uuid>/d/<pos>/action/ {op: shorter|precise|take|keep|revert} -> draft
  POST   import/<uuid>/select/         {selected: bool}
  POST   import/<uuid>/add/            {topic: uuid|'new'|'', new_name, blitz} -> {added, collection}
  GET    ai-settings/                  {provider, key_hint, model, providers, server}
  POST   ai-settings/                  {provider, key, model} or {remove: true} -> same + models
Errors: {"error": code}; the codes are the imp_err_* strings of the website.
"""
from django.conf import settings
from django.db.models import Count
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import providers, services
from .models import AiSettings, DraftCard, ImportJob


def _job_json(job, cards=None):
    return {
        'uuid': str(job.uuid), 'filename': job.filename, 'kind': job.kind, 'status': job.status, 'error': job.error,
        'pages_total': job.pages_total, 'pages_done': job.pages_done, 'created_at': job.created_at.isoformat(),
        'target': str(job.target.uuid) if job.target_id else None,
        'card_count': cards if cards is not None else job.drafts.count(),
    }


def _draft_json(d):
    return {
        'position': d.position, 'kind': d.kind, 'page': d.page.number if d.page_id else None,
        'question': d.question, 'answer': d.answer, 'ai_question': d.ai_question, 'ai_answer': d.ai_answer,
        'proposal': d.proposal, 'quote': d.quote, 'quote_boxes': d.quote_boxes, 'confidence': d.confidence,
        'image': d.image or None, 'masks': d.masks, 'selected': d.selected, 'duplicate': d.duplicate, 'added': d.added,
    }


def _page_json(p, text=False):
    out = {'number': p.number, 'title': p.title, 'image': p.image or None, 'width': p.width, 'height': p.height}
    if text:
        out['text'] = p.text
    return out


def _get(request, uuid):
    job = services.get_job(request.user, uuid)
    if job is None:
        return None, Response({'error': 'not_found'}, status=404)
    return job, None


@api_view(['GET', 'POST'])
def jobs(request):
    if request.method == 'POST':
        job, code = services.start_import(request.user, request.FILES.getlist('files'),
                                          request.data.get('topic') or None, request.data.get('language', 'ru'))
        if job is None:
            return Response({'error': code}, status=400)
        job.refresh_from_db()
        return Response(_job_json(job), status=201)
    services.expire_stale(request.user)
    rows = ImportJob.objects.filter(user=request.user).select_related('target').annotate(n=Count('drafts'))[:20]
    return Response({'provider': services.provider_status(request.user), 'jobs': [_job_json(j, j.n) for j in rows]})


@api_view(['GET', 'DELETE'])
def job_detail(request, uuid):
    job, err = _get(request, uuid)
    if err:
        return err
    if request.method == 'DELETE':
        services.delete_job(job)
        return Response(status=204)
    drafts = list(job.drafts.select_related('page'))
    return Response({**_job_json(job, len(drafts)), 'drafts': [_draft_json(d) for d in drafts],
                     'pages': [_page_json(p) for p in job.pages.all()]})


@api_view(['GET'])
def job_pages(request, uuid):
    job, err = _get(request, uuid)
    if err:
        return err
    on_page = {}
    for d in job.drafts.select_related('page').exclude(page=None):
        on_page.setdefault(d.page.number, []).append({'position': d.position, 'question': d.question, 'quote_boxes': d.quote_boxes, 'quote': d.quote})
    return Response([{**_page_json(p, text=True), 'drafts': on_page.get(p.number, [])} for p in job.pages.all()])


def _draft(job, pos):
    return job.drafts.select_related('page').filter(position=pos).first()


@api_view(['PATCH'])
def draft_update(request, uuid, pos):
    job, err = _get(request, uuid)
    if err:
        return err
    d = _draft(job, pos)
    if d is None:
        return Response({'error': 'not_found'}, status=404)
    if not services.update_draft(d, request.data):
        return Response({'error': 'bad_masks'}, status=400)
    return Response(_draft_json(d))


@api_view(['POST'])
def draft_action(request, uuid, pos):
    job, err = _get(request, uuid)
    if err:
        return err
    d = _draft(job, pos)
    if d is None:
        return Response({'error': 'not_found'}, status=404)
    try:
        services.draft_action(request.user, d, request.data.get('op'))
    except providers.ProviderError as e:
        return Response({'error': e.code}, status=502)
    return Response(_draft_json(d))


@api_view(['POST'])
def select_all(request, uuid):
    job, err = _get(request, uuid)
    if err:
        return err
    job.drafts.filter(added=False).update(selected=bool(request.data.get('selected')))
    return Response({'selected': job.drafts.filter(selected=True, added=False).count()})


@api_view(['POST'])
def add(request, uuid):
    job, err = _get(request, uuid)
    if err:
        return err
    n, target = services.add_cards(job, request.data.get('topic') or '', request.data.get('new_name', ''),
                                   bool(request.data.get('blitz')))
    return Response({'added': n, 'collection': str(target.uuid) if target else None})


def _settings_json(own, models=None):
    return {
        'provider': own.provider if own else AiSettings.ANTHROPIC, 'key_hint': own.key_hint if own else '',
        'model': own.model if own else '', 'models': models or [],
        'providers': [{'value': v, 'name': n} for v, n in AiSettings.PROVIDERS],
        'server': {'available': bool(settings.AI_SERVER_KEY), 'daily_pages': settings.AI_SERVER_DAILY_PAGES},
    }


@api_view(['GET', 'POST'])
def ai_settings(request):
    if request.method == 'POST':
        if request.data.get('remove'):
            services.remove_ai_key(request.user)
        else:
            try:
                own, models = services.save_ai_settings(request.user, request.data.get('provider'),
                                                        request.data.get('key'), request.data.get('model'))
                return Response(_settings_json(own, models))
            except providers.ProviderError as e:
                return Response({**_settings_json(AiSettings.objects.filter(user=request.user).first()), 'error': e.code})
    return Response(_settings_json(AiSettings.objects.filter(user=request.user).first()))
