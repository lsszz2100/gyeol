"""Local estimates for speaker notes and slide text."""

from html.parser import HTMLParser
import math
import re

KO_CHARS_PER_MIN = 300
EN_WORDS_PER_MIN = 140
MAX_SLIDES = 120
MAX_CHARS = 4000
MIN_NOTES = 10
DEFAULT_TARGET = 10
MAX_TARGET = 180

_CJK = re.compile(
    r"[가-힣\u1100-\u11ff\u3131-\u318e\ua960-\ua97c\ud7b0-\ud7c6\ud7cb-\ud7fb"
    r"ぁ-ゖァ-ヺーｦ-ﾝ\u3400-\u4dbf一-鿿\uf900-\ufaff\U00020000-\U0002FA1F]"
)
_WORD = re.compile(r"\d+(?:[.,]\d+)+(?![A-Za-z0-9])|[A-Za-z0-9][A-Za-z0-9'’-]*")


class _Text(HTMLParser):
    def __init__(self, limit):
        super().__init__()
        self.parts = {"body": [], "notes": []}
        self.remaining = {"body": limit, "notes": limit}
        self.asides = []
        self.hidden = False

    def handle_starttag(self, tag, attrs):
        if tag in ("style", "script"):
            self.hidden = True
        elif tag == "aside":
            classes = (dict(attrs).get("class") or "").split()
            nested = self.asides[-1] if self.asides else False
            self.asides.append("notes" in classes or nested)

    def handle_endtag(self, tag):
        if tag in ("style", "script"):
            self.hidden = False
        elif tag == "aside" and self.asides:
            self.asides.pop()

    def handle_data(self, data):
        if self.hidden:
            return
        key = "notes" if self.asides and self.asides[-1] else "body"
        parts = self.parts[key]
        if self.remaining[key] is None:
            parts.append(data)
            return
        for match in re.finditer(r"\S+", data):
            space = 1 if parts else 0
            room = self.remaining[key] - space
            if room <= 0:
                break
            word = data[match.start():min(match.end(), match.start() + room)]
            parts.append(word)
            self.remaining[key] -= len(word) + space


def extract(html_str, *, limit=None):
    parser = _Text(limit)
    if isinstance(html_str, str):
        parser.feed(html_str)
        parser.close()
    return {key: " ".join(" ".join(parts).split()) for key, parts in parser.parts.items()}


def measure(text):
    """Count Hangul (including jamo), Han and kana individually.
    ASCII alphanumeric runs with apostrophes or hyphens count as one word.
    Numbers with decimal or grouping separators also count as one word.
    """
    text = text.strip() if isinstance(text, str) else ""
    chars = len(_CJK.findall(text))
    words = len(_WORD.findall(text))
    seconds = 60 * (chars / KO_CHARS_PER_MIN + words / EN_WORDS_PER_MIN)
    return dict(ko_chars=chars, en_words=words,
                seconds=max(2, math.floor(seconds + 0.5)) if text else 0)


def _duration(seconds):
    minutes, rest = divmod(seconds, 60)
    return f"{minutes}분 {rest}초" if minutes else f"{rest}초"


def _verdict(diff, minutes):
    if abs(diff) * 10 <= minutes * 60:
        return "ok", f"목표 {minutes}분에 맞는 분량이에요.", "실제로 읽으며 말하는 속도를 확인해 보세요."
    prefix = f"목표 {minutes}분보다 {_duration(abs(diff))}"
    if diff > 0:
        return "over", prefix + " 길어요.", "대본을 다듬거나 장을 줄여 보세요."
    return "under", prefix + " 짧아요.", "핵심 내용에 예시를 더해 보세요."


def analyze(slides, target_minutes=DEFAULT_TARGET):
    """Use zero-based indices and cap the selected spoken text after HTML extraction."""
    if type(target_minutes) not in (int, float) or not 1 <= target_minutes <= MAX_TARGET:
        target_minutes = DEFAULT_TARGET
    minutes = int(target_minutes)
    rows = []
    for idx, html in enumerate(slides if isinstance(slides, list) else []):
        if not isinstance(html, str):
            continue
        parts = extract(html, limit=MAX_CHARS)
        notes = parts["notes"]
        scripted = len("".join(notes.split())) >= MIN_NOTES
        text = notes if scripted else parts["body"]
        seconds = measure(text)["seconds"]
        rows.append(dict(idx=idx, title=parts["body"][:40], source="notes" if scripted else "slide",
                         chars=len(text), seconds=seconds, text=f"{seconds // 60}:{seconds % 60:02d}"))
        if len(rows) == MAX_SLIDES:
            break

    total = sum(row["seconds"] for row in rows)
    for row in rows:
        row["share"] = round(row["seconds"] / total, 2) if total else 0
    diff = total - minutes * 60
    verdict, message, advice = _verdict(diff, minutes)
    return dict(slide_count=len(rows), total_seconds=total, total_text=_duration(total),
                target_minutes=minutes, target_seconds=minutes * 60, diff_seconds=diff,
                verdict=verdict, verdict_text=message, advice=advice, slides=rows)
