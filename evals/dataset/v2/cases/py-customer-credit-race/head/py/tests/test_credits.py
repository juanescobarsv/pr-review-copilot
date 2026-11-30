from __future__ import annotations

import pytest

from app.credits import CreditError, InsufficientCredit, add_credit, apply_credit
from app.customers import create_customer, get_customer
from app.invoices import LineInput, create_invoice


def _customer_with_invoice(conn, settings, credit_cents: int):
    customer = create_customer(conn, "ada@example.com", "Ada")
    add_credit(conn, customer["id"], credit_cents)
    invoice = create_invoice(conn, settings, customer["id"], [LineInput("Seat", 1, 1_000)])
    return customer, invoice


def test_add_credit_accumulates(conn) -> None:
    customer = create_customer(conn, "ada@example.com", "Ada")
    assert add_credit(conn, customer["id"], 300) == 300
    assert add_credit(conn, customer["id"], 200) == 500


def test_add_credit_unknown_customer(conn) -> None:
    with pytest.raises(CreditError):
        add_credit(conn, 99, 100)


def test_apply_credit_reduces_balance_and_pays_invoice(conn, settings) -> None:
    customer, invoice = _customer_with_invoice(conn, settings, 700)

    payment = apply_credit(conn, invoice["id"], 400, "credit-1")

    assert payment["method"] == "credit"
    assert get_customer(conn, customer["id"])["credit_cents"] == 300


def test_apply_credit_cannot_exceed_balance(conn, settings) -> None:
    customer, invoice = _customer_with_invoice(conn, settings, 100)

    with pytest.raises(InsufficientCredit) as caught:
        apply_credit(conn, invoice["id"], 400, "credit-1")

    assert caught.value.balance == 100
    assert get_customer(conn, customer["id"])["credit_cents"] == 100
