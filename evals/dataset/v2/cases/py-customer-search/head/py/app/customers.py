"""Customer data access."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone

from app.db import transaction


class DuplicateEmail(Exception):
    """A customer with this email already exists."""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def create_customer(conn: sqlite3.Connection, email: str, name: str) -> sqlite3.Row:
    try:
        with transaction(conn):
            cur = conn.execute(
                "INSERT INTO customers (email, name, created_at) VALUES (?, ?, ?)",
                (email.strip().lower(), name.strip(), now_iso()),
            )
    except sqlite3.IntegrityError as exc:
        raise DuplicateEmail(email) from exc
    row = get_customer(conn, int(cur.lastrowid))
    assert row is not None
    return row


def get_customer(conn: sqlite3.Connection, customer_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM customers WHERE id = ?", (customer_id,)).fetchone()


def find_by_email(conn: sqlite3.Connection, email: str) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM customers WHERE email = ?", (email.strip().lower(),)
    ).fetchone()


def search_customers(conn: sqlite3.Connection, term: str, limit: int) -> list[sqlite3.Row]:
    """Customers whose email or name contains `term`, case-insensitively."""
    term = term.strip().lower()
    return conn.execute(
        f"SELECT * FROM customers WHERE lower(email) LIKE '%{term}%'"
        f" OR lower(name) LIKE '%{term}%' ORDER BY id LIMIT ?",
        (limit,),
    ).fetchall()


def list_customers(conn: sqlite3.Connection, limit: int, offset: int) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT * FROM customers ORDER BY id LIMIT ? OFFSET ?", (limit, offset)
    ).fetchall()
