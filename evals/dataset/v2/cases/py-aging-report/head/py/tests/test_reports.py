from __future__ import annotations

from datetime import date

import pytest

from app.customers import create_customer
from app.invoices import LineInput, create_invoice
from app.payments import record_payment
from app.reports import aging_report, bucket_for


@pytest.mark.parametrize(
    ("days", "bucket"),
    [(-5, "current"), (0, "current"), (1, "1-30"), (30, "1-30"), (31, "31-60"), (91, "90+")],
)
def test_bucket_for(days: int, bucket: str) -> None:
    assert bucket_for(days) == bucket


def test_aging_report_groups_open_balances(conn, settings) -> None:
    customer = create_customer(conn, "ada@example.com", "Ada")
    late = create_invoice(
        conn, settings, customer["id"], [LineInput("Seat", 1, 1_000)], today=date(2026, 1, 1)
    )
    create_invoice(
        conn, settings, customer["id"], [LineInput("Seat", 1, 2_000)], today=date(2026, 3, 1)
    )
    record_payment(conn, late["id"], 300, "card", "p-1")

    report = aging_report(conn, date(2026, 3, 10))

    assert report["31-60"] == {"invoices": 1, "owed_cents": late["total_cents"] - 300}
    assert report["current"]["invoices"] == 1
    assert report["90+"] == {"invoices": 0, "owed_cents": 0}
