"""Payments against open invoices."""

from __future__ import annotations

import sqlite3

from app.customers import now_iso
from app.db import transaction


class PaymentError(Exception):
    """The payment cannot be recorded."""


class InvoiceNotFound(PaymentError):
    pass


class InvoiceNotPayable(PaymentError):
    pass


class Overpayment(PaymentError):
    pass


def amount_paid(conn: sqlite3.Connection, invoice_id: int) -> int:
    row = conn.execute(
        "SELECT COALESCE(SUM(amount_cents), 0) AS paid FROM payments WHERE invoice_id = ?",
        (invoice_id,),
    ).fetchone()
    return int(row["paid"])


def record_payment(
    conn: sqlite3.Connection,
    invoice_id: int,
    amount_cents: int,
    method: str,
    reference: str,
) -> sqlite3.Row:
    """Idempotent on `reference`: a repeat returns the stored payment."""
    if amount_cents <= 0:
        raise PaymentError("amount must be positive")
    with transaction(conn):
        existing = conn.execute(
            "SELECT * FROM payments WHERE reference = ?", (reference,)
        ).fetchone()
        if existing is not None:
            return existing
        invoice = conn.execute(
            "SELECT status, total_cents FROM invoices WHERE id = ?", (invoice_id,)
        ).fetchone()
        if invoice is None:
            raise InvoiceNotFound(invoice_id)
        if invoice["status"] != "open":
            raise InvoiceNotPayable(invoice["status"])
        paid = amount_paid(conn, invoice_id)
        if paid + amount_cents > invoice["total_cents"]:
            raise Overpayment(invoice["total_cents"] - paid)
        cur = conn.execute(
            "INSERT INTO payments (invoice_id, amount_cents, method, reference, created_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (invoice_id, amount_cents, method, reference, now_iso()),
        )
        if paid + amount_cents == invoice["total_cents"]:
            conn.execute("UPDATE invoices SET status = 'paid' WHERE id = ?", (invoice_id,))
    return conn.execute("SELECT * FROM payments WHERE id = ?", (cur.lastrowid,)).fetchone()
