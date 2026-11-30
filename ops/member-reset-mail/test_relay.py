import http.client
import json
import smtplib
import threading
import unittest
from unittest.mock import MagicMock, patch
from relay import Settings, LocalServer, PATH, deliver, make_handler, make_message

S = Settings("b" * 64, "receiver@example.org", "sender@example.org",
             "https://members.example.org/account/temporary-password/",
             "smtp.example.org", "test-user", "fixture-password")
C = "a" * 32

class RelayTest(unittest.TestCase):
    def setUp(self):
        self.mail = []
        def send(_, msg):
            self.mail.append(msg)
            if getattr(self, "reject_delivery", False):
                raise smtplib.SMTPException("private upstream detail")
            return True
        self.server = LocalServer(("127.0.0.1", 0), make_handler(S, send))
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def call(self, data, key=S.bearer, path=PATH):
        c = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=2)
        try:
            body = json.dumps(data)
            c.request("POST", path, body, {"Authorization": "Bearer " + key, "Content-Type": "application/json"})
            r = c.getresponse()
            return r.status, json.loads(r.read())
        finally:
            c.close()

    def test_scoped_delivery(self):
        status, response = self.call({"to": S.recipient, "code": C})
        self.assertEqual((status, response), (200, {"accepted": True}))
        msg, = self.mail
        self.assertEqual(msg["To"], S.recipient)
        self.assertIn(C, msg.get_content())
        self.assertIn(S.reset_url + "\n", msg.get_content())
        self.assertNotIn(C, S.reset_url)

    def test_rejects_wrong_destination_secret_oversize_and_code(self):
        self.assertEqual(self.call({"to": "other@example.org", "code": C})[0], 400)
        self.assertEqual(self.call({"to": S.recipient, "code": C}, "wrong")[0], 403)
        self.assertEqual(self.call({"to": S.recipient, "code": C + "\r\n"})[0], 400)
        self.assertEqual(self.call({"to": S.recipient, "code": "a" * 1024})[0], 400)
        self.assertEqual(self.call({"to": S.recipient, "code": C}, path=PATH + "?x=1")[0], 404)
        self.assertEqual(self.mail, [])

    def test_failure_does_not_echo_provider_detail_or_code(self):
        self.reject_delivery = True
        self.assertEqual(self.call({"to": S.recipient, "code": C}), (503, {"accepted": False}))

    def test_smtp_uses_tls_before_login(self):
        for port in (465, 587):
            from dataclasses import replace
            config = replace(S, smtp_port=port)
            with patch("relay.smtplib.SMTP_SSL") as ssl_open, patch("relay.smtplib.SMTP") as plain_open:
                connection = MagicMock()
                ssl_open.return_value = plain_open.return_value = connection
                connection.send_message.return_value = {}
                self.assertTrue(deliver(config, make_message(config, config.recipient, C)))
                methods = [call[0] for call in connection.method_calls]
                if port == 587:
                    self.assertLess(methods.index("starttls"), methods.index("login"))
                    ssl_open.assert_not_called()
                else:
                    plain_open.assert_not_called()
                self.assertLess(methods.index("login"), methods.index("send_message"))

if __name__ == "__main__":
    unittest.main()
