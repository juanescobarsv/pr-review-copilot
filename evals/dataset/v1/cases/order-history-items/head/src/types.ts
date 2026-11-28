export interface Product {
  id: string;
  name: string;
  priceCents: number;
  stock: number;
}

export interface OrderItem {
  productId: string;
  quantity: number;
  unitPriceCents: number;
}

export interface Order {
  id: string;
  customerId: string;
  items: OrderItem[];
  totalCents: number;
  createdAt: string;
}

/** An order line as the order-history screen shows it. */
export interface OrderLineView extends OrderItem {
  name: string;
}

export interface OrderView extends Omit<Order, "items"> {
  items: OrderLineView[];
}
