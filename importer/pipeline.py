"""The import itself: file -> source pages -> model -> draft cards.

Runs in a background thread (start()); the job page polls its progress.
Pages go to the model in batches; each batch also gets the questions made so
far, so later batches don't repeat them.
"""
import io
import logging
import threading
import uuid

from django.conf import settings
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import close_old_connections, transaction
from PIL import Image

from cards.images import clean_masks
from cards.models import Card

from . import providers, sources
from .models import DraftCard, ImportJob, SourcePage

log = logging.getLogger(__name__)

BATCH_CHARS = 14000
BATCH_IMAGES = 5
KINDS = [k for k, _ in DraftCard.KINDS]

_BOX = {'type': 'array', 'items': {'type': 'number'}}
CARDS_SCHEMA = {
    'type': 'object',
    'properties': {'cards': {'type': 'array', 'items': {
        'type': 'object',
        'properties': {
            'kind': {'type': 'string', 'enum': KINDS},
            'question': {'type': 'string'},
            'answer': {'type': 'string'},
            'page': {'type': 'integer'},
            'quote': {'type': 'string'},
            'confidence': {'type': 'string', 'enum': ['high', 'medium', 'low']},
            'figure': _BOX,
            'labels': {'type': 'array', 'items': {
                'type': 'object',
                'properties': {'text': {'type': 'string'}, 'box': _BOX},
                'required': ['text', 'box'], 'additionalProperties': False,
            }},
        },
        'required': ['kind', 'question', 'answer', 'page', 'quote', 'confidence', 'figure', 'labels'],
        'additionalProperties': False,
    }}},
    'required': ['cards'],
    'additionalProperties': False,
}
REWRITE_SCHEMA = {
    'type': 'object',
    'properties': {'answer': {'type': 'string'}},
    'required': ['answer'], 'additionalProperties': False,
}

LANGUAGES = {
    'ru': 'Russian',
    'en': 'English',
    'source': 'the language of the source material',
}

SYSTEM = """You turn study material into flashcards for spaced repetition.

Make cards only of these kinds:
- definition: a term or concept. Question: the term. Answer: its definition.
- formula: a law, formula or equation. Question: its name. Answer: the formula, plus what the symbols mean if that is not obvious.
- command: a command, function or syntax (shell, SQL, code, keyboard shortcut). Question: what it does. Answer: the command.
- picture: a figure whose labelled parts are worth learning (organs of a cell, parts of a circuit, a directory tree). Only for pages whose picture you were given.

Rules:
- The answer must be exact and faithful to the source, but short: one or two sentences, or the formula. No filler, no "this is".
- Write all cards in {language}. When the source is in another language, put the original term in parentheses after the question, e.g. "Узел (Knoten)".
- Formulas in LaTeX: inline \\( ... \\), display $$ ... $$. Never a single $.
- page: the number from the "=== Page N ===" marker the card comes from.
- quote: an exact fragment of that page's text (at most 200 characters) that supports the card, copied character for character. Empty if the content is only in the picture.
- confidence: "low" when the source is unclear or you had to guess, "medium" when partly unsure, otherwise "high".
- For a picture card: question like "Label the parts of the cell" (in the card language); answer: an empty string; figure: [x, y, w, h], the figure's box on the page picture as fractions 0..1 of the picture's width and height; labels: every label of the figure with its text exactly as printed and its box in the same page coordinates. For every other kind figure is [] and labels is [].
- Skip tables of contents, references, exercises, trivial or repeated facts, and anything listed under "Already made".
- If nothing on these pages is worth a card, return no cards."""

REWRITE = {
    'shorter': "Rewrite the answer of this flashcard to be shorter, keeping it correct and keeping the key terms. Same language. Formulas stay in LaTeX (\\( \\) or $$ $$).",
    'precise': "Rewrite the answer of this flashcard to be more precise and faithful to the source text below, without making it longer than needed. Same language. Formulas stay in LaTeX (\\( \\) or $$ $$).",
}


