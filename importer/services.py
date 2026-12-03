"""What the website (views.py) and the app API (api.py) do the same way."""
import json
import uuid as uuid_lib
from datetime import timedelta

from django.conf import settings
from django.core.files.storage import default_storage
from django.utils import timezone

from cards.images import clean_masks
from cards.models import Collection

from . import keystore, pipeline, providers, sources
from .models import AiSettings, DraftCard, ImportJob

KINDS = [k for k, _ in DraftCard.KINDS]
STALE = timedelta(minutes=10)  # a running job not updated for this long was cut off by a server restart


def _uuid(value):
    try:
        return uuid_lib.UUID(str(value))
    except (TypeError, ValueError, AttributeError):
        return None


def own_topic(user, value):
    key = _uuid(value)
    return Collection.objects.filter(owner=user, uuid=key).first() if key else None


def get_job(user, uuid):
    """The user's job, or None. A job cut off by a restart is marked as failed here."""
    key = _uuid(uuid)
    job = ImportJob.objects.filter(user=user, uuid=key).first() if key else None
    if job and job.status in (ImportJob.PENDING, ImportJob.RUNNING) and timezone.now() - job.updated_at > STALE:
        job.status, job.error = ImportJob.FAILED, 'interrupted'
        job.save(update_fields=['status', 'error', 'updated_at'])
    return job


def expire_stale(user):
    """Jobs cut off by a server restart stop showing as running."""
    ImportJob.objects.filter(user=user, status__in=[ImportJob.PENDING, ImportJob.RUNNING],
                             updated_at__lt=timezone.now() - STALE).update(status=ImportJob.FAILED, error='interrupted')


def provider_status(user):
    """Which key an import would use: {'source': 'own'|'server'|None, provider, model, pages_left}."""
    own = AiSettings.objects.filter(user=user).first()
    if own and own.key_encrypted:
        return {'source': 'own', 'provider': own.provider, 'provider_name': dict(AiSettings.PROVIDERS)[own.provider],
                'model': own.model or providers.DEFAULT_MODELS[own.provider] or '', 'pages_left': None}
    if settings.AI_SERVER_KEY:
        return {'source': 'server', 'provider': settings.AI_SERVER_PROVIDER, 'provider_name': '', 'model': '',
                'pages_left': providers.server_pages_left(user)}
    return {'source': None, 'provider': '', 'provider_name': '', 'model': '', 'pages_left': None}


def start_import(user, files, topic_uuid=None, language='ru'):
    """Check the upload and start the job. Returns (job, None) or (None, error code)."""
    kinds = {sources.kind_of(f.name) for f in files}
    if not files:
        return None, 'nofile'
    if None in kinds or len(kinds) > 1 or (kinds != {'images'} and len(files) > 1):
        return None, 'format'
    if sum(f.size for f in files) > settings.AI_IMPORT_MAX_BYTES:
        return None, 'size'
    if provider_status(user)['source'] is None:
        return None, 'no_provider'
    target = own_topic(user, topic_uuid)
    job = ImportJob.objects.create(
        user=user, filename=', '.join(f.name for f in files)[:255], kind=kinds.pop(), target=target,
        language=language if language in pipeline.LANGUAGES else 'ru',
    )
    pipeline.start(job.pk, [f.read() for f in files])
    return job, None


def update_draft(draft, data):
    """Apply edits (question, answer, kind, selected, masks); returns False on bad masks."""
    fields = []
    for name in ('question', 'answer'):
        if isinstance(data.get(name), str):
            setattr(draft, name, data[name].strip())
            fields.append(name)
    if data.get('kind') in KINDS:
        draft.kind = data['kind']
        fields.append('kind')
    if 'selected' in data:
        draft.selected = data['selected'] in (True, '1', 1, 'true')
        fields.append('selected')
    if 'masks' in data:
        masks = data['masks']
        if isinstance(masks, str):
            try:
                masks = json.loads(masks)
            except ValueError:
                return False
        draft.masks = clean_masks(masks)
        fields.append('masks')
    if fields:
        draft.save(update_fields=fields)
    return True


def draft_action(user, draft, op):
    """revert / shorter / precise / take / keep. Raises ProviderError for the AI ones."""
    if op == 'revert':
        draft.question, draft.answer, draft.proposal = draft.ai_question, draft.ai_answer, ''
        draft.save(update_fields=['question', 'answer', 'proposal'])
    elif op in pipeline.REWRITE:
        pipeline.rewrite(user, draft, op)
    elif op == 'take' and draft.proposal:
        draft.answer, draft.proposal = draft.proposal, ''
        draft.save(update_fields=['answer', 'proposal'])
    elif op == 'keep':
        draft.proposal = ''
        draft.save(update_fields=['proposal'])


def add_cards(job, topic, new_name='', in_blitz=False):
    """topic: a collection uuid, 'new' or ''. Returns (added, target collection or None)."""
    target = None
    if topic == 'new':
        name = (new_name or '').strip() or job.filename.rsplit('.', 1)[0]
        target = Collection.objects.create(owner=job.user, name=name[:Collection._meta.get_field('name').max_length])
    elif topic:
        target = own_topic(job.user, topic)
    n = pipeline.add_cards(job, target, in_blitz)
    if target and target != job.target:
        job.target = target
        job.save(update_fields=['target'])
    return n, target


def delete_job(job):
    for name in job.pages.exclude(image='').values_list('image', flat=True):
        default_storage.delete(name)
    for name in job.drafts.filter(added=False).exclude(image='').values_list('image', flat=True):
        default_storage.delete(name)
    job.delete()


def save_ai_settings(user, provider, key, model):
    """Save the user's AI settings; with a key, check it by listing its models.
    Returns (settings, models list); raises ProviderError when the key doesn't work (settings are saved anyway)."""
    own, _ = AiSettings.objects.get_or_create(user=user)
    if provider not in providers.CLASSES:
        provider = own.provider
    key = (key or '').strip()
    if provider != own.provider and not key:
        own.key_encrypted, own.key_hint = '', ''
    own.provider = provider
    if key:
        own.key_encrypted, own.key_hint = keystore.encrypt(key), '…' + key[-4:]
    own.model = (model or '').strip()[:100]
    models = []
    current = keystore.decrypt(own.key_encrypted)
    try:
        if current:
            models = providers.make(own.provider, current).list_models()
            if not own.model or own.model not in models:
                default = providers.DEFAULT_MODELS[own.provider]
                own.model = default if default in models else (models[0] if models else own.model)
    finally:
        own.save()
    return own, models


def remove_ai_key(user):
    AiSettings.objects.filter(user=user).update(key_encrypted='', key_hint='', model='')
