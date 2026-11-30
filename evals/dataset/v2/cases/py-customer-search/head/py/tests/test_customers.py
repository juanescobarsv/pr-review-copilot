from __future__ import annotations

from app.customers import create_customer, search_customers


def test_search_matches_name_and_email_case_insensitively(conn) -> None:
    create_customer(conn, "ada@example.com", "Ada Lovelace")
    create_customer(conn, "grace@navy.example", "Grace Hopper")
    create_customer(conn, "lin@example.com", "Lin")

    by_name = search_customers(conn, "LOVELACE", 10)
    by_email = search_customers(conn, "example.com", 10)

    assert [r["email"] for r in by_name] == ["ada@example.com"]
    assert [r["email"] for r in by_email] == ["ada@example.com", "lin@example.com"]


def test_search_respects_limit(conn) -> None:
    for n in range(4):
        create_customer(conn, f"user{n}@example.com", f"User {n}")

    assert len(search_customers(conn, "user", 3)) == 3


def test_search_route(client) -> None:
    client.post("/customers", json={"email": "ada@example.com", "name": "Ada"})

    response = client.get("/customers/search", params={"q": "ada"})

    assert response.status_code == 200
    assert [r["name"] for r in response.json()] == ["Ada"]
