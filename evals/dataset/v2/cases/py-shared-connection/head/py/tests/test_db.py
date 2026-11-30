from __future__ import annotations

from app.db import close_shared, shared_connection


def test_shared_connection_is_reused(settings) -> None:
    first = shared_connection(settings.db_path)
    second = shared_connection(settings.db_path)

    assert first is second


def test_close_shared_opens_a_new_connection_next_time(settings) -> None:
    first = shared_connection(settings.db_path)

    close_shared()

    assert shared_connection(settings.db_path) is not first


def test_routes_work_on_the_shared_connection(client) -> None:
    created = client.post("/customers", json={"email": "ada@example.com", "name": "Ada"})
    fetched = client.get(f"/customers/{created.json()['id']}")

    assert fetched.status_code == 200
    assert fetched.json()["email"] == "ada@example.com"
