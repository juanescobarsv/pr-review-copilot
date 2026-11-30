from __future__ import annotations

import csv

import pytest

from app.customers import create_customer
from app.exports import ExportError, export_invoice_csv
from app.invoices import LineInput, create_invoice


def _invoice(conn, settings, description="Seat"):
    customer = create_customer(conn, "ada@example.com", "Ada")
    return create_invoice(conn, settings, customer["id"], [LineInput(description, 2, 1_500)])


def test_export_writes_lines_and_totals(conn, settings, tmp_path) -> None:
    invoice = _invoice(conn, settings)

    path = export_invoice_csv(conn, str(tmp_path), invoice["id"], "march")

    with open(path, newline="", encoding="utf-8") as handle:
        rows = list(csv.reader(handle))
    assert path.endswith("march.csv")
    assert rows[0] == ["invoice", invoice["number"]]
    assert rows[2] == ["Seat", "2", "15.00 USD", "30.00 USD"]
    assert rows[-1] == ["total", "32.48 USD"]


def test_export_neutralizes_formula_cells(conn, settings, tmp_path) -> None:
    invoice = _invoice(conn, settings, description="=HYPERLINK(\"http://example.test\")")

    path = export_invoice_csv(conn, str(tmp_path), invoice["id"], "formula.csv")

    with open(path, newline="", encoding="utf-8") as handle:
        assert list(csv.reader(handle))[2][0].startswith("'=")


def test_export_unknown_invoice(conn, tmp_path) -> None:
    with pytest.raises(ExportError):
        export_invoice_csv(conn, str(tmp_path), 42, "x")
