"""Invoice creation and lookup."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta

from app.config import Settings
from app.customers import now_iso
from app.db import transaction
from app.money import line_total, tax_for


class InvoiceError(Exception):
    """The invoice request is invalid."""


class CustomerNotFound(InvoiceError):
    pass


@dataclass(frozen=True)
class LineInput:
    description: str
    quantity: int
    unit_price_cents: int


def create_invoice(
    conn: sqlite3.Connection,
    settings: Settings,
    customer_id: int,
    lines: Sequence[LineInput],
    *,
    today: date | None = None,
) -> sqlite3.Row:
    if not lines:
        raise InvoiceError("an invoice needs at least one line")
    issued = today or date.today()
    due = issued + timedelta(days=settings.payment_terms_days)
    subtotal = sum(line_total(line.quantity, line.unit_price_cents) for line in lines)
    tax = tax_for(subtotal, settings.tax_rate_bps)
    total = subtotal + tax
    with transaction(conn):
        if conn.execute("SELECT 1 FROM customers WHERE id = ?", (customer_id,)).fetchone() is None:
            raise CustomerNotFound(customer_id)
        number = _next_number(conn, issued.year)
        cur = conn.execute(
            "INSERT INTO invoices (customer_id, number, status, subtotal_cents, tax_cents,"
            " total_cents, issued_at, due_at, created_at) VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?)",
            (
                customer_id,
                number,
                subtotal,
                tax,
                total,
                issued.isoformat(),
                due.isoformat(),
                now_iso(),
            ),
        )
        invoice_id = int(cur.lastrowid)
        conn.executemany(
            "INSERT INTO invoice_lines (invoice_id, description, quantity, unit_price_cents)"
            " VALUES (?, ?, ?, ?)",
            [(invoice_id, ln.description, ln.quantity, ln.unit_price_cents) for ln in lines],
        )
    row = get_invoice(conn, invoice_id)
    assert row is not None
    return row


def _next_number(conn: sqlite3.Connection, year: int) -> str:
    """Runs inside the caller's BEGIN IMMEDIATE, so two requests cannot read the same count."""
    row = conn.execute(
        "SELECT COUNT(*) AS n FROM invoices WHERE number LIKE ?", (f"INV-{year}-%",)
    ).fetchone()
    return f"INV-{year}-{row['n'] + 1:05d}"


def get_invoice(conn: sqlite3.Connection, invoice_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM invoices WHERE id = ?", (invoice_id,)).fetchone()


def lines_for(conn: sqlite3.Connection, invoice_id: int) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY id", (invoice_id,)
    ).fetchall()


def get_invoices_by_ids(
    conn: sqlite3.Connection, ids: Sequence[int], *, chunk_size: int = 500
) -> dict[int, sqlite3.Row]:
    """Rows for the ids that exist. Chunked to stay under SQLite's bound-variable limit."""
    unique = list(dict.fromkeys(ids))
    found: dict[int, sqlite3.Row] = {}
    for start in range(0, len(unique), chunk_size):
        chunk = unique[start : start + chunk_size]
        # Only "?" placeholders are interpolated; the ids themselves are bound parameters.
        marks = ",".join("?" * len(chunk))
        rows = conn.execute(f"SELECT * FROM invoices WHERE id IN ({marks})", chunk).fetchall()  # noqa: S608
        found.update({row["id"]: row for row in rows})
    return found


def lines_for_invoices(
    conn: sqlite3.Connection, ids: Sequence[int], *, chunk_size: int = 500
) -> dict[int, list[sqlite3.Row]]:
    """Lines grouped by invoice id, each group in insertion order."""
    unique = list(dict.fromkeys(ids))
    grouped: dict[int, list[sqlite3.Row]] = defaultdict(list)
    for start in range(0, len(unique), chunk_size):
        chunk = unique[start : start + chunk_size]
        marks = ",".join("?" * len(chunk))
        rows = conn.execute(
            f"SELECT * FROM invoice_lines WHERE invoice_id IN ({marks}) ORDER BY id",  # noqa: S608
            chunk,
        ).fetchall()
        for row in rows:
            grouped[row["invoice_id"]].append(row)
    return grouped


def list_invoices(
    conn: sqlite3.Connection, customer_id: int, limit: int, offset: int
) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT * FROM invoices WHERE customer_id = ? ORDER BY id DESC LIMIT ? OFFSET ?",
        (customer_id, limit, offset),
    ).fetchall()
