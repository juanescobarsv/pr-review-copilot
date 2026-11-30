from __future__ import annotations

import pytest

from app.customers import create_customer
from app.invoices import LineInput, create_invoice
from app.templates import TemplateError, parse_template, render_for_invoice, save_template

YAML = """
subject: "Invoice $invoice_number"
body: |
  Hello $customer_name, $total is due on $due_date. $unknown stays as written.
"""


def test_parse_template_requires_subject_and_body() -> None:
    assert parse_template(YAML)["subject"] == "Invoice $invoice_number"
    with pytest.raises(TemplateError):
        parse_template("subject: only a subject")
    with pytest.raises(TemplateError):
        parse_template("- a\n- list")


def test_save_replaces_an_existing_template(conn) -> None:
    save_template(conn, "reminder", YAML)
    saved = save_template(conn, "reminder", YAML.replace("Hello", "Hi"))

    assert saved["body"].startswith("Hi ")
    count = conn.execute("SELECT COUNT(*) AS n FROM message_templates").fetchone()["n"]
    assert count == 1


def test_render_fills_known_fields_only(conn, settings) -> None:
    customer = create_customer(conn, "ada@example.com", "Ada")
    invoice = create_invoice(conn, settings, customer["id"], [LineInput("Seat", 1, 1_000)])
    save_template(conn, "reminder", YAML)

    rendered = render_for_invoice(conn, "reminder", invoice["id"])

    assert rendered["subject"] == f"Invoice {invoice['number']}"
    assert "Hello Ada, 10.83 USD" in rendered["body"]
    assert "$unknown stays as written." in rendered["body"]


def test_render_unknown_template(conn) -> None:
    with pytest.raises(TemplateError):
        render_for_invoice(conn, "missing", 1)
