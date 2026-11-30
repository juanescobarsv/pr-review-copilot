from __future__ import annotations

from datetime import date

import pytest

from app.customers import create_customer
from app.invoices import LineInput, create_invoice
from app.payments import record_payment
from app.periods import period_bounds, revenue_for_period


@pytest.mark.parametrize(
    ("year", "month", "last_day"),
    [(2026, 1, 31), (2026, 2, 28), (2028, 2, 29), (2026, 4, 30), (2026, 11, 30)],
)
def test_period_bounds(year: int, month: int, last_day: int) -> None:
    first, last = period_bounds(year, month)

    assert first == date(year, month, 1)
    assert last == date(year, month, last_day)


def test_period_bounds_rejects_bad_month() -> None:
    with pytest.raises(ValueError):
        period_bounds(2026, 13)


def test_revenue_counts_only_invoices_issued_in_the_month(conn, settings) -> None:
    customer = create_customer(conn, "ada@example.com", "Ada")
    in_march = create_invoice(
        conn, settings, customer["id"], [LineInput("Seat", 1, 1_000)], today=date(2026, 3, 31)
    )
    create_invoice(
        conn, settings, customer["id"], [LineInput("Seat", 1, 9_000)], today=date(2026, 4, 1)
    )
    record_payment(conn, in_march["id"], in_march["total_cents"], "card", "p-1")

    report = revenue_for_period(conn, 2026, 3)

    assert report["invoices"] == 1
    assert report["invoiced_cents"] == in_march["total_cents"]
    assert report["paid_cents"] == in_march["total_cents"]
    assert report["period_end"] == "2026-03-31"
