export type HeldCartType = "HOLD" | "QUOTE";

export interface HeldCartItem {
  id: number;
  held_cart_id: number;
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  unit_price: number;
  is_wholesale: boolean;
  subtotal: number;
}

export interface HeldCart {
  id: number;
  folio: string;
  cart_type: HeldCartType;
  customer_name: string | null;
  notes: string | null;
  total: number;
  created_at: string;
  expires_at: string | null;
  items: HeldCartItem[];
}
