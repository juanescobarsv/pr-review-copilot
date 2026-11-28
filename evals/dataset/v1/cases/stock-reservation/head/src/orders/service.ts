import { randomUUID } from "node:crypto";
import { HttpError } from "../http.js";
import { totalCents } from "../pricing.js";
import type { ProductRepository } from "../products/repository.js";
import type { Order, OrderItem, Product } from "../types.js";
import type { OrderRepository } from "./repository.js";

export interface NewOrder {
  customerId: string;
  items: Array<{ productId: string; quantity: number }>;
}

interface Reservation {
  product: Product;
  quantity: number;
}

export class OrderService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly products: ProductRepository,
  ) {}

  async create(input: NewOrder): Promise<Order> {
    const items: OrderItem[] = [];
    const reservations: Reservation[] = [];
    for (const line of input.items) {
      const product = await this.products.findById(line.productId);
      if (!product) throw new HttpError(404, `unknown product ${line.productId}`);
      if (product.stock < line.quantity) throw new HttpError(409, `${product.name} is out of stock`);
      items.push({ productId: product.id, quantity: line.quantity, unitPriceCents: product.priceCents });
      reservations.push({ product, quantity: line.quantity });
    }
    const order: Order = {
      id: randomUUID(),
      customerId: input.customerId,
      items,
      totalCents: totalCents(items),
      createdAt: new Date().toISOString(),
    };
    await this.orders.insert(order);

    // Take the ordered units out of stock so the next customer sees the real availability.
    for (const { product, quantity } of reservations) {
      await this.products.setStock(product.id, product.stock - quantity);
    }
    return order;
  }

  list(customerId: string): Promise<Order[]> {
    return this.orders.listByCustomer(customerId);
  }
}
