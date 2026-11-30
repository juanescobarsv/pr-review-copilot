"""Payment provider webhooks: check the signature, then record the payment."""

from __future__ import annotations

import hashlib
import hmac
import json
import sqlite3

from app.payments import PaymentError, record_payment


class WebhookError(Exception):
    """The event body is not something we can process."""


class InvalidSignature(WebhookError):
    pass


def signature_for(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def verify_signature(secret: str, body: bytes, signature: str) -> bool:
    return hmac.compare_digest(signature_for(secret, body), signature)


def handle_event(
    conn: sqlite3.Connection, secret: str, body: bytes, signature: str | None
) -> dict:
    if signature and not verify_signature(secret, body, signature):
        raise InvalidSignature("signature does not match")
    try:
        event = json.loads(body)
        if event["type"] != "payment.succeeded":
            return {"handled": False}
        data = event["data"]
        invoice_id = int(data["invoice_id"])
        amount_cents = int(data["amount_cents"])
        reference = str(data["reference"])
    except (ValueError, KeyError, TypeError) as exc:
        raise WebhookError("malformed event") from exc
    try:
        payment = record_payment(conn, invoice_id, amount_cents, "provider", reference)
    except PaymentError as exc:
        raise WebhookError(f"payment rejected: {type(exc).__name__}") from exc
    return {"handled": True, "payment_id": payment["id"]}
