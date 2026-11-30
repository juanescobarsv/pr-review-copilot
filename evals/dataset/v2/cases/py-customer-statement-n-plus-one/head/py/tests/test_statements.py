from __future__ import annotations

import pytest

from app.customers import create_customer
from app.invoices import LineInput, create_invoice
from app.payments import record_payment
from app.statements import UnknownCustomer, build_statement


def test_statement_lists_balances(conn, settings) -> None:
    customer = create_customer(conn, "ada@example.com", "Ada")
    paid = create_invoice(conn, settings, customer["id"], [LineInput("Seat", 1, 1_000)])
    record_payment(conn, paid["id"], paid["total_cents"], "card", "p-1")
    open_invoice = create_invoice(
        conn, settings, customer["id"], [LineInput("Seat", 2, 1_000), LineInput("Setup", 1, 500)]
    )
    record_payment(conn, open_invoice["id"], 400, "card", "p-2")

    statement = build_statement(conn, customer["id"], 25)

    assert [e["number"] for e in statement["invoices"]] == [open_invoice["number"], paid["number"]]
    assert statement["invoices"][0]["paid_cents"] == 400
    assert statement["outstanding_cents"] == open_invoice["total_cents"] - 400
    assert [line["description"] for line in statement["invoices"][0]["lines"]] == ["Seat", "Setup"]


def test_statement_respects_limit(conn, settings) -> None:
    customer = create_customer(conn, "ada@example.com", "Ada")
    for _ in range(3):
        create_invoice(conn, settings, customer["id"], [LineInput("Seat", 1, 100)])

    assert len(build_statement(conn, customer["id"], 2)["invoices"]) == 2


def test_statement_unknown_customer(conn) -> None:
    with pytest.raises(UnknownCustomer):
        build_statement(conn, 5, 25)
