"""Client for the card payment gateway."""

from __future__ import annotations

import httpx

from app.config import Settings


class GatewayError(Exception):
    """The gateway call failed or the card was not charged."""


def charge_card(
    settings: Settings,
    amount_cents: int,
    currency: str,
    card_token: str,
    idempotency_key: str,
) -> str:
    """Charge the card and return the gateway charge id."""
    try:
        response = httpx.post(
            f"{settings.gateway_url}/v1/charges",
            json={"amount": amount_cents, "currency": currency.lower(), "source": card_token},
            headers={
                "Authorization": f"Bearer {settings.gateway_key}",
                "Idempotency-Key": idempotency_key,
            },
            timeout=10.0,
        )
        response.raise_for_status()
        body = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise GatewayError(f"gateway request failed: {type(exc).__name__}") from exc
    if body.get("status") != "succeeded":
        raise GatewayError(f"charge not completed: {body.get('status')!r}")
    return str(body["id"])
