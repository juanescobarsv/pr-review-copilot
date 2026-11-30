"""Customer statement: recent invoices with their lines, payments and what is still owed."""

from __future__ import annotations

import sqlite3

from app.customers import get_customer
from app.invoices import lines_for, list_invoices
from app.payments import amount_paid


class UnknownCustomer(Exception):
    pass


def build_statement(conn: sqlite3.Connection, customer_id: int, limit: int) -> dict:
    customer = get_customer(conn, customer_id)
    if customer is None:
        raise UnknownCustomer(customer_id)

    entries = []
    outstanding = 0
    for invoice in list_invoices(conn, customer_id, limit, 0):
        lines = lines_for(conn, invoice["id"])
        paid = amount_paid(conn, invoice["id"])
        balance = invoice["total_cents"] - paid if invoice["status"] == "open" else 0
        outstanding += balance
        entries.append(
            {
                "number": invoice["number"],
                "status": invoice["status"],
                "issued_at": invoice["issued_at"],
                "due_at": invoice["due_at"],
                "total_cents": invoice["total_cents"],
                "paid_cents": paid,
                "balance_cents": balance,
                "lines": [
                    {
                        "description": line["description"],
                        "quantity": line["quantity"],
                        "unit_price_cents": line["unit_price_cents"],
                    }
                    for line in lines
                ],
            }
        )

    return {
        "customer": {"id": customer["id"], "name": customer["name"], "email": customer["email"]},
        "outstanding_cents": outstanding,
        "invoices": entries,
    }
