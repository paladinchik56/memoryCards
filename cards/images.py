"""Card pictures: upload, validation, URLs.

A picture is stored once under MEDIA_ROOT/card_images/<user id>/<uuid>.<ext>
and referenced by name from Card.image; copies of a card (taking or adding
someone else's topic) point at the same file. Names are random, so a picture
is only reachable by someone who was shown the card.
"""
import uuid

from django.conf import settings
from django.core.files.storage import default_storage

MAX_BYTES = 8 * 1024 * 1024
MAX_MASKS = 60
# Magic bytes -> extension. Only formats every browser and phone can show.
_SIGNATURES = (
    (b'\xff\xd8\xff', 'jpg'),
    (b'\x89PNG\r\n\x1a\n', 'png'),
    (b'GIF87a', 'gif'),
    (b'GIF89a', 'gif'),
)


def _kind(head):
    for sig, ext in _SIGNATURES:
        if head.startswith(sig):
            return ext
    if head[:4] == b'RIFF' and head[8:12] == b'WEBP':
        return 'webp'
    return None


def save_upload(user, upload):
    """Store an uploaded picture; returns its name or None if it is not a picture / too big."""
    if upload is None or upload.size > MAX_BYTES:
        return None
    head = upload.read(16)
    upload.seek(0)
    ext = _kind(head)
    if ext is None:
        return None
    return default_storage.save(f'card_images/{user.id}/{uuid.uuid4().hex}.{ext}', upload)


def owns(user, name):
    """Whether `name` is a stored picture uploaded by `user` (for names sent by the app)."""
    return (
        isinstance(name, str) and name.startswith(f'card_images/{user.id}/')
        and '..' not in name and default_storage.exists(name)
    )


def url(name):
    return settings.MEDIA_URL + name if name else None


def clean_masks(value):
    """Keep only well-formed rectangles, clamped into the picture."""
    if not isinstance(value, list):
        return []
    out = []
    for m in value[:MAX_MASKS]:
        if not (isinstance(m, (list, tuple)) and len(m) == 4 and all(isinstance(v, (int, float)) for v in m)):
            continue
        x, y, w, h = (min(1.0, max(0.0, float(v))) for v in m)
        w, h = min(w, 1 - x), min(h, 1 - y)
        if w > 0.005 and h > 0.005:
            out.append([round(x, 4), round(y, 4), round(w, 4), round(h, 4)])
    return out
