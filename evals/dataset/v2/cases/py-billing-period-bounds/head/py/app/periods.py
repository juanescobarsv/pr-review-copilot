"""Calendar billing periods and per-period revenue."""

from __future__ import annotations

import sqlite3
from datetime import date, timedelta


def period_bounds(year: int, month: int) -> tuple[date, date]:
    """First and last day (both inclusive) of a calendar month."""
    if not 1 <= month <= 12:
        raise ValueError(f"month must be 1-12, got {month}")
    first = date(year, month, 1)
    last = date(year, month + 1, 1) - timedelta(days=1)
    return first, last


def revenue_for_period(conn: sqlite3.Connection, year: int, month: int) -> dict:
    """Invoiced and collected amounts for invoices issued in the month, void invoices excluded."""
    first, last = period_bounds(year, month)
    row = conn.execute(
        "SELECT COUNT(*) AS invoices,"
        " COALESCE(SUM(total_cents), 0) AS invoiced_cents,"
        " COALESCE(SUM(CASE WHEN status = 'paid' THEN total_cents ELSE 0 END), 0) AS paid_cents"
        " FROM invoices WHERE issued_at BETWEEN ? AND ? AND status != 'void'",
        (first.isoformat(), last.isoformat()),
    ).fetchone()
    return {
        "period_start": first.isoformat(),
        "period_end": last.isoformat(),
        "invoices": row["invoices"],
        "invoiced_cents": row["invoiced_cents"],
        "paid_cents": row["paid_cents"],
    }
