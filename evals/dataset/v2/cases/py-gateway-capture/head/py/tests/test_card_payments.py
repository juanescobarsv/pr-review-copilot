from __future__ import annotations

import pytest

from app import card_payments
from app.customers import create_customer
from app.gateway import GatewayError
from app.invoices import LineInput, create_invoice
from app.payments import InvoiceNotPayable


def _invoice(conn, settings):
    customer = create_customer(conn, "ada@example.com", "Ada")
    return create_invoice(conn, settings, customer["id"], [LineInput("Seat", 1, 1_000)])


def test_successful_charge_records_the_gateway_id(conn, settings, monkeypatch) -> None:
    invoice = _invoice(conn, settings)
    monkeypatch.setattr(card_payments, "charge_card", lambda *args: "ch_123")

    payment = card_payments.pay_by_card(conn, settings, invoice["id"], "tok_visa")

    assert payment["reference"] == "ch_123"
    assert payment["amount_cents"] == invoice["total_cents"]
    status = conn.execute("SELECT status FROM invoices WHERE id = ?", (invoice["id"],)).fetchone()
    assert status["status"] == "paid"


def test_paid_invoice_cannot_be_charged_again(conn, settings, monkeypatch) -> None:
    invoice = _invoice(conn, settings)
    monkeypatch.setattr(card_payments, "charge_card", lambda *args: "ch_123")
    card_payments.pay_by_card(conn, settings, invoice["id"], "tok_visa")

    with pytest.raises(InvoiceNotPayable):
        card_payments.pay_by_card(conn, settings, invoice["id"], "tok_visa")


def test_gateway_outage_is_recorded_for_reconciliation(conn, settings, monkeypatch) -> None:
    invoice = _invoice(conn, settings)

    def down(*args):
        raise GatewayError("timeout")

    monkeypatch.setattr(card_payments, "charge_card", down)

    payment = card_payments.pay_by_card(conn, settings, invoice["id"], "tok_visa")

    assert payment["reference"].startswith("offline-")
