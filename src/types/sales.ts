import { Product } from "./inventory";

export type PaymentMethod = "CASH" | "CARD" | "TRANSFER" | "OTHER";

export interface SaleItemInput {
  product_id: number;
  quantity: number;
}

export interface CreateSalePayload {
  items: SaleItemInput[];
  payment_method: PaymentMethod;
  amount_paid: number;
}

export interface SaleItem {
  id: number;
  sale_id: number;
  product_id: number;
  product_name_snapshot: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

export interface Sale {
  id: number;
  folio: string;
  total: number;
  payment_method: PaymentMethod;
  amount_paid: number;
  change_given: number;
  status: "COMPLETED" | "CANCELLED" | string;
  cash_session_id: number | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
  items: SaleItem[];
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Efectivo",
  CARD: "Tarjeta",
  TRANSFER: "Transferencia",
  OTHER: "Otro",
};

export function formatSaleTime(utcSqliteDate: string): string {
  // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS' in UTC.
  const iso = utcSqliteDate.includes("T")
    ? utcSqliteDate
    : `${utcSqliteDate.replace(" ", "T")}Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return utcSqliteDate;
  return parsed.toLocaleTimeString("es-MX", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
