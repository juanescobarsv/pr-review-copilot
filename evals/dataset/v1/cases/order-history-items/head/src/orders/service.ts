import { randomUUID } from "node:crypto";
import { HttpError } from "../http.js";
import { totalCents } from "../pricing.js";
import type { ProductRepository } from "../products/repository.js";
import type { Order, OrderItem, OrderLineView, OrderView } from "../types.js";
import type { OrderRepository } from "./repository.js";

export interface NewOrder {
  customerId: string;
  items: Array<{ productId: string; quantity: number }>;
}

/** Shown when a product was deleted from the catalog after it was ordered. */
const UNAVAILABLE = "Unavailable product";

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
      createdAt: new Date().toISOString(),
    };
    await this.orders.insert(order);
    return order;
  }

  /** The customer's recent orders with product names for the order-history screen. */
  async list(customerId: string): Promise<OrderView[]> {
    const orders = await this.orders.listByCustomer(customerId);
    const views: OrderView[] = [];
    for (const order of orders) {
      const items: OrderLineView[] = [];
      for (const item of order.items) {
        const product = await this.products.findById(item.productId);
        items.push({ ...item, name: product?.name ?? UNAVAILABLE });
      }
      views.push({ ...order, items });
    }
    return views;
  }
}
