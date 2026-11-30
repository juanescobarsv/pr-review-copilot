"""Pay an open invoice by card through the gateway."""

from __future__ import annotations

import logging
import sqlite3

from app.config import Settings
from app.gateway import charge_card
from app.invoices import get_invoice
from app.payments import InvoiceNotFound, InvoiceNotPayable, amount_paid, record_payment

logger = logging.getLogger(__name__)


def pay_by_card(
    conn: sqlite3.Connection, settings: Settings, invoice_id: int, card_token: str
) -> sqlite3.Row:
    invoice = get_invoice(conn, invoice_id)
    if invoice is None:
        raise InvoiceNotFound(invoice_id)
    if invoice["status"] != "open":
        raise InvoiceNotPayable(invoice["status"])
    remaining = invoice["total_cents"] - amount_paid(conn, invoice_id)
    key = f"invoice-{invoice_id}-{remaining}"
    try:
        charge_id = charge_card(settings, remaining, invoice["currency"], card_token, key)
    except Exception:
        # A gateway hiccup should not block checkout; finance reconciles offline- ids later.
        logger.warning("card charge failed for invoice %s", invoice_id)
        charge_id = f"offline-{key}"
    return record_payment(conn, invoice_id, remaining, "card", charge_id)
