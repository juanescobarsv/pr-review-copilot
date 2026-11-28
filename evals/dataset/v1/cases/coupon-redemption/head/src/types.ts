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

export interface Coupon {
  code: string;
  percentOff: number;
  maxRedemptions: number;
  redemptions: number;
  expiresAt: string;
}
