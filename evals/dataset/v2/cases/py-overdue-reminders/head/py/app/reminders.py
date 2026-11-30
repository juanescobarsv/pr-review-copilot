"""Overdue-invoice reminder emails."""

from __future__ import annotations

import logging
import sqlite3
from dataclasses import dataclass
from datetime import date, timedelta

from app.db import transaction
from app.mailer import Mailer, MailerError
from app.money import format_cents
from app.payments import amount_paid

logger = logging.getLogger(__name__)

REMINDER_INTERVAL_DAYS = 7
BATCH_SIZE = 200


@dataclass(frozen=True)
class ReminderSummary:
    sent: int
    failed: int


def due_for_reminder(
    conn: sqlite3.Connection, today: date, limit: int = BATCH_SIZE
) -> list[sqlite3.Row]:
    """Open invoices past their due date with no reminder in the last REMINDER_INTERVAL_DAYS."""
    cutoff = today - timedelta(days=REMINDER_INTERVAL_DAYS)
    return conn.execute(
        "SELECT i.id, i.number, i.total_cents, i.currency, i.due_at, c.email, c.name"
        " FROM invoices i JOIN customers c ON c.id = i.customer_id"
        " WHERE i.status = 'open' AND i.due_at < ?"
        " AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.invoice_id = i.id AND r.sent_at > ?)"
        " ORDER BY i.due_at, i.id LIMIT ?",
        (today.isoformat(), cutoff.isoformat(), limit),
    ).fetchall()


def send_reminders(conn: sqlite3.Connection, mailer: Mailer, today: date) -> ReminderSummary:
    """Send one reminder per due invoice. A failed send is not recorded, so the next run retries it."""
    sent = 0
    failed = 0
    for row in due_for_reminder(conn, today):
        owed = row["total_cents"] - amount_paid(conn, row["id"])
        body = (
            f"Hello {row['name']},\n\n"
            f"Invoice {row['number']} was due on {row['due_at']} and "
            f"{format_cents(owed, row['currency'])} is still open.\n"
        )
        try:
            mailer.send(row["email"], f"Invoice {row['number']} is overdue", body)
        except MailerError:
            logger.warning("reminder for invoice %s was not sent", row["number"])
            failed += 1
            continue
        with transaction(conn):
            conn.execute(
                "INSERT INTO reminders (invoice_id, sent_at) VALUES (?, ?)",
                (row["id"], today.isoformat()),
            )
        sent += 1
    return ReminderSummary(sent=sent, failed=failed)
