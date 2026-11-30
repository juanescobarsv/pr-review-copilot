from __future__ import annotations

import json

from app.customers import create_customer
from app.invoices import LineInput, create_invoice
from app.webhooks import signature_for


def _event(invoice_id: int, amount_cents: int, reference: str = "evt-1") -> bytes:
    return json.dumps(
        {
            "type": "payment.succeeded",
            "data": {"invoice_id": invoice_id, "amount_cents": amount_cents, "reference": reference},
        }
    ).encode()


def _open_invoice(conn, settings):
    customer = create_customer(conn, "ada@example.com", "Ada")
    return create_invoice(conn, settings, customer["id"], [LineInput("Seat", 1, 1_000)])


def test_signed_event_records_payment(client, conn, settings) -> None:
    invoice = _open_invoice(conn, settings)
    body = _event(invoice["id"], 500)

    response = client.post(
        "/webhooks/payments",
        content=body,
        headers={"X-Provider-Signature": signature_for(settings.webhook_secret, body)},
    )

    assert response.status_code == 200
    assert response.json()["handled"] is True


def test_wrong_signature_is_rejected(client, conn, settings) -> None:
    invoice = _open_invoice(conn, settings)

    response = client.post(
        "/webhooks/payments",
        content=_event(invoice["id"], 500),
        headers={"X-Provider-Signature": "0" * 64},
    )

    assert response.status_code == 401


def test_other_event_types_are_ignored(client, settings) -> None:
    body = json.dumps({"type": "customer.updated", "data": {}}).encode()

    response = client.post(
        "/webhooks/payments",
        content=body,
        headers={"X-Provider-Signature": signature_for(settings.webhook_secret, body)},
    )

    assert response.json() == {"handled": False}


def test_malformed_event_is_a_client_error(client, settings) -> None:
    body = b"{not json"

    response = client.post(
        "/webhooks/payments",
        content=body,
        headers={"X-Provider-Signature": signature_for(settings.webhook_secret, body)},
    )

    assert response.status_code == 400
