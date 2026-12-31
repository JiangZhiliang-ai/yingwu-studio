"""按本地词库查找文案中的用词。

从标准输入读取一次请求，向标准输出写结果；不执行请求里的任何路径或代码。
engines/audio/scan.py 也使用 detector_for 检查口播转写。
"""

import json
import re
import sys
from collections import namedtuple
from pathlib import Path

WORDS_DIR = Path(__file__).resolve().parent / "words"
PLATFORMS = ("douyin", "xiaohongshu")
Term = namedtuple("Term", "category source")
Hit = namedtuple("Hit", "start end category source")


def load_words(folder=WORDS_DIR):
    # Missing assets must fail the check, never read as zero matches.
    for stem in ("common", *PLATFORMS):
        if not (folder / (stem + ".json")).is_file():
            raise RuntimeError("本地词库缺失")
    return [json.loads(path.read_text("utf-8")) for path in sorted(folder.glob("*.json"))]


def whole(word):
    """Latin and numeric edges must not continue: 加v skips 加vip, no1 skips no10."""
    before = "(?<![a-z])" if re.match("[a-z]", word) else r"(?<!\d)" if re.match(r"\d", word) else ""
    after = "(?![a-z])" if re.search("[a-z]$", word) else r"(?!\d)" if re.search(r"\d$", word) else ""
    return before + re.escape(word) + after


def compile_words(words, wrap):
    # Alternatives are tried in order, so the longest word at a position wins.
    ordered = sorted(words, key=len, reverse=True)
    return re.compile("|".join(map(wrap, ordered))) if ordered else None


class Detector:
    def __init__(self, terms, exceptions, custom):
        self.terms = terms
        self.custom = {word: Term("自定义", "自定义") for word in custom}
        self.pattern = compile_words(terms, whole)
        self.custom_pattern = compile_words(self.custom, re.escape)
        # Look ahead so that overlapping exceptions are all found.
        neutral = compile_words(exceptions, re.escape)
        self.exceptions = neutral and re.compile("(?=(" + neutral.pattern + "))")

    def scan(self, text):
        """Return hits as [start, end) offsets into text.lower(), in reading order."""
        text = text.lower()
        neutral = [m.span(1) for m in self.exceptions.finditer(text)] if self.exceptions else []
        found = {}
        if self.pattern:
            for m in self.pattern.finditer(text):
                if not any(a <= m.start() and m.end() <= b for a, b in neutral):
                    found[m.span()] = self.terms[m.group()]
        # The editor's own words are matched separately: neither an exception nor
        # a longer dictionary word may hide them.
        if self.custom_pattern:
            for m in self.custom_pattern.finditer(text):
                found.setdefault(m.span(), self.custom[m.group()])
        return [Hit(*span, *found[span]) for span in sorted(found, key=lambda s: (s[0], -s[1]))]


def detector_for(platform, custom_words):
    """Shared lists apply to every channel, platform lists only to their own."""
    terms, exceptions = {}, set()
    for data in load_words():
        platforms = data.get("platforms", PLATFORMS)
        if platform not in platforms and not set(PLATFORMS) <= set(platforms):
            continue
        exceptions.update(word.lower() for word in data.get("exceptions", ()))
        for category, words in data["categories"].items():
            for word in words:
                terms.setdefault(word.lower(), Term(category, data["name"]))
    custom = [word.lower() for word in custom_words if word]
    return Detector(terms, exceptions, custom), platform in PLATFORMS


def offsets(text):
    """Map Python indices in lowercased input to UTF-16 offsets in the original."""
    starts = [0]
    for char in text:
        # For İ → i + combining dot there is no valid boundary between the two.
        end = starts[-1] + (2 if ord(char) > 0xffff else 1)
        starts.extend([None] * (len(char.lower()) - 1))
        starts.append(end)
    return starts


def inspect(request):
    detector, supported = detector_for(request["platform"], request["customWords"])
    hits = []
    for item in request["sources"]:
        bounds = offsets(item["text"])
        for hit in detector.scan(item["text"]):
            start, end = bounds[hit.start], bounds[hit.end]
            if start is None or end is None:
                continue
            hits.append(dict(key=item["key"], label=item["label"], category=hit.category,
                             source=hit.source, start=start, end=end))
    return dict(supported=supported, hits=hits)


if __name__ == "__main__":
    json.dump(inspect(json.load(sys.stdin)), sys.stdout, ensure_ascii=False)
