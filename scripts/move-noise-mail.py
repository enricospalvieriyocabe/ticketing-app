"""Sposta il rumore noto da inbox a no-ticket/rumore e lo segna letto."""

import imaplib
import os

LABEL = "no-ticket/rumore"
QUERIES = (
    ("leone1947apparel.com", '"Payment error"'),
    ("carrerajeans.com", '"Grazie per il tuo ordine"'),
)


def password():
    path = os.environ.get(
        "GMAIL_APP_PASSWORD_FILE",
        "/var/www/yoc-ticketing/.secrets/gmail-app-password",
    )
    return open(path, encoding="utf-8").read().strip().replace(" ", "")


def chunks(items, size):
    for i in range(0, len(items), size):
        yield items[i : i + size]


def search(mailbox, sender, subject):
    typ, data = mailbox.uid("SEARCH", "FROM", sender, "SUBJECT", subject)
    if typ != "OK" or not data or not data[0]:
        return []
    return data[0].split()


def move(mailbox, uids):
    moved = 0
    for group in chunks(uids, 40):
        seq = b",".join(group)
        for command, value in (
            ("+X-GM-LABELS", f"({LABEL})"),
            ("-X-GM-LABELS", r"(\Inbox)"),
            ("+FLAGS", r"(\Seen)"),
        ):
            typ, _ = mailbox.uid("STORE", seq, command, value)
            if typ != "OK":
                raise SystemExit(f"{command} failed")
        moved += len(group)
    return moved


def main():
    mailbox = imaplib.IMAP4_SSL("imap.gmail.com", 993)
    mailbox.login("ticket@yocabe.com", password())
    typ, _ = mailbox.create(LABEL)
    print("CREATE", typ)
    mailbox.select("INBOX")
    total = 0
    for sender, subject in QUERIES:
        uids = search(mailbox, sender, subject)
        count = move(mailbox, uids)
        total += count
        print(f"{count} {sender} {subject}")
    print("MOVED", total)
    mailbox.logout()


if __name__ == "__main__":
    main()
