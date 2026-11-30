from __future__ import annotations

from app.customers import find_by_email
from app.imports import import_customers


def test_import_creates_customers(conn) -> None:
    text = "email,name\nada@example.com,Ada\ngrace@example.com,Grace\n"

    result = import_customers(conn, text)

    assert result == {"imported": 2, "duplicates": 0}
    assert find_by_email(conn, "grace@example.com")["name"] == "Grace"


def test_import_counts_existing_emails_as_duplicates(conn) -> None:
    import_customers(conn, "email,name\nada@example.com,Ada\n")

    result = import_customers(conn, "email,name\nADA@example.com,Ada L\nlin@example.com,Lin\n")

    assert result == {"imported": 1, "duplicates": 1}
    assert find_by_email(conn, "ada@example.com")["name"] == "Ada"


def test_import_ignores_blank_rows(conn) -> None:
    result = import_customers(conn, "email,name\n,\nada@example.com,Ada\n")

    assert result["imported"] == 1


def test_import_route(client) -> None:
    response = client.post(
        "/customers/import", json={"csv": "email,name\nada@example.com,Ada\n"}
    )

    assert response.status_code == 200
    assert response.json() == {"imported": 1, "duplicates": 0}
