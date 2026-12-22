"""Find visible text and slide titles while preserving the original markup."""
import html
import re
from html.parser import HTMLParser

# Consume complete attributes so quoted contents cannot masquerade as a title.
_ATTR = re.compile(r"""([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'[^']*'|[^\s>]+))?""")


class _Slide(HTMLParser):
    def __init__(self, source, pattern, replacement, notes):
        super().__init__()
        self.source = source
        self.pattern = pattern
        self.replacement = replacement
        self.notes = notes
        self.hidden = []
        self.count = self.cursor = 0
        self.parts = []
        self.lines = [0] + [m.end() for m in re.finditer("\n", source)]

    def source_position(self):
        line, column = self.getpos()
        return self.lines[line - 1] + column

    def visit(self, text, start, end=None):
        if self.replacement is None:
            self.count += sum(1 for _ in self.pattern.finditer(text))
            return
        new, count = self.pattern.subn(lambda _: self.replacement, text)
        self.count += count
        if new == text:
            return
        if end is None:
            end = self.source.find("<", start)
            if end == start:
                end += len(text)
            elif end < 0:
                end = len(self.source)
        # HTMLParser can emit a literal '<' separately (e.g. <1>).
        # Keep a replacement after it from creating a new tag.
        prefix = self.source[self.cursor:start]
        if prefix.endswith("<"):
            prefix = prefix[:-1] + "&lt;"
        self.parts.extend((prefix, html.escape(new)))
        self.cursor = end

    def handle_data(self, data):
        if not self.hidden:
            self.visit(data, self.source_position())

    def handle_starttag(self, tag, attrs):
        if tag in ("style", "script") or (tag == "aside" and not self.notes and
                (self.hidden or "notes" in (dict(attrs).get("class") or "").split())):
            self.hidden.append(tag)
        if self.hidden or not any(name == "data-title" for name, _ in attrs):
            return
        raw = self.get_starttag_text()
        base = self.source_position()
        for attr in _ATTR.finditer(raw, len(tag) + 1):
            if attr[1].lower() == "data-title" and attr[2] is not None:
                self.visit(html.unescape(attr[2]), base + attr.start(2), base + attr.end(2))

    def handle_endtag(self, tag):
        if self.hidden and self.hidden[-1] == tag:
            self.hidden.pop()

    def render(self):
        self.feed(self.source)
        self.close()
        if not self.parts:
            return self.source
        self.parts.append(self.source[self.cursor:])
        return "".join(self.parts)


def _run(slides, query, replacement, notes, case_sensitive):
    if not isinstance(query, str) or not query.strip():
        raise ValueError("찾을 내용을 입력해 주세요.")
    if len(query) > 200 or "\0" in query:
        raise ValueError("찾을 내용은 NUL 없이 200자까지 입력할 수 있습니다.")
    pattern = re.compile(re.escape(query), 0 if case_sensitive else re.I)
    result = list(slides) if isinstance(slides, list) else []
    hits = []
    for idx, source in enumerate(result):
        if not isinstance(source, str):
            continue
        parser = _Slide(source, pattern, replacement, notes)
        result[idx] = parser.render()
        if parser.count:
            hits.append({"idx": idx, "count": parser.count})
    return result, {"total": sum(hit["count"] for hit in hits), "slides": hits}


def find_slides(slides: list, query: str, include_notes: bool = False, case_sensitive: bool = False) -> dict:
    return _run(slides, query, None, include_notes, case_sensitive)[1]


def replace_slides(slides: list, query: str, replacement: str, include_notes: bool = False,
                   case_sensitive: bool = False) -> tuple[list, dict]:
    if not isinstance(replacement, str) or len(replacement) > 500 or "\0" in replacement:
        raise ValueError("바꿀 내용은 NUL 없이 500자까지 입력할 수 있습니다.")
    return _run(slides, query, replacement, include_notes, case_sensitive)
