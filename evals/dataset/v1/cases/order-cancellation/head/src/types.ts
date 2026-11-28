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

export type OrderStatus = "placed" | "shipped" | "cancelled";

export interface Order {
  id: string;
  customerId: string;
  items: OrderItem[];
  totalCents: number;
  status: OrderStatus;
  createdAt: string;
}
