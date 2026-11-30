"""CSV export of a single invoice into the export directory."""

from __future__ import annotations

import csv
import os
import sqlite3

from app.invoices import get_invoice, lines_for
from app.money import format_cents

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


class ExportError(Exception):
    """The invoice cannot be exported."""


def _cell(value: str) -> str:
    """Spreadsheets run cells that start with a formula character; prefix them with a quote."""
    return "'" + value if value.startswith(_FORMULA_PREFIXES) else value


def export_invoice_csv(
    conn: sqlite3.Connection, export_dir: str, invoice_id: int, filename: str
) -> str:
    invoice = get_invoice(conn, invoice_id)
    if invoice is None:
        raise ExportError(f"invoice {invoice_id} not found")
    if not filename.endswith(".csv"):
        filename += ".csv"
    os.makedirs(export_dir, exist_ok=True)
    path = os.path.join(export_dir, filename)
    with open(path, "w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["invoice", invoice["number"]])
        writer.writerow(["description", "quantity", "unit_price", "line_total"])
        for line in lines_for(conn, invoice_id):
            unit = line["unit_price_cents"]
            writer.writerow(
                [
                    _cell(line["description"]),
                    line["quantity"],
                    format_cents(unit, invoice["currency"]),
                    format_cents(unit * line["quantity"], invoice["currency"]),
                ]
            )
        writer.writerow(["subtotal", format_cents(invoice["subtotal_cents"], invoice["currency"])])
        writer.writerow(["tax", format_cents(invoice["tax_cents"], invoice["currency"])])
        writer.writerow(["total", format_cents(invoice["total_cents"], invoice["currency"])])
    return path
