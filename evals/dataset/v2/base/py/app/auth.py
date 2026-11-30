"""Admin token check shared by every route except /health."""

from __future__ import annotations

import hmac

from fastapi import Depends, Header, HTTPException

from app.config import Settings, get_settings


def require_admin(
    x_admin_token: str = Header(default=""),
    settings: Settings = Depends(get_settings),
) -> None:
    if not hmac.compare_digest(x_admin_token.encode(), settings.admin_token.encode()):
        raise HTTPException(status_code=401, detail="invalid admin token")
