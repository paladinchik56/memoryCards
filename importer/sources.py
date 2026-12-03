"""Uploaded file -> source pages for the model and for the "Source" view.

Formats: PDF (text + a picture of every page), FB2 (chapter fragments and
their illustrations), TXT and HTML (text fragments), screenshots (one page
per picture). A PDF also answers locate(): where a piece of text sits on the
page, used to highlight the quote and to place the boxes over figure labels
exactly when the labels are real text in the PDF.
"""
import base64
import io
import re
import threading
from dataclasses import dataclass, field
from html.parser import HTMLParser
from xml.etree import ElementTree

from PIL import Image

PAGE_WIDTH = 1100  # px, picture of a PDF page
MAX_IMAGE_SIDE = 1600  # px, screenshots and illustrations are scaled down to this
FRAGMENT_CHARS = 2500  # text formats are cut into fragments of about this size
MAX_PAGES = 600

# pdfium is not thread-safe; imports run in background threads.
PDFIUM_LOCK = threading.Lock()


class SourceError(Exception):
    """The file can't be read (code: 'unreadable', 'empty', 'too_many_pages')."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


@dataclass
class Page:
    number: int
    text: str = ''
    title: str = ''
    image: bytes | None = None  # JPEG/PNG bytes
    image_ext: str = 'jpg'
    width: int = 0
    height: int = 0
    # Whether the model should look at the picture: figures, scans, screenshots.
    send_image: bool = False


@dataclass
class Source:
    kind: str
    pages: list[Page] = field(default_factory=list)

    def locate(self, number: int, text: str, within=None) -> list[list[float]]:
        """Boxes [x, y, w, h] (fractions of the page picture) of `text` on page `number`; [] if unknown."""
        return []

    def close(self):
        pass


def _image_page(number, data, send=True, text='', title=''):
    """A page made of one picture, scaled down and stored as PNG (sharp text) or JPEG (photos)."""
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except Exception:
        raise SourceError('unreadable')
    if max(img.size) > MAX_IMAGE_SIDE:
        img.thumbnail((MAX_IMAGE_SIDE, MAX_IMAGE_SIDE))
    out = io.BytesIO()
    if img.mode in ('RGBA', 'LA', 'P'):
        img = img.convert('RGBA')
        bg = Image.new('RGB', img.size, 'white')
        bg.paste(img, mask=img.split()[-1])
        img = bg
    else:
        img = img.convert('RGB')
    img.save(out, 'PNG', optimize=True)
    return Page(number=number, text=text, title=title, image=out.getvalue(), image_ext='png',
                width=img.width, height=img.height, send_image=send)


# ------------------------------------------------------------------- PDF

class PdfSource(Source):
    def __init__(self, data: bytes):
        super().__init__('pdf')
        import pypdfium2 as pdfium
        import pypdfium2.raw as raw

        with PDFIUM_LOCK:
            try:
                self.pdf = pdfium.PdfDocument(data)
            except Exception:
                raise SourceError('unreadable')
            if len(self.pdf) > MAX_PAGES:
                self.pdf.close()
                raise SourceError('too_many_pages')
            self.textpages, self.sizes = [], []
            for i in range(len(self.pdf)):
                page = self.pdf[i]
                tp = page.get_textpage()
                text = tp.get_text_range()
                w, h = page.get_size()
                # Only pictures big enough to matter (not logos and bullets) make the
                # model look at the page; so do drawn diagrams (many paths).
                images = paths = 0
                for obj in page.get_objects(max_depth=3):
                    if obj.type == raw.FPDF_PAGEOBJ_IMAGE:
                        left, bottom, right, top = obj.get_bounds()
                        if (right - left) * (top - bottom) > 0.04 * w * h:
                            images += 1
                    elif obj.type == raw.FPDF_PAGEOBJ_PATH:
                        paths += 1
                scale = min(2.5, PAGE_WIDTH / w) if w else 1
                pil = page.render(scale=scale).to_pil().convert('RGB')
                out = io.BytesIO()
                pil.save(out, 'JPEG', quality=72, optimize=True)
                self.textpages.append(tp)
                self.sizes.append((w, h))
                self.pages.append(Page(
                    number=i + 1, text=text.replace('\r\n', '\n').strip(), image=out.getvalue(), image_ext='jpg',
                    width=pil.width, height=pil.height,
                    # Pictures, drawn diagrams (many paths) or a scan without a text layer.
                    send_image=images > 0 or paths > 40 or len(text.strip()) < 80,
                ))

    def locate(self, number, text, within=None):
        text = ' '.join((text or '').split())
        if not text or not (1 <= number <= len(self.textpages)):
            return []
        tp = self.textpages[number - 1]
        w, h = self.sizes[number - 1]
        with PDFIUM_LOCK:
            found = None
            # Line breaks in the PDF text layer rarely match the quote: fall back to its start.
            for needle in (text, text[:60], text[:30]):
                searcher = tp.search(needle, match_case=False)
                hit = searcher.get_next()
                while hit and within and not _inside(self._boxes(tp, hit, w, h), within):
                    hit = searcher.get_next()
                if hit:
                    found = hit
                    break
            return self._boxes(tp, found, w, h) if found else []

    @staticmethod
    def _boxes(tp, hit, w, h):
        """One box per text line of the hit, as fractions of the page."""
        start, count = hit
        lines = []
        for i in range(start, start + count):
            left, bottom, right, top = tp.get_charbox(i)
            if right <= left or top <= bottom:
                continue
            if lines and min(lines[-1][3], top) - max(lines[-1][1], bottom) > 0.5 * min(lines[-1][3] - lines[-1][1], top - bottom) \
                    and left >= lines[-1][0] - 2:
                l0, b0, r0, t0 = lines[-1]
                lines[-1] = [min(l0, left), min(b0, bottom), max(r0, right), max(t0, top)]
            else:
                lines.append([left, bottom, right, top])
        return [[round(l / w, 4), round((h - t) / h, 4), round((r - l) / w, 4), round((t - b) / h, 4)] for l, b, r, t in lines]

    def close(self):
        with PDFIUM_LOCK:
            for tp in self.textpages:
                tp.close()
            self.pdf.close()


def _inside(boxes, area):
    if not boxes:
        return False
    ax, ay, aw, ah = area
    x, y, w, h = boxes[0]
    cx, cy = x + w / 2, y + h / 2
    return ax - 0.02 <= cx <= ax + aw + 0.02 and ay - 0.02 <= cy <= ay + ah + 0.02


# ------------------------------------------------------------------- text

def decode_text(data: bytes) -> str:
    for enc in ('utf-8-sig', 'cp1251'):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode('latin-1')


def fragments(sections, start=1):
    """[(title, text)] -> pages of about FRAGMENT_CHARS, cut at paragraph boundaries."""
    pages, number = [], start
    for title, text in sections:
        paras = [p.strip() for p in re.split(r'\n\s*\n|\n(?=\s{2,}|\t)', text) if p.strip()]
        if len(paras) <= 1:
            paras = [p.strip() for p in text.split('\n') if p.strip()]
        chunk = []
        for p in paras:
            if chunk and sum(len(c) for c in chunk) + len(p) > FRAGMENT_CHARS:
                pages.append(Page(number=number, title=title, text='\n\n'.join(chunk)))
                number += 1
                chunk = []
            chunk.append(p)
        if chunk:
            pages.append(Page(number=number, title=title, text='\n\n'.join(chunk)))
            number += 1
    return pages


def txt_source(data: bytes) -> Source:
    return Source('txt', fragments([('', decode_text(data))]))


class _HtmlText(HTMLParser):
    BLOCK = {'p', 'div', 'br', 'li', 'tr', 'table', 'section', 'article', 'pre', 'blockquote', 'dd', 'dt', 'figcaption'}
    SKIP = {'script', 'style', 'noscript', 'nav', 'header', 'footer', 'svg', 'head'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.sections = [['', []]]
        self.skip = 0
        self.heading = None

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        elif tag in ('h1', 'h2', 'h3'):
            self.heading = []
        elif tag in self.BLOCK:
            self.sections[-1][1].append('\n\n' if tag != 'br' else '\n')

    def handle_endtag(self, tag):
        if tag in self.SKIP:
            self.skip = max(0, self.skip - 1)
        elif tag in ('h1', 'h2', 'h3') and self.heading is not None:
            title = ' '.join(''.join(self.heading).split())
            self.heading = None
            if title:
                self.sections.append([title, []])
        elif tag in self.BLOCK:
            self.sections[-1][1].append('\n\n')

    def handle_data(self, data):
        if self.skip:
            return
        if self.heading is not None:
            self.heading.append(data)
        else:
            self.sections[-1][1].append(data)


def html_source(data: bytes) -> Source:
    parser = _HtmlText()
    parser.feed(decode_text(data))
    sections = []
    for title, parts in parser.sections:
        text = re.sub(r'[ \t]+', ' ', ''.join(parts))
        text = re.sub(r'\n\s*\n\s*', '\n\n', text).strip()
        if text:
            sections.append((title, text))
    return Source('html', fragments(sections))


def fb2_source(data: bytes) -> Source:
    try:
        root = ElementTree.fromstring(data)
    except ElementTree.ParseError:
        raise SourceError('unreadable')
    ns = {'f': root.tag[1:root.tag.index('}')]} if root.tag.startswith('{') else {'f': ''}
    q = (lambda t: f'{{{ns["f"]}}}{t}') if ns['f'] else (lambda t: t)
    binaries = {b.get('id'): b.text or '' for b in root.iter(q('binary'))}

    sections, pictures = [], []  # pictures: (section title, caption, bytes)

    def text_of(el):
        return ' '.join(''.join(el.itertext()).split())

    def walk(section, title):
        t = section.find(q('title'))
        title = text_of(t) if t is not None else title
        paras = []
        for child in section:
            if child.tag == q('section'):
                continue
            if child.tag in (q('p'), q('subtitle'), q('v'), q('text-author')):
                paras.append(text_of(child))
            elif child.tag in (q('poem'), q('cite'), q('epigraph'), q('table')):
                paras.append('\n'.join(text_of(x) for x in child.iter(q('p')) if text_of(x)) or text_of(child))
            elif child.tag == q('image'):
                href = next((v for k, v in child.attrib.items() if k.endswith('href')), '').lstrip('#')
                if href in binaries:
                    caption = paras[-1] if paras else ''
                    pictures.append((title, caption, binaries[href]))
        if paras:
            sections.append((title, '\n\n'.join(p for p in paras if p)))
        for child in section:
            if child.tag == q('section'):
                walk(child, title)

    for body in root.iter(q('body')):
        if body.get('name') == 'notes':
            continue
        for section in body.findall(q('section')):
            walk(section, '')
    pages = fragments(sections)
    for title, caption, b64 in pictures:
        try:
            raw = base64.b64decode(b64)
        except ValueError:
            continue
        try:
            pages.append(_image_page(len(pages) + 1, raw, text=caption, title=title))
        except SourceError:
            continue
    return Source('fb2', pages)


def images_source(files: list[bytes]) -> Source:
    return Source('images', [_image_page(i + 1, data) for i, data in enumerate(files)])


def kind_of(filename: str) -> str | None:
    ext = filename.lower().rsplit('.', 1)[-1] if '.' in filename else ''
    return {
        'pdf': 'pdf', 'fb2': 'fb2', 'txt': 'txt', 'md': 'txt', 'html': 'html', 'htm': 'html',
        'png': 'images', 'jpg': 'images', 'jpeg': 'images', 'webp': 'images',
    }.get(ext)


def open_source(kind: str, files: list[bytes]) -> Source:
    if kind == 'images':
        source = images_source(files)
    elif kind == 'pdf':
        source = PdfSource(files[0])
    elif kind == 'fb2':
        source = fb2_source(files[0])
    elif kind == 'html':
        source = html_source(files[0])
    else:
        source = txt_source(files[0])
    if not source.pages:
        source.close()
        raise SourceError('empty')
    if len(source.pages) > MAX_PAGES:
        source.close()
        raise SourceError('too_many_pages')
    return source
