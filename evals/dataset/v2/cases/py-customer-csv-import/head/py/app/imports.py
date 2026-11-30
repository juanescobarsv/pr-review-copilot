"""Bulk customer import from CSV text with `email` and `name` columns."""

from __future__ import annotations

import csv
import io
import sqlite3

from app.customers import DuplicateEmail, create_customer


def import_customers(conn: sqlite3.Connection, text: str) -> dict[str, int]:
    """Create one customer per row; existing emails are counted, not updated."""
    reader = csv.DictReader(io.StringIO(text))
    imported = 0
    duplicates = 0
    for row in reader:
        email = (row.get("email") or "").strip()
        name = (row.get("name") or "").strip()
        if not email and not name:
            continue
        try:
            create_customer(conn, email, name)
            imported += 1
        except DuplicateEmail:
            duplicates += 1
        except Exception:
            continue
    return {"imported": imported, "duplicates": duplicates}
