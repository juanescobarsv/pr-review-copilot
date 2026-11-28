import { describe, expect, it } from "vitest";
import { renderReceiptHtml } from "../src/notifications/receipt-template.js";

const order = {
  id: "o1",
  customerId: "c1",
  items: [{ productId: "p1", quantity: 2, unitPriceCents: 1200 }],
  totalCents: 2964,
  createdAt: "2026-06-01T10:00:00.000Z",
};

describe("renderReceiptHtml", () => {
  it("greets the customer and lists the items", () => {
    const html = renderReceiptHtml(order, "Ada");
    expect(html).toContain("Thanks for your order, Ada!");
    expect(html).toContain("<td>p1</td><td>2</td><td>$12.00</td>");
  });

  it("shows the total in dollars", () => {
    expect(renderReceiptHtml(order, "Ada")).toContain("Total: $29.64");
  });
});
