"""Prepaid customer credit that can be applied to open invoices."""

from __future__ import annotations

import sqlite3

from app.customers import get_customer
from app.db import transaction
from app.invoices import get_invoice
from app.payments import record_payment


class CreditError(Exception):
    """The credit operation cannot be done."""


class InsufficientCredit(CreditError):
    def __init__(self, balance: int) -> None:
        super().__init__(f"insufficient credit, balance {balance}")
        self.balance = balance


def add_credit(conn: sqlite3.Connection, customer_id: int, amount_cents: int) -> int:
    """Top up a customer and return the new balance."""
    with transaction(conn):
        cur = conn.execute(
            "UPDATE customers SET credit_cents = credit_cents + ? WHERE id = ?",
            (amount_cents, customer_id),
        )
        if cur.rowcount == 0:
            raise CreditError("customer not found")
        row = conn.execute(
            "SELECT credit_cents FROM customers WHERE id = ?", (customer_id,)
        ).fetchone()
    return int(row["credit_cents"])


def apply_credit(
    conn: sqlite3.Connection, invoice_id: int, amount_cents: int, reference: str
) -> sqlite3.Row:
    """Pay part of an open invoice from the customer's credit balance."""
    invoice = get_invoice(conn, invoice_id)
    if invoice is None:
        raise CreditError("invoice not found")
    customer = get_customer(conn, invoice["customer_id"])
    balance = customer["credit_cents"]
    if amount_cents > balance:
        raise InsufficientCredit(balance)
    payment = record_payment(conn, invoice_id, amount_cents, "credit", reference)
    conn.execute(
        "UPDATE customers SET credit_cents = ? WHERE id = ?",
        (balance - amount_cents, customer["id"]),
    )
    return payment
