"""HTTP routes. Everything except /health needs the admin token."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

from app import customers, invoices, payments, templates
from app.auth import require_admin
from app.config import Settings, get_settings
from app.db import connect, init_schema


@asynccontextmanager
async def lifespan(_: FastAPI):
    conn = connect(get_settings().db_path)
    try:
        init_schema(conn)
    finally:
        conn.close()
    yield


app = FastAPI(title="Billing Service", lifespan=lifespan)
router = APIRouter(dependencies=[Depends(require_admin)])


def get_conn(settings: Settings = Depends(get_settings)) -> Iterator[sqlite3.Connection]:
    conn = connect(settings.db_path)
    try:
        yield conn
    finally:
        conn.close()


class CustomerIn(BaseModel):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+$")
    name: str = Field(min_length=1, max_length=120)


class LineIn(BaseModel):
    description: str = Field(min_length=1, max_length=200)
    quantity: int = Field(ge=1, le=10_000)
    unit_price_cents: int = Field(ge=0, le=100_000_000)


class InvoiceIn(BaseModel):
    customer_id: int
    lines: list[LineIn] = Field(min_length=1, max_length=100)


class PaymentIn(BaseModel):
    amount_cents: int = Field(ge=1)
    method: str = Field(min_length=1, max_length=32)
    reference: str = Field(min_length=1, max_length=64)


class TemplateIn(BaseModel):
    yaml: str = Field(min_length=1, max_length=20_000)


def page_bounds(settings: Settings, limit: int | None, offset: int) -> tuple[int, int]:
    size = min(limit or settings.default_page_size, settings.max_page_size)
    return size, offset


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.post("/customers", status_code=201)
def create_customer(body: CustomerIn, conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    try:
        return dict(customers.create_customer(conn, body.email, body.name))
    except customers.DuplicateEmail:
        raise HTTPException(status_code=409, detail="email already registered") from None


@router.get("/customers/{customer_id}")
def get_customer(customer_id: int, conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    row = customers.get_customer(conn, customer_id)
    if row is None:
        raise HTTPException(status_code=404, detail="customer not found")
    return dict(row)


@router.get("/customers/{customer_id}/invoices")
def customer_invoices(
    customer_id: int,
    limit: int | None = Query(default=None, ge=1),
    offset: int = Query(default=0, ge=0),
    conn: sqlite3.Connection = Depends(get_conn),
    settings: Settings = Depends(get_settings),
) -> list[dict]:
    size, start = page_bounds(settings, limit, offset)
    return [dict(r) for r in invoices.list_invoices(conn, customer_id, size, start)]


@router.post("/invoices", status_code=201)
def create_invoice(
    body: InvoiceIn,
    conn: sqlite3.Connection = Depends(get_conn),
    settings: Settings = Depends(get_settings),
) -> dict:
    lines = [invoices.LineInput(**line.model_dump()) for line in body.lines]
    try:
        row = invoices.create_invoice(conn, settings, body.customer_id, lines)
    except invoices.CustomerNotFound:
        raise HTTPException(status_code=404, detail="customer not found") from None
    return dict(row)


@router.get("/invoices/{invoice_id}")
def get_invoice(invoice_id: int, conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    row = invoices.get_invoice(conn, invoice_id)
    if row is None:
        raise HTTPException(status_code=404, detail="invoice not found")
    return {**dict(row), "lines": [dict(r) for r in invoices.lines_for(conn, invoice_id)]}


@router.post("/invoices/{invoice_id}/payments", status_code=201)
def pay_invoice(
    invoice_id: int, body: PaymentIn, conn: sqlite3.Connection = Depends(get_conn)
) -> dict:
    try:
        row = payments.record_payment(
            conn, invoice_id, body.amount_cents, body.method, body.reference
        )
    except payments.InvoiceNotFound:
        raise HTTPException(status_code=404, detail="invoice not found") from None
    except payments.PaymentError as exc:
        raise HTTPException(status_code=409, detail=str(exc) or type(exc).__name__) from None
    return dict(row)


@router.put("/templates/{name}")
def put_template(
    name: str, body: TemplateIn, conn: sqlite3.Connection = Depends(get_conn)
) -> dict[str, str]:
    try:
        return templates.save_template(conn, name, body.yaml)
    except templates.TemplateError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.get("/templates/{name}/render/{invoice_id}")
def render_template(
    name: str, invoice_id: int, conn: sqlite3.Connection = Depends(get_conn)
) -> dict[str, str]:
    try:
        return templates.render_for_invoice(conn, name, invoice_id)
    except templates.TemplateError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None


app.include_router(router)
