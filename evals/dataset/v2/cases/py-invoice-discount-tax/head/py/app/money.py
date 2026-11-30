"""Integer-cent money helpers. Amounts are never floats."""

from __future__ import annotations


def line_total(quantity: int, unit_price_cents: int) -> int:
    return quantity * unit_price_cents


def apply_percent(cents: int, percent: int) -> int:
    """`percent` of `cents`, rounded half up."""
    return (cents * percent + 50) // 100


def tax_for(subtotal_cents: int, rate_bps: int) -> int:
    """Tax in cents for a rate in basis points, rounded half up."""
    return (subtotal_cents * rate_bps + 5_000) // 10_000


def format_cents(cents: int, currency: str = "USD") -> str:
    sign = "-" if cents < 0 else ""
    whole, frac = divmod(abs(cents), 100)
    return f"{sign}{whole:,}.{frac:02d} {currency}"
