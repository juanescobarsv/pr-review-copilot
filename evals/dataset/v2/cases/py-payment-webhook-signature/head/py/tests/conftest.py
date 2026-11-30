from __future__ import annotations

import sqlite3
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.db import connect, init_schema
from app.main import app


@pytest.fixture()
def settings(tmp_path, monkeypatch) -> Iterator[Settings]:
    monkeypatch.setenv("BILLING_ADMIN_TOKEN", "test-admin-token")
    monkeypatch.setenv("BILLING_WEBHOOK_SECRET", "test-webhook-secret")
    monkeypatch.setenv("BILLING_DB_PATH", str(tmp_path / "test.db"))
    get_settings.cache_clear()
    yield get_settings()
    get_settings.cache_clear()


@pytest.fixture()
def conn(settings: Settings) -> Iterator[sqlite3.Connection]:
    connection = connect(settings.db_path)
    init_schema(connection)
    yield connection
    connection.close()


@pytest.fixture()
def client(settings: Settings) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        test_client.headers["X-Admin-Token"] = settings.admin_token
        yield test_client
