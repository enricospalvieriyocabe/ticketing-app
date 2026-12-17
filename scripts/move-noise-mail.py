"""Toglie dall'inbox le mail che non diventano ticket e le segna lette."""

import imaplib
import os

RULES = (
    (
        "no-ticket/rumore",
        (
            'in:inbox from:leone1947apparel.com subject:"Payment error"',
            'in:inbox from:carrerajeans.com subject:"Grazie per il tuo ordine"',
        ),
    ),
    (
        "no-ticket/corrieri/prenotazioni",
        ('in:inbox subject:"Codice Prenotazione ritiro"',),
    ),
    (
        "no-ticket/zalando/prezzi-bloccati",
        ('in:inbox subject:"Price updates have been blocked"',),
    ),
    (
        "no-ticket/amazon/venduto",
        ('in:inbox from:seller-notification@amazon.it subject:"Venduto, spedizione immediata"',),
    ),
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


def search(mailbox, query):
    mailbox.literal = query.encode()
    typ, data = mailbox.uid("SEARCH", "CHARSET", "UTF-8", "X-GM-RAW")
    if typ != "OK" or not data or not data[0]:
        return []
    return data[0].split()


def move(mailbox, label, uids):
    moved = 0
    for group in chunks(uids, 40):
        seq = b",".join(group)
        for command, value in (
            ("+X-GM-LABELS", f"({label})"),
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
    for label, _queries in RULES:
        mailbox.create(label)
    mailbox.select('"[Gmail]/Tutti i messaggi"')
    total = 0
    for label, queries in RULES:
        for query in queries:
            uids = search(mailbox, query)
            count = move(mailbox, label, uids)
            total += count
            print(f"{count} -> {label} | {query}")
    print("MOVED", total)
    mailbox.logout()


if __name__ == "__main__":
    main()
