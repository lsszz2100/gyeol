import unittest
from copy import deepcopy
from unittest.mock import Mock, patch

import app
from core.present_time import analyze, extract, measure


class MeasureTests(unittest.TestCase):
    def test_korean(self):
        self.assertEqual(measure("가힣ㄱᄀ" * 75), dict(ko_chars=300, en_words=0, seconds=60))

    def test_english(self):
        self.assertEqual(measure("it's well-made " * 70)["seconds"], 60)

    def test_mixed(self):
        result = measure("한字かなカ Hello 1,234.50 " * 7)
        self.assertEqual(result, dict(ko_chars=35, en_words=14, seconds=13))

    def test_empty(self):
        self.assertEqual(measure(" \n ")["seconds"], 0)

    def test_minimum(self):
        self.assertEqual(measure("A")["seconds"], 2)

    def test_rounding(self):
        self.assertEqual([measure("가" * n)["seconds"] for n in (12, 13)], [2, 3])


class ExtractTests(unittest.TestCase):
    def test_hidden(self):
        html = "A<style>hidden</style><!--skip--><script>bad()</script> B"
        self.assertEqual(extract(html), dict(body="A B", notes=""))

    def test_asides(self):
        html = ('<aside class="footnotes">body</aside><aside class="a notes b">'
                ' A <aside>B</aside> C</aside>\n end')
        self.assertEqual(extract(html), dict(body="body end", notes="A B C"))

    def test_entities(self):
        self.assertEqual(extract("  A &amp;\n B&nbsp; C ")["body"], "A & B C")

    def test_non_string(self):
        self.assertEqual(extract(None), dict(body="", notes=""))


class AnalyzeTests(unittest.TestCase):
    def test_notes_threshold(self):
        slides = [f'Title<aside class="notes">{notes}</aside>'
                  for notes in ("   ", "12345 6789", "12345 67890")]
        rows = analyze(slides)["slides"]
        self.assertEqual([r["source"] for r in rows], ["slide", "slide", "notes"])
        self.assertEqual([r["chars"] for r in rows], [5, 5, 11])
        self.assertEqual(rows[2]["title"], "Title")

    def test_shares_and_sum(self):
        result = analyze(["가" * 12] * 3)
        self.assertEqual(result["total_seconds"], 6)
        self.assertAlmostEqual(sum(row["share"] for row in result["slides"]), 1, delta=.02)

    def test_zero_share(self):
        self.assertEqual(analyze([""])["slides"][0]["share"], 0)

    def test_thresholds(self):
        for seconds, expected in [(53, "under"), (54, "ok"), (66, "ok"), (67, "over")]:
            with self.subTest(seconds=seconds):
                result = analyze(["가" * (5 * seconds)], 1)
                self.assertEqual(result["verdict"], expected)
                self.assertEqual(result["diff_seconds"], seconds - 60)

    def test_duration(self):
        self.assertEqual(analyze(["가" * 225])["total_text"], "45초")
        result = analyze(["가" * 305])
        self.assertEqual(result["total_text"], "1분 1초")
        self.assertEqual(result["slides"][0]["text"], "1:01")

    def test_empty(self):
        for slides in ([], None, "abc", [None, 42]):
            result = analyze(slides)
            self.assertEqual(result["slides"], [])
            self.assertEqual(result["total_seconds"], 0)
            self.assertEqual(result["verdict"], "under")

    def test_mixed_types(self):
        self.assertEqual(analyze([None, "A", 3])["slide_count"], 1)

    def test_slide_limit(self):
        self.assertEqual(analyze(["A"] * 121)["slide_count"], 120)

    def test_text_limit(self):
        long = "글" * 50000
        for html in (long, long + '<aside class="notes">' + long + '</aside>'):
            row = analyze([html])["slides"][0]
            self.assertEqual((row["chars"], row["seconds"], len(row["title"])), (4000, 800, 40))

    def test_invalid_targets(self):
        for target in (0, 181, "10", "5", True, None, float("nan")):
            self.assertEqual(analyze([], target)["target_minutes"], 10)


class ApiTests(unittest.TestCase):
    def get(self, query=""):
        handler = Mock(path="/api/present_time" + query)
        html = '<section class="slide">Topic<aside class="notes">' + "가" * 300 + '</aside></section>'
        with patch.dict(app.ACTIVE_PROJECT, slides_html=html):
            before = deepcopy(app.ACTIVE_PROJECT)
            app.KDesignHandler.do_GET(handler)
            self.assertEqual(app.ACTIVE_PROJECT, before)
        return handler._send_json.call_args.args

    def test_response(self):
        status, result = self.get()
        self.assertEqual(status, 200)
        self.assertTrue(result["ok"])
        self.assertEqual(result["slide_count"], 1)
        self.assertEqual(result["total_seconds"], 60)
        self.assertEqual(result["total_text"], "1분 0초")
        self.assertEqual(result["target_minutes"], 10)
        self.assertEqual(result["target_seconds"], 600)
        self.assertEqual(result["diff_seconds"], -540)
        self.assertEqual(result["verdict"], "under")
        self.assertTrue(result["verdict_text"] and result["advice"])
        self.assertEqual(result["slides"], [dict(idx=0, title="Topic", source="notes",
                                                 chars=300, seconds=60, text="1:00", share=1)])

    def test_valid_targets(self):
        for minutes in (1, 180):
            status, result = self.get(f"?target={minutes}")
            self.assertEqual(status, 200)
            self.assertEqual(result["target_minutes"], minutes)

    def test_bad_targets(self):
        for target in ("", "0", "181", "0010", "-1", "1.5", "４", "5%0A", "5&target=6"):
            with self.subTest(target=target):
                status, result = self.get("?target=" + target)
                self.assertEqual(status, 400)
                self.assertFalse(result["ok"])
                self.assertEqual(result["message"], "목표 시간은 1~180분 사이 숫자여야 합니다.")
