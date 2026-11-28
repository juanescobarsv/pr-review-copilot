import { randomUUID } from "node:crypto";
import { HttpError } from "../http.js";
import { totalCents } from "../pricing.js";
import type { ProductRepository } from "../products/repository.js";
import type { CarrierClient } from "../shipping/carrier-client.js";
import type { Order, OrderItem } from "../types.js";
import type { OrderRepository } from "./repository.js";

/** Until the catalog stores weights, every unit ships as a standard 500 g parcel. */
const UNIT_WEIGHT_GRAMS = 500;

export interface NewOrder {
  customerId: string;
  destinationZip: string;
  items: Array<{ productId: string; quantity: number }>;
}

export class OrderService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly products: ProductRepository,
    private readonly carrier: CarrierClient,
  ) {}

  async create(input: NewOrder): Promise<Order> {
    const items: OrderItem[] = [];
    for (const line of input.items) {
      const product = await this.products.findById(line.productId);
      if (!product) throw new HttpError(404, `unknown product ${line.productId}`);
      if (product.stock < line.quantity) throw new HttpError(409, `${product.name} is out of stock`);
      items.push({ productId: product.id, quantity: line.quantity, unitPriceCents: product.priceCents });
    }
    const weightGrams = items.reduce((g, item) => g + item.quantity * UNIT_WEIGHT_GRAMS, 0);
    const shipping = await this.carrier.quoteCents({ destinationZip: input.destinationZip, weightGrams });
    const order: Order = {
      id: randomUUID(),
      customerId: input.customerId,
      items,
      totalCents: totalCents(items, shipping),
      createdAt: new Date().toISOString(),
    };
    await this.orders.insert(order);
    return order;
  }

  list(customerId: string): Promise<Order[]> {
    return this.orders.listByCustomer(customerId);
  }
}
