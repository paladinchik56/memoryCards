"""AI providers behind one small interface, so the import works the same with
Claude or OpenAI: extract(system, parts, schema) -> parsed JSON.

parts: [('text', str) | ('image', bytes, mime)]. The server prepares text and
page pictures itself, so no provider-specific document handling is needed.
"""
import base64
import json
from dataclasses import dataclass

from django.conf import settings
from django.utils import timezone

from . import keystore
from .models import AiSettings, ImportJob

DEFAULT_MODELS = {AiSettings.ANTHROPIC: 'claude-opus-5-5', AiSettings.OPENAI: ''}


class ProviderError(Exception):
    """code: auth, quota, rate, refusal, too_long, bad_request, network, server, no_provider, no_model, limit."""

    def __init__(self, code, detail=''):
        super().__init__(f'{code}: {detail}' if detail else code)
        self.code = code
        self.detail = detail


class Claude:
    name = AiSettings.ANTHROPIC

    def __init__(self, key, model):
        import anthropic

        self.anthropic = anthropic
        self.client = anthropic.Anthropic(api_key=key, max_retries=3)
        self.model = model or DEFAULT_MODELS[self.name]

    def _errors(self, call):
        a = self.anthropic
        try:
            return call()
        except (a.AuthenticationError, a.PermissionDeniedError) as e:
            raise ProviderError('auth', str(e))
        except a.RateLimitError as e:
            raise ProviderError('rate', str(e))
        except a.BadRequestError as e:
            raise ProviderError('quota' if 'credit' in str(e).lower() else 'bad_request', str(e))
        except a.APIConnectionError as e:
            raise ProviderError('network', str(e))
        except a.APIStatusError as e:
            raise ProviderError('server', str(e))

    def extract(self, system, parts, schema):
        content = []
        for p in parts:
            if p[0] == 'text':
                content.append({'type': 'text', 'text': p[1]})
            else:
                content.append({'type': 'image', 'source': {
                    'type': 'base64', 'media_type': p[2], 'data': base64.standard_b64encode(p[1]).decode()}})

        def call():
            # Streaming: a batch of pages can produce a long answer. "default" fallbacks
            # retry on another model if this one declines for policy reasons.
            with self.client.beta.messages.stream(
                model=self.model, max_tokens=32000, system=system,
                messages=[{'role': 'user', 'content': content}],
                output_config={'effort': 'medium', 'format': {'type': 'json_schema', 'schema': schema}},
                betas=['server-side-fallback-2026-07-01'], fallbacks='default',
            ) as stream:
                return stream.get_final_message()

        msg = self._errors(call)
        if msg.stop_reason == 'refusal':
            raise ProviderError('refusal')
        if msg.stop_reason == 'max_tokens':
            raise ProviderError('too_long')
        text = next((b.text for b in msg.content if b.type == 'text'), '')
        try:
            return json.loads(text)
        except ValueError:
            raise ProviderError('server', 'invalid JSON')

    def list_models(self):
        return self._errors(lambda: sorted((m.id for m in self.client.models.list()), reverse=True))


class OpenAI:
    name = AiSettings.OPENAI
    SKIP = ('embedding', 'tts', 'whisper', 'dall-e', 'moderation', 'audio', 'realtime', 'transcribe', 'image', 'search', 'babbage', 'davinci')

    def __init__(self, key, model):
        import openai

        self.openai = openai
        self.client = openai.OpenAI(api_key=key, max_retries=3)
        self.model = model

    def _errors(self, call):
        o = self.openai
        try:
            return call()
        except (o.AuthenticationError, o.PermissionDeniedError) as e:
            raise ProviderError('auth', str(e))
        except o.RateLimitError as e:
            raise ProviderError('quota' if 'insufficient_quota' in str(e) else 'rate', str(e))
        except o.BadRequestError as e:
            raise ProviderError('bad_request', str(e))
        except o.APIConnectionError as e:
            raise ProviderError('network', str(e))
        except o.APIStatusError as e:
            raise ProviderError('server', str(e))

    def extract(self, system, parts, schema):
        if not self.model:
            raise ProviderError('no_model')
        content = []
        for p in parts:
            if p[0] == 'text':
                content.append({'type': 'text', 'text': p[1]})
            else:
                url = f'data:{p[2]};base64,' + base64.standard_b64encode(p[1]).decode()
                content.append({'type': 'image_url', 'image_url': {'url': url}})
        resp = self._errors(lambda: self.client.chat.completions.create(
            model=self.model,
            messages=[{'role': 'system', 'content': system}, {'role': 'user', 'content': content}],
            response_format={'type': 'json_schema', 'json_schema': {'name': 'result', 'schema': schema, 'strict': True}},
        ))
        choice = resp.choices[0]
        if getattr(choice.message, 'refusal', None):
            raise ProviderError('refusal')
        if choice.finish_reason == 'length':
            raise ProviderError('too_long')
        try:
            return json.loads(choice.message.content or '')
        except ValueError:
            raise ProviderError('server', 'invalid JSON')

    def list_models(self):
        ids = self._errors(lambda: [m.id for m in self.client.models.list()])
        return sorted((i for i in ids if not any(s in i for s in self.SKIP)), reverse=True)


CLASSES = {AiSettings.ANTHROPIC: Claude, AiSettings.OPENAI: OpenAI}


def make(provider, key, model=''):
    return CLASSES[provider](key, model)


@dataclass
class Choice:
    provider: object
    server_key: bool


def for_user(user):
    """The user's own provider, or the server's key, or ProviderError('no_provider')."""
    own = AiSettings.objects.filter(user=user).first()
    key = keystore.decrypt(own.key_encrypted) if own else ''
    if key:
        return Choice(make(own.provider, key, own.model), False)
    if settings.AI_SERVER_KEY and settings.AI_SERVER_PROVIDER in CLASSES:
        return Choice(make(settings.AI_SERVER_PROVIDER, settings.AI_SERVER_KEY, settings.AI_SERVER_MODEL), True)
    raise ProviderError('no_provider')


def server_pages_left(user):
    """Pages the user may still import today with the server's key."""
    start = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
    used = sum(ImportJob.objects.filter(user=user, used_server_key=True, created_at__gte=start)
               .values_list('pages_total', flat=True))
    return max(0, settings.AI_SERVER_DAILY_PAGES - used)
