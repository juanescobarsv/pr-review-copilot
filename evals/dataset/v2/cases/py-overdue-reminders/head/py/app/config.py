"""Runtime settings, read once from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache


@dataclass(frozen=True)
class Settings:
    db_path: str
    admin_token: str
    tax_rate_bps: int = 825
    default_page_size: int = 25
    max_page_size: int = 100
    payment_terms_days: int = 30
    smtp_host: str = "localhost"
    smtp_port: int = 25
    mail_from: str = "billing@example.test"


@lru_cache
def get_settings() -> Settings:
    token = os.environ.get("BILLING_ADMIN_TOKEN", "")
    if not token:
        raise RuntimeError("BILLING_ADMIN_TOKEN is not set")
    return Settings(
        db_path=os.environ.get("BILLING_DB_PATH", "billing.db"),
        admin_token=token,
        tax_rate_bps=int(os.environ.get("BILLING_TAX_RATE_BPS", "825")),
        smtp_host=os.environ.get("BILLING_SMTP_HOST", "localhost"),
        smtp_port=int(os.environ.get("BILLING_SMTP_PORT", "25")),
        mail_from=os.environ.get("BILLING_MAIL_FROM", "billing@example.test"),
    )
