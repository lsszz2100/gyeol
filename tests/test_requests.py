import unittest
from http.client import HTTPMessage
from unittest.mock import Mock, patch

from app import KDesignHandler, MAX_BODY
from core.netguard import BlockedURL, check_url


class RequestTests(unittest.TestCase):
    @patch("core.netguard.socket.getaddrinfo")
    def test_invalid_port_before_dns(self, lookup):
        for port in ("abc", "99999"):
            with self.subTest(port=port), self.assertRaises(BlockedURL):
                check_url(f"http://example.com:{port}/")
        lookup.assert_not_called()

    def post(self, *lengths):
        handler = Mock(path="/test", headers=HTTPMessage(), close_connection=False)
        handler.headers["Content-Type"] = "application/json"
        for length in lengths:
            handler.headers["Content-Length"] = length
        handler.rfile.read.return_value = b"{}"
        KDesignHandler.do_POST(handler)
        return handler

    def test_reject_before_read(self):
        for lengths, status in [
            (("abc",), 400), (("-1",), 400), (("2", "3"), 400),
            ((str(MAX_BODY + 1),), 413), (("9" * 5000,), 413),
        ]:
            with self.subTest(status=status, prefix=lengths[0][:10]):
                handler = self.post(*lengths)
                self.assertEqual(handler._send_json.call_args.args[0], status)
                self.assertTrue(handler.close_connection)
                handler.rfile.read.assert_not_called()

    def test_valid_length(self):
        self.post("02").rfile.read.assert_called_once_with(2)
