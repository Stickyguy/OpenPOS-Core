export interface CashSession {
  id: number;
  opened_at: string;
  closed_at: string | null;
  opening_amount: number;
  expected_cash: number | null;
  counted_cash: number | null;
  difference: number | null;
  status: "OPEN" | "CLOSED";
  notes: string | null;
}

export interface CashSessionSummary {
  session: CashSession;
  cash_sales: number;
  card_sales: number;
  transfer_sales: number;
  other_sales: number;
  total_sales: number;
  completed_count: number;
  cancelled_count: number;
  cancelled_total: number;
  expected_cash: number;
}

export function formatLocalDateTime(utcSqliteDate: string): string {
  const iso = utcSqliteDate.includes("T")
    ? utcSqliteDate
    : `${utcSqliteDate.replace(" ", "T")}Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return utcSqliteDate;
  return parsed.toLocaleString("es-MX", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
