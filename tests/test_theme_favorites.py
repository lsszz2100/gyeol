import json
import unittest
from http.client import HTTPMessage
from unittest.mock import Mock, patch

import app
from core.theme_favorites import MAX_FAVORITES, is_favorite, normalize, toggle


class FavoritesTests(unittest.TestCase):
    ids = [str(i) for i in range(65)]
    valid = set(ids)

    def test_non_list(self):
        for value in (None, "1", {"1": True}, ("1",)):
            self.assertEqual(normalize(value, self.valid), [])

    def test_clean_in_order(self):
        self.assertEqual(normalize([" 3 ", 1, [], "bad", "2", "3"], self.valid), ["3", "2"])

    def test_limit(self):
        self.assertEqual(MAX_FAVORITES, 60)
        self.assertEqual(normalize(self.ids, self.valid), self.ids[:60])

    def test_prepend(self):
        self.assertEqual(toggle([" 1 ", "1"], "2", self.valid), ["2", "1"])

    def test_remove(self):
        self.assertEqual(toggle(["2", "1", "2"], "2", self.valid), ["1"])

    def test_evict_oldest(self):
        self.assertEqual(toggle(self.ids[:60], "60", self.valid), ["60", *self.ids[:59]])

    def test_invalid(self):
        for theme in ("bad", 1, []):
            with self.assertRaisesRegex(ValueError, "없는 테마입니다"):
                toggle([], theme, self.valid)

    def test_membership(self):
        self.assertTrue(is_favorite(["1"], "1"))
        self.assertFalse(is_favorite(["1"], "2"))
        self.assertFalse(is_favorite(None, "1"))


class ApiTests(unittest.TestCase):
    first, second = sorted(app.THEME_IDS)[:2]

    def setUp(self):
        self.cfg = {"ui_lang": "ko", "favorite_themes": ["bad"]}
        self.save = Mock(side_effect=self.cfg.update)
        for patches in (patch.multiple(app, load_config=Mock(side_effect=self.cfg.copy),
                                       save_config=self.save),
                        patch.object(app.licensing, "start_background")):
            patches.start()
            self.addCleanup(patches.stop)

    def post(self, req, licensed=True):
        data = json.dumps(req).encode()
        handler = Mock(path="/api/theme_favorite", headers=HTTPMessage())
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

    def test_toggle_saved(self):
        req = {"theme": self.first}
        self.assertEqual(self.post(req), {"ok": True, "favorites": [self.first]})
        self.save.assert_called_once_with({"ui_lang": "ko", "favorite_themes": [self.first]})
        self.assertEqual(self.post(req)["favorites"], [])
        self.assertEqual(self.cfg["favorite_themes"], [])

    def test_add_idempotent(self):
        for theme in (self.first, self.second, self.first):
            self.post({"theme": theme, "action": "add"})
        self.assertEqual(app.favorite_themes(), [self.second, self.first])

    def test_remove_idempotent(self):
        self.post({"theme": self.first})
        for _ in range(2):
            self.assertEqual(self.post({"theme": self.first, "action": "remove"})["favorites"], [])

    def test_invalid_theme(self):
        for req in ([], {}, {"theme": "../bad"}, {"theme": []}, {"theme": 1}):
            self.assertFalse(self.post(req)["ok"])
        self.save.assert_not_called()

    def test_invalid_action(self):
        for action in ("clear", [], None):
            self.assertFalse(self.post({"theme": self.first, "action": action})["ok"])
        self.save.assert_not_called()

    def test_license(self):
        self.post({"theme": self.first}, licensed=False)
        self.save.assert_not_called()

    def test_gallery(self):
        self.cfg["favorite_themes"] += [self.first, self.first]
        handler = Mock(path="/api/themes")
        app.KDesignHandler.do_GET(handler)
        status, result = handler._send_json.call_args.args
        self.assertEqual(status, 200)
        self.assertEqual(result["favorites"], [self.first])
        self.assertEqual(result["themes"], app.AVAILABLE_THEMES)
        self.assertIn("mood_styles", result)
        self.save.assert_not_called()
