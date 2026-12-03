"""AI import: a file is split into source pages, a model proposes draft cards
from them, the user reviews the drafts (design variant D) and adds the chosen
ones as real cards. See description/ai-import.md."""
import uuid

from django.conf import settings
from django.db import models

from cards.models import Collection


class AiSettings(models.Model):
    """The user's own AI provider and key. Without a key the server's key (if
    configured) is used, with a daily page limit (importer/providers.py)."""

    ANTHROPIC, OPENAI = 'anthropic', 'openai'
    PROVIDERS = [(ANTHROPIC, 'Claude (Anthropic)'), (OPENAI, 'OpenAI')]

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='ai_settings')
    provider = models.CharField(max_length=20, choices=PROVIDERS, default=ANTHROPIC)
    # Encrypted with a key derived from SECRET_KEY (importer/secrets.py); never shown back in full.
    key_encrypted = models.TextField(blank=True, default='')
    key_hint = models.CharField(max_length=12, blank=True, default='')  # "…a1b2" to show which key is set
    model = models.CharField(max_length=100, blank=True, default='')


class ImportJob(models.Model):
    PENDING, RUNNING, DONE, FAILED = 'pending', 'running', 'done', 'failed'
    STATUSES = [(s, s) for s in (PENDING, RUNNING, DONE, FAILED)]
    KINDS = [(k, k) for k in ('pdf', 'fb2', 'txt', 'html', 'images')]

    uuid = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='import_jobs')
    filename = models.CharField(max_length=255)
    kind = models.CharField(max_length=10, choices=KINDS)
    # Language of the cards: 'ru', 'en' or 'source' (the language of the file).
    language = models.CharField(max_length=10, default='ru')
    target = models.ForeignKey(Collection, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    status = models.CharField(max_length=10, choices=STATUSES, default=PENDING)
    error = models.TextField(blank=True, default='')
    pages_total = models.PositiveIntegerField(default=0)
    pages_done = models.PositiveIntegerField(default=0)
    provider = models.CharField(max_length=20, blank=True, default='')
    model = models.CharField(max_length=100, blank=True, default='')
    used_server_key = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']


class SourcePage(models.Model):
    """One unit of the source shown under "Source": a PDF page, a screenshot,
    or a text fragment (TXT / FB2 / HTML chapter piece)."""

    job = models.ForeignKey(ImportJob, on_delete=models.CASCADE, related_name='pages')
    number = models.PositiveIntegerField()  # 1-based
    title = models.CharField(max_length=255, blank=True, default='')  # FB2/HTML section title
    text = models.TextField(blank=True, default='')
    image = models.CharField(max_length=200, blank=True, default='')  # media name of the page picture
    width = models.PositiveIntegerField(default=0)
    height = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ['number']
        constraints = [models.UniqueConstraint(fields=['job', 'number'], name='unique_source_page')]


class DraftCard(models.Model):
    DEFINITION, FORMULA, COMMAND, PICTURE = 'definition', 'formula', 'command', 'picture'
    KINDS = [(k, k) for k in (DEFINITION, FORMULA, COMMAND, PICTURE)]

    job = models.ForeignKey(ImportJob, on_delete=models.CASCADE, related_name='drafts')
    position = models.PositiveIntegerField()
    kind = models.CharField(max_length=12, choices=KINDS, default=DEFINITION)
    page = models.ForeignKey(SourcePage, on_delete=models.SET_NULL, null=True, blank=True, related_name='drafts')
    question = models.TextField()
    answer = models.TextField(blank=True, default='')
    # What the model proposed, for "↺ as the AI proposed".
    ai_question = models.TextField(blank=True, default='')
    ai_answer = models.TextField(blank=True, default='')
    # A pending "Shorter" / "More precise" proposal for the answer, shown as a diff.
    proposal = models.TextField(blank=True, default='')
    quote = models.TextField(blank=True, default='')  # exact source fragment, highlighted under "Source"
    quote_boxes = models.JSONField(default=list, blank=True)  # [[x, y, w, h], ...] on the page picture
    confidence = models.CharField(max_length=6, default='high')  # high / medium / low
    image = models.CharField(max_length=200, blank=True, default='')  # picture card: cropped figure
    masks = models.JSONField(default=list, blank=True)
    selected = models.BooleanField(default=True)
    duplicate = models.BooleanField(default=False)  # the user already has a card with this question
    added = models.BooleanField(default=False)

    class Meta:
        ordering = ['position']