def start(job_id, files):
    """Run the import in the background (in the request when AI_IMPORT_SYNC)."""
    if settings.AI_IMPORT_SYNC:
        return run(job_id, files)
    threading.Thread(target=run, args=(job_id, files), daemon=True).start()


def run(job_id, files):
    job = ImportJob.objects.select_related('user').get(pk=job_id)
    source = None
    try:
        job.status = ImportJob.RUNNING
        job.save(update_fields=['status', 'updated_at'])
        choice = providers.for_user(job.user)
        source = sources.open_source(job.kind, files)
        if choice.server_key and len(source.pages) > providers.server_pages_left(job.user):
            raise providers.ProviderError('limit')
        job.provider, job.model = choice.provider.name, choice.provider.model
        job.used_server_key = choice.server_key
        job.pages_total = len(source.pages)
        job.save(update_fields=['provider', 'model', 'used_server_key', 'pages_total', 'updated_at'])
        pages = _save_pages(job, source)
        existing = {q.strip().lower() for q in Card.objects.filter(user=job.user).values_list('question', flat=True)}
        made, position = [], 0
        for batch in _batches(source.pages):
            result = choice.provider.extract(_system(job), _parts(batch, made), CARDS_SCHEMA)
            numbers = {p.number for p in batch}
            for item in result.get('cards', []):
                draft = _draft(job, item, numbers, pages, source, existing)
                if draft is None:
                    continue
                draft.position = position
                draft.save()
                position += 1
                made.append(draft.question)
            job.pages_done = max(numbers)
            job.save(update_fields=['pages_done', 'updated_at'])
        job.status = ImportJob.DONE
    except (sources.SourceError, providers.ProviderError) as e:
        job.status, job.error = ImportJob.FAILED, e.code
    except Exception:  # keep the job page usable whatever happened
        log.exception('import %s failed', job.uuid)
        job.status, job.error = ImportJob.FAILED, 'internal'
    finally:
        if source:
            source.close()
        job.save(update_fields=['status', 'error', 'updated_at'])
        close_old_connections()


def _system(job):
    return SYSTEM.replace('{language}', LANGUAGES.get(job.language, LANGUAGES['ru']))


def _batches(pages):
    batch, chars, images = [], 0, 0
    for p in pages:
        size, pic = len(p.text) + len(p.title), 1 if p.send_image else 0
        if batch and (chars + size > BATCH_CHARS or images + pic > BATCH_IMAGES):
            yield batch
            batch, chars, images = [], 0, 0
        batch.append(p)
        chars += size
        images += pic
    if batch:
        yield batch


def _parts(batch, made):
    parts = []
    if made:
        parts.append(('text', 'Already made (do not repeat):\n' + '\n'.join(f'- {q}' for q in made[-300:])))
    for p in batch:
        head = f'=== Page {p.number} ===' + (f'\n[{p.title}]' if p.title else '')
        parts.append(('text', f'{head}\n{p.text}' if p.text else head))
        if p.send_image and p.image:
            parts.append(('text', f'Picture of page {p.number}:'))
            parts.append(('image', p.image, 'image/png' if p.image_ext == 'png' else 'image/jpeg'))
    return parts


def _save_pages(job, source):
    saved = {}
    for p in source.pages:
        name = ''
        if p.image:
            name = default_storage.save(f'import_pages/{job.user_id}/{job.uuid.hex}/{p.number}.{p.image_ext}', ContentFile(p.image))
        saved[p.number] = SourcePage.objects.create(
            job=job, number=p.number, title=p.title[:255], text=p.text, image=name, width=p.width, height=p.height,
        )
    return saved


def _box(value):
    if not (isinstance(value, list) and len(value) == 4 and all(isinstance(v, (int, float)) for v in value)):
        return None
    x, y, w, h = (min(1.0, max(0.0, float(v))) for v in value)
    w, h = min(w, 1 - x), min(h, 1 - y)
    return [x, y, w, h] if w > 0.005 and h > 0.005 else None


