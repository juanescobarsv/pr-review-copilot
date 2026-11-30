from __future__ import annotations

from datetime import date

import pytest

from app.customers import create_customer
from app.invoices import CustomerNotFound, InvoiceError, LineInput, create_invoice, lines_for
from app.money import format_cents, tax_for
from app.payments import Overpayment, amount_paid, record_payment


def test_tax_rounds_half_up() -> None:
    assert tax_for(1_000, 825) == 83
    assert tax_for(10, 825) == 1
    assert tax_for(0, 825) == 0


def test_format_cents() -> None:
    assert format_cents(123_456) == "1,234.56 USD"
    assert format_cents(-5) == "-0.05 USD"


def test_create_invoice_totals_and_numbering(conn, settings) -> None:
    customer = create_customer(conn, "Ada@Example.com", "Ada")
    lines = [LineInput("Seat", 2, 1_500), LineInput("Setup", 1, 5_000)]

    first = create_invoice(conn, settings, customer["id"], lines, today=date(2026, 3, 1))
    second = create_invoice(conn, settings, customer["id"], lines, today=date(2026, 3, 2))

    assert first["subtotal_cents"] == 8_000
    assert first["tax_cents"] == 660
    assert first["total_cents"] == 8_660
    assert first["due_at"] == "2026-03-31"
    assert (first["number"], second["number"]) == ("INV-2026-00001", "INV-2026-00002")
    assert [r["description"] for r in lines_for(conn, first["id"])] == ["Seat", "Setup"]


def test_create_invoice_rejects_bad_input(conn, settings) -> None:
    customer = create_customer(conn, "ada@example.com", "Ada")
    with pytest.raises(InvoiceError):
        create_invoice(conn, settings, customer["id"], [])
    with pytest.raises(CustomerNotFound):
        create_invoice(conn, settings, 999, [LineInput("Seat", 1, 100)])


def test_payment_is_idempotent_and_closes_invoice(conn, settings) -> None:
    customer = create_customer(conn, "ada@example.com", "Ada")
    invoice = create_invoice(conn, settings, customer["id"], [LineInput("Seat", 1, 1_000)])

    part = record_payment(conn, invoice["id"], 500, "card", "pay-1")
    again = record_payment(conn, invoice["id"], 500, "card", "pay-1")
    assert part["id"] == again["id"]
    assert amount_paid(conn, invoice["id"]) == 500

    with pytest.raises(Overpayment):
        record_payment(conn, invoice["id"], 1_000, "card", "pay-2")

    record_payment(conn, invoice["id"], invoice["total_cents"] - 500, "card", "pay-3")
    status = conn.execute("SELECT status FROM invoices WHERE id = ?", (invoice["id"],)).fetchone()
    assert status["status"] == "paid"


def test_routes_require_admin_token(client) -> None:
    assert client.get("/health").status_code == 200
    anonymous = client.get("/customers/1", headers={"X-Admin-Token": "wrong"})
    assert anonymous.status_code == 401
    created = client.post("/customers", json={"email": "ada@example.com", "name": "Ada"})
    assert created.status_code == 201
    duplicate = client.post("/customers", json={"email": "ADA@example.com", "name": "Ada"})
    assert duplicate.status_code == 409
