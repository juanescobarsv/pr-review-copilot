import { randomUUID } from "node:crypto";
import { HttpError } from "../http.js";
import { noopLogger } from "../logger.js";
import type { Logger } from "../logger.js";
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
    private readonly logger: Logger = noopLogger,
  ) {}

  async create(input: NewOrder): Promise<Order> {
    const items: OrderItem[] = [];
    for (const line of input.items) {
      const product = await this.products.findById(line.productId);
      if (!product) throw new HttpError(404, `unknown product ${line.productId}`);
      if (product.stock < line.quantity) {
        this.logger.warn("order rejected: out of stock", { productId: product.id });
        throw new HttpError(409, `${product.name} is out of stock`);
      }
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
    this.logger.info("order created", {
      orderId: order.id,
      lines: items.length,
      totalCents: order.totalCents,
    });
    return order;
  }

  list(customerId: string): Promise<Order[]> {
    return this.orders.listByCustomer(customerId);
  }
}
