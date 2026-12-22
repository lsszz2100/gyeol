import html
import json
import re
import unittest
from http.client import HTTPMessage
from pathlib import Path
from unittest.mock import Mock, patch

import app
from core import exporter
from core.find_replace import find_slides, replace_slides


class FindTests(unittest.TestCase):
    def test_summary_and_order(self):
        slides = ["aaaaa", None, "b", "aa"]
        stats = {"total": 3, "slides": [{"idx": 0, "count": 2}, {"idx": 3, "count": 1}]}
        self.assertEqual(find_slides(slides, "aa"), stats)
        self.assertEqual(replace_slides(slides, "aa", "z"), (["zza", None, "b", "z"], stats))
        self.assertEqual(slides[0], "aaaaa")

    def test_attributes(self):
        start = """<a class="a" style="a" href="a" data-x='data-title="a"' onclick="a()" title="> a"><img src="a">"""
        self.assertEqual(replace_slides([start + "a</a>"], "a", "b")[0], [start + "b</a>"])

    def test_title(self):
        src = '<section data-title="회사"><h1>회사</h1></section>'
        new, stats = replace_slides([src], "회사", "기업")
        self.assertEqual(stats["total"], 2)
        self.assertEqual(new, [src.replace("회사", "기업")])

    def test_notes(self):
        src = '<aside class="small notes extra">x<b>x</b></aside>'
        self.assertEqual(replace_slides([src + "x"], "x", "y")[0], [src + "y"])
        self.assertEqual(replace_slides([src], "x", "y", True)[0],
                         ['<aside class="small notes extra">y<b>y</b></aside>'])

    def test_case(self):
        self.assertEqual(find_slides(["Aa"], "a")["total"], 2)
        self.assertEqual(replace_slides(["Aa"], "a", "", case_sensitive=True)[0], ["A"])

    def test_entities(self):
        src = '<p data-title="R&amp;D">\nR&#38;D &lt;&gt;</p>'
        self.assertEqual(find_slides([src], "R&D")["total"], 2)
        self.assertEqual(replace_slides([src], "R&D <>", "<&>")[0],
                         ['<p data-title="R&amp;D">\n&lt;&amp;&gt;</p>'])

    def test_literal(self):
        value = r'\1\g<0>$'
        self.assertEqual(replace_slides([".*"], ".*", value)[0], [html.escape(value)])

    def test_injection(self):
        src = '<section data-title="x">x</section>'
        value = '''"'><script>alert(1)</script>&'''
        self.assertEqual(replace_slides([src], "x", value)[0], [src.replace("x", html.escape(value))])

    def test_literal_angle(self):
        self.assertEqual(replace_slides(["<1>"], "1", "script")[0], ["&lt;script&gt;"])

    def test_validation(self):
        for q in (None, "", "  ", "x" * 201, "x\0"):
            with self.subTest(q=q), self.assertRaises(ValueError):
                find_slides([], q)
        for r in (None, 1, "x" * 501, "\0"):
            with self.subTest(r=r), self.assertRaises(ValueError):
                replace_slides([], "x", r)
        self.assertEqual(find_slides(None, "x")["total"], 0)
        self.assertEqual(replace_slides(["x x "], " x ", "")[0], ["x"])

    def test_unchanged(self):
        src = "<p   id='x'>&#65;</p>"
        for query in ("B", "A"):
            self.assertIs(replace_slides([src], query, "A")[0][0], src)

    def test_excluded(self):
        src = "<style>x</style><script>x</script><!--x--><span>x</span>y"
        self.assertEqual(find_slides([src], "x", True)["total"], 1)
        self.assertEqual(find_slides([src], "xy")["total"], 0)

    def test_export_labels(self):
        root = Path(__file__).resolve().parents[1] / "static"
        formats = re.findall('data-fmt="(.*?)"', (root / "index.html").read_text(encoding="utf8"))
        labels = re.search(r"const FMT_LABEL = \{([^}]+)", (root / "js/app.js").read_text(encoding="utf8"))
        for fmt in formats:
            self.assertRegex(labels[1], rf"\b{fmt}:")


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.src = '<section class="slide">x</section>\n\n<section class="slide">X</section>'
        self.persist = Mock()
        patches = patch.multiple(app, ACTIVE_PROJECT={"slides_html": self.src}, UNDO=[],
                                 _persist_active=self.persist)
        patches.start()
        self.addCleanup(patches.stop)

    def post(self, licensed=True, **req):
        data = json.dumps(req).encode()
        handler = Mock(path="/api/find_replace", headers=HTTPMessage())
        handler.headers["Content-Type"] = "application/json"
        handler.headers["Content-Length"] = str(len(data))
        handler.rfile.read.return_value = data
        handler._license_ok.return_value = licensed
        app.KDesignHandler.do_POST(handler)
        if not licensed:
            handler._license_block.assert_called_once()
            return
        status, result = handler._send_json.call_args.args
        self.assertEqual(status, 200)
        return result

    def test_read_only(self):
        self.post(False, action="replace", query="x")
        self.assertEqual(self.post(query="x")["total"], 2)
        self.assertFalse(self.post(query=" ")["ok"])
        self.assertFalse(self.post(query="x", notes="false")["ok"])
        self.assertEqual(self.post(action="replace", query="z"),
                         {"ok": True, "total": 0, "changed": 0, "slides": []})
        self.assertEqual(self.post(action="replace", query="x", replacement="x", case_sensitive=True)["changed"], 0)
        self.persist.assert_not_called()
        self.assertEqual(app.UNDO, [])

    def test_replace_undo(self):
        res = self.post(action="replace", query="x", replacement="R&D", idx=1)
        self.assertEqual(res["changed"], 2)
        self.assertEqual(res["project"]["slides_html"].count("R&amp;D"), 2)
        self.persist.assert_called_once()
        undo = app._slide_op({"op": "undo"})
        self.assertEqual(undo["idx"], 1)
        self.assertEqual(undo["project"]["slides_html"], self.src)

    def test_notes_export(self):
        app._slide_op({"op": "notes", "idx": 1, "text": "R&D"})
        self.assertEqual(self.post(query="R&D")["total"], 0)
        res = self.post(action="replace", query="R&D", replacement="A&B", notes=True)
        src = res["project"]["slides_html"]
        self.assertEqual(exporter.slide_notes(src), ["", "A&B"])
        for export in (exporter.slide_deck_to_txt, exporter.slide_deck_to_markdown):
            self.assertIn("A&B", export(src))
