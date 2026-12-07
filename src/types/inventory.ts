export type MovementType = "IN" | "OUT" | "ADJUSTMENT" | "SALE" | "RETURN";

export interface Category {
  id: number;
  name: string;
  created_at: string;
}

export interface Product {
  id: number;
  barcode: string | null;
  sku: string;
  name: string;
  category_id: number | null;
  category_name: string | null;
  cost_price: number;
  sale_price: number;
  stock: number;
  min_stock: number;
  is_service: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductPayload {
  barcode: string | null;
  sku: string;
  name: string;
  category_id: number | null;
  cost_price: number;
  sale_price: number;
  stock: number | null;
  min_stock: number;
  is_service: boolean;
}

export interface InventoryMovement {
  id: number;
  product_id: number;
  movement_type: MovementType;
  quantity: number;
  previous_stock: number;
  new_stock: number;
  reason: string;
  created_at: string;
}

export function formatCurrency(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function parseCurrencyToCents(value: string): number | null {
  const num = Number(value.trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function formatStock(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}
