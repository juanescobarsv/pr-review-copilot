# Billing service (py)

Small invoicing API: customers, invoices with line items, and payments. FastAPI on top of the
standard library `sqlite3` module; money is stored as integer cents.

- `app/config.py`: settings from the environment (`BILLING_ADMIN_TOKEN` is required).
- `app/db.py`: one connection per request; `transaction()` wraps `BEGIN IMMEDIATE`.
- `app/customers.py`, `app/invoices.py`, `app/payments.py`: data access and business rules.
- `app/main.py`: HTTP routes, all behind the admin token except `/health`.

Run the tests with `pytest` from this directory.
