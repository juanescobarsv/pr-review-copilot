"""Accounts-receivable reports."""

from __future__ import annotations

import sqlite3
from datetime import date

BUCKETS = ("current", "1-30", "31-60", "61-90", "90+")


def bucket_for(days_overdue: int) -> str:
    if days_overdue <= 0:
        return "current"
    if days_overdue <= 30:
        return "1-30"
    if days_overdue <= 60:
        return "31-60"
    if days_overdue <= 90:
        return "61-90"
    return "90+"


def aging_report(conn: sqlite3.Connection, today: date) -> dict[str, dict[str, int]]:
    """Open balances grouped by how late they are: {bucket: {"invoices": n, "owed_cents": c}}."""
    open_invoices = conn.execute(
        "SELECT id, total_cents, due_at FROM invoices WHERE status = 'open'"
    ).fetchall()
    payments = conn.execute("SELECT invoice_id, amount_cents FROM payments").fetchall()

    report = {name: {"invoices": 0, "owed_cents": 0} for name in BUCKETS}
    for invoice in open_invoices:
        paid = sum(p["amount_cents"] for p in payments if p["invoice_id"] == invoice["id"])
        owed = invoice["total_cents"] - paid
        if owed <= 0:
            continue
        overdue = (today - date.fromisoformat(invoice["due_at"])).days
        entry = report[bucket_for(overdue)]
        entry["invoices"] += 1
        entry["owed_cents"] += owed
    return report
