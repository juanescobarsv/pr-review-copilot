import { randomUUID } from "node:crypto";
import { HttpError } from "../http.js";
import { totalCents } from "../pricing.js";
import type { ProductRepository } from "../products/repository.js";
import type { Order, OrderItem } from "../types.js";
import type { OrderRepository } from "./repository.js";

export interface NewOrder {
  customerId: string;
  items: Array<{ productId: string; quantity: number }>;
}

export class OrderService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly products: ProductRepository,
  ) {}

  async create(input: NewOrder): Promise<Order> {
    const items: OrderItem[] = [];
    for (const line of input.items) {
      const product = await this.products.findById(line.productId);
      if (!product) throw new HttpError(404, `unknown product ${line.productId}`);
      if (product.stock < line.quantity) throw new HttpError(409, `${product.name} is out of stock`);
      items.push({ productId: product.id, quantity: line.quantity, unitPriceCents: product.priceCents });
    }
    const order: Order = {
      id: randomUUID(),
      customerId: input.customerId,
      items,
      totalCents: totalCents(items),
      status: "placed",
      createdAt: new Date().toISOString(),
    };
    await this.orders.insert(order);
    return order;
  }

  async cancel(orderId: string): Promise<Order> {
    const order = await this.orders.findById(orderId);
    if (!order) throw new HttpError(404, "order not found");
    if (order.status === "shipped") throw new HttpError(409, "order already shipped");
    if (order.status === "cancelled") return order;
    this.orders.markCancelled(order.id);
    return { ...order, status: "cancelled" };
  }

  list(customerId: string): Promise<Order[]> {
    return this.orders.listByCustomer(customerId);
  }
}