def _draft(job, item, numbers, pages, source, existing):
    kind = item.get('kind') if item.get('kind') in KINDS else DraftCard.DEFINITION
    question = (item.get('question') or '').strip()
    answer = (item.get('answer') or '').strip()
    number = item.get('page') if item.get('page') in numbers else min(numbers)
    page = pages.get(number)
    quote = (item.get('quote') or '').strip()[:400]
    draft = DraftCard(
        job=job, kind=kind, page=page, question=question, answer=answer, ai_question=question, ai_answer=answer,
        quote=quote, confidence=item.get('confidence') if item.get('confidence') in ('high', 'medium', 'low') else 'medium',
    )
    if quote and page:
        draft.quote_boxes = source.locate(number, quote)
    if kind == DraftCard.PICTURE:
        if not _picture(job, draft, item, page, source):
            if not answer:
                return None  # a picture card without a usable picture
            draft.kind = DraftCard.DEFINITION
    elif not answer:
        return None
    if not question:
        return None
    draft.duplicate = question.lower() in existing
    draft.selected = not draft.duplicate
    return draft


def _picture(job, draft, item, page, source):
    """Crop the figure from the page picture; label boxes become masks on the crop.
    Labels that are real text in the PDF are placed exactly (locate)."""
    figure = _box(item.get('figure'))
    if not (figure and page and page.image):
        return False
    with default_storage.open(page.image) as f:
        img = Image.open(io.BytesIO(f.read()))
        img.load()
    W, H = img.size
    fx, fy, fw, fh = figure
    crop = img.crop((int(fx * W), int(fy * H), int((fx + fw) * W), int((fy + fh) * H))).convert('RGB')
    if crop.width < 40 or crop.height < 40:
        return False
    masks = []
    for label in item.get('labels') or []:
        text = (label.get('text') or '').strip() if isinstance(label, dict) else ''
        exact = source.locate(page.number, text, within=figure) if text else []
        box = exact[0] if exact else _box(label.get('box') if isinstance(label, dict) else None)
        if not box:
            continue
        # A little margin so the whole label is covered.
        x, y, w, h = box[0] - 0.004, box[1] - 0.004, box[2] + 0.008, box[3] + 0.008
        masks.append([(x - fx) / fw, (y - fy) / fh, w / fw, h / fh])
    out = io.BytesIO()
    crop.save(out, 'PNG', optimize=True)
    draft.image = default_storage.save(f'card_images/{job.user_id}/{uuid.uuid4().hex}.png', ContentFile(out.getvalue()))
    draft.masks = clean_masks(masks)
    return True


def rewrite(user, draft, mode):
    """'shorter' / 'precise' proposal for the draft's answer (stored in draft.proposal)."""
    choice = providers.for_user(user)
    source_text = draft.page.text[:6000] if draft.page else ''
    parts = [('text', f'{REWRITE[mode]}\n\nQuestion: {draft.question}\nAnswer: {draft.answer}'
                      + (f'\n\nSource text:\n{source_text}' if source_text else ''))]
    result = choice.provider.extract('You edit flashcards.', parts, REWRITE_SCHEMA)
    draft.proposal = (result.get('answer') or '').strip()
    draft.save(update_fields=['proposal'])


@transaction.atomic
def add_cards(job, target, in_blitz):
    """Selected, not yet added drafts -> real cards. Returns how many were added."""
    added = 0
    for d in job.drafts.select_for_update().filter(selected=True, added=False):
        if not d.question or not (d.answer or d.image):
            continue
        Card.objects.create(
            user=job.user, question=d.question, answer=d.answer, image=d.image, masks=d.masks,
            collection=target, in_pool=in_blitz,
        )
        d.added = True
        d.save(update_fields=['added'])
        added += 1
    return added
