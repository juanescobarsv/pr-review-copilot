from __future__ import annotations

from datetime import date

from app.customers import create_customer
from app.invoices import LineInput, create_invoice
from app.mailer import MailerError
from app.payments import record_payment
from app.reminders import due_for_reminder, send_reminders


class FakeMailer:
    def __init__(self, fail_for: set[str] | None = None) -> None:
        self.sent: list[tuple[str, str, str]] = []
        self._fail_for = fail_for or set()

    def send(self, to: str, subject: str, body: str) -> None:
        if to in self._fail_for:
            raise MailerError("refused")
        self.sent.append((to, subject, body))


def _invoice(conn, settings, email: str, issued: date, cents: int = 1_000):
    customer = create_customer(conn, email, email.split("@")[0].title())
    return create_invoice(conn, settings, customer["id"], [LineInput("Seat", 1, cents)], today=issued)


def test_only_overdue_open_invoices_are_selected(conn, settings) -> None:
    late = _invoice(conn, settings, "late@example.com", date(2026, 1, 1))
    _invoice(conn, settings, "fresh@example.com", date(2026, 3, 1))
    paid = _invoice(conn, settings, "paid@example.com", date(2026, 1, 1))
    record_payment(conn, paid["id"], paid["total_cents"], "card", "p-1")

    rows = due_for_reminder(conn, date(2026, 3, 10))

    assert [r["id"] for r in rows] == [late["id"]]


def test_reminder_is_not_repeated_within_the_interval(conn, settings) -> None:
    _invoice(conn, settings, "late@example.com", date(2026, 1, 1))
    mailer = FakeMailer()

    first = send_reminders(conn, mailer, date(2026, 3, 10))
    same_week = send_reminders(conn, mailer, date(2026, 3, 16))
    next_week = send_reminders(conn, mailer, date(2026, 3, 17))

    assert (first.sent, same_week.sent, next_week.sent) == (1, 0, 1)
    assert len(mailer.sent) == 2


def test_failed_send_is_retried_and_does_not_stop_the_batch(conn, settings) -> None:
    _invoice(conn, settings, "bad@example.com", date(2026, 1, 1))
    _invoice(conn, settings, "good@example.com", date(2026, 1, 2))
    mailer = FakeMailer(fail_for={"bad@example.com"})

    summary = send_reminders(conn, mailer, date(2026, 3, 10))

    assert (summary.sent, summary.failed) == (1, 1)
    assert [m[0] for m in mailer.sent] == ["good@example.com"]
    assert len(due_for_reminder(conn, date(2026, 3, 10))) == 1


def test_email_mentions_the_open_amount(conn, settings) -> None:
    invoice = _invoice(conn, settings, "late@example.com", date(2026, 1, 1), cents=2_000)
    record_payment(conn, invoice["id"], 500, "card", "p-1")
    mailer = FakeMailer()

    send_reminders(conn, mailer, date(2026, 3, 10))

    owed = invoice["total_cents"] - 500
    assert f"{owed // 100}.{owed % 100:02d} USD" in mailer.sent[0][2]
