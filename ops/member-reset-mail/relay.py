"""Single-recipient pilot relay. Bind to loopback behind a trusted HTTPS proxy."""
from dataclasses import dataclass, field
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, HTTPServer
import hmac
import json
import os
import re
import smtplib
import ssl
from urllib.parse import urlsplit

ADDR = re.compile(r"[A-Za-z0-9._+%\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+", re.ASCII)
HEX = re.compile(r"[0-9a-f]{64}", re.ASCII)
CODE = re.compile(r"[0-9a-f]{32}", re.ASCII)
MAX_BODY = 1024
PATH = "/kitsnode/pilot-reset-mail"


@dataclass(frozen=True)
class Settings:
    bearer: str = field(repr=False)
    recipient: str
    sender: str
    reset_url: str
    smtp_host: str
    smtp_username: str = field(repr=False)
    smtp_password: str = field(repr=False)
    smtp_port: int = 465

    def __post_init__(self):
        url = urlsplit(self.reset_url)
        if (not HEX.fullmatch(self.bearer)
            or not all(len(x) <= 254 and ADDR.fullmatch(x) for x in (self.recipient, self.sender))
            or url.scheme != "https" or not url.hostname or url.username or url.password
            or url.query or url.fragment or not url.path.endswith("/account/temporary-password/")
            or not re.fullmatch(r"[a-zA-Z0-9.-]{1,253}", self.smtp_host)
            or self.smtp_port not in {465, 587} or not self.smtp_username or not self.smtp_password):
            raise ValueError("mail_relay_config_invalid")

def make_message(config, recipient, code):
    message = EmailMessage()
    message["From"] = config.sender
    message["To"] = recipient
    message["Subject"] = "[키츠노드] 임시 비밀번호 안내"
    message.set_content(
        f"키츠노드에서 임시 비밀번호 발급을 요청했습니다.\n\n"
        f"임시 비밀번호: {code}\n"
        f"15분 이내에 아래 페이지에서 이메일과 임시 비밀번호를 입력한 뒤 새 비밀번호를 설정해 주세요.\n"
        f"{config.reset_url}\n\n요청한 적이 없다면 이 메일을 무시해 주세요."
    )
    return message

def deliver(config, message):
    tls = ssl.create_default_context()
    if config.smtp_port == 465:
        conn = smtplib.SMTP_SSL(config.smtp_host, config.smtp_port, timeout=5, context=tls)
    else:
        conn = smtplib.SMTP(config.smtp_host, config.smtp_port, timeout=5)
    # A quit failure after DATA acknowledgement is not a failed delivery.
    try:
        if config.smtp_port == 587:
            conn.ehlo()
            conn.starttls(context=tls)
            conn.ehlo()
        conn.login(config.smtp_username, config.smtp_password)
        return not conn.send_message(message, from_addr=config.sender, to_addrs=[str(message["To"])])
    finally:
        conn.close()

def make_handler(config, send=deliver):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass
        def reply(self, status, accepted=False):
            body = json.dumps({"accepted": accepted}).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        def do_POST(self):
            if self.path != PATH:
                return self.reply(404)
            auth = self.headers.get_all("Authorization") or []
            if len(auth) != 1 or not hmac.compare_digest(auth[0].encode(), ("Bearer " + config.bearer).encode()):
                return self.reply(403)
            lengths = self.headers.get_all("Content-Length") or []
            if (len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,4}", lengths[0])
                or not 1 <= int(lengths[0]) <= MAX_BODY or self.headers.get("Transfer-Encoding")
                or self.headers.get_content_type() != "application/json"):
                return self.reply(400)
            try:
                data = json.loads(self.rfile.read(int(lengths[0])))
            except (ValueError, UnicodeError, OSError):
                return self.reply(400)
            if (not isinstance(data, dict) or set(data) != {"to", "code"}
                or not isinstance(data["to"], str) or data["to"].lower() != config.recipient.lower()
                or not isinstance(data["code"], str) or not CODE.fullmatch(data["code"])):
                return self.reply(400)
            try:
                accepted = send(config, make_message(config, config.recipient, data["code"])) is True
            except (OSError, smtplib.SMTPException, ValueError):
                accepted = False
            return self.reply(200 if accepted else 503, accepted)
    return Handler

class LocalServer(HTTPServer):
    def get_request(self):
        conn, address = super().get_request()
        conn.settimeout(5)
        return conn, address

if __name__ == "__main__":
    var = os.environ
    settings = Settings(var["KITSNODE_RESET_MAIL_SECRET"], var["KITSNODE_RESET_MAIL_PILOT_RECIPIENT"],
                        var["KITSNODE_SMTP_SENDER"], var["KITSNODE_RESET_SCREEN_URL"], var["KITSNODE_SMTP_HOST"],
                        var["KITSNODE_SMTP_USERNAME"], var["KITSNODE_SMTP_PASSWORD"],
                        int(var.get("KITSNODE_SMTP_PORT", "465")))
    with LocalServer(("127.0.0.1", int(var.get("KITSNODE_RESET_RELAY_PORT", "8741"))), make_handler(settings)) as server:
        server.serve_forever()
