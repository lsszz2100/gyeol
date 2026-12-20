import unittest

from core.slide_ops import set_notes


class SetNotesTests(unittest.TestCase):
    slide = '<section class="slide">hi</section>'

    def test_preserves_backslashes(self):
        text = r'경로 C:\Users\me 확인'
        self.assertIn(f'<aside class="notes">{text}</aside>', set_notes(self.slide, text))

    def test_escapes_html_and_converts_newlines(self):
        result = set_notes(self.slide, " <안녕> &\n다음 줄 ")
        self.assertIn('<aside class="notes">&lt;안녕&gt; &amp;<br>다음 줄</aside>', result)

    def test_empty_notes_remove_existing_notes(self):
        slide = '<section class="slide">hi<aside class="notes">기존</aside></section>'
        self.assertEqual(set_notes(slide, ""), self.slide)
