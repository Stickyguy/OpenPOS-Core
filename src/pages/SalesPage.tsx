import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatCurrency, formatStock } from "../types/inventory";
import { PAYMENT_METHOD_LABELS, PaymentMethod, Sale, formatSaleTime } from "../types/sales";

const METHOD_BADGE: Record<PaymentMethod, string> = {
  CASH: "bg-emerald-100 text-emerald-800",
  CARD: "bg-blue-100 text-blue-800",
  TRANSFER: "bg-violet-100 text-violet-800",
  OTHER: "bg-slate-200 text-slate-700",
};

export function SalesPage() {
  const [sales, setSales] = useState<Sale[]>([]);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSales = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await invoke<Sale[]>("get_recent_sales", { limit: 100 });
      setSales(list);
      if (list.length > 0 && expandedId === null) {
        setExpandedId(list[0].id);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [expandedId]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

  const summary = useMemo(() => {
    let total = 0;
    let cash = 0;
    let card = 0;
    let transfer = 0;
    for (const s of sales) {
      total += s.total;
      if (s.payment_method === "CASH") cash += s.total;
      else if (s.payment_method === "CARD") card += s.total;
      else if (s.payment_method === "TRANSFER") transfer += s.total;
    }
    return { total, cash, card, transfer };
  }, [sales]);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-base font-bold text-slate-900">Ventas del día</h1>
          <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            {sales.length} {sales.length === 1 ? "venta" : "ventas"}
          </span>
        </div>

        <button
          type="button"
          onClick={loadSales}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Actualizar
        </button>
      </div>

      <div className="grid grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <div className="text-xs text-slate-500">Total del día</div>
          <div className="mt-0.5 font-mono text-xl font-bold text-slate-900">
            {formatCurrency(summary.total)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <div className="text-xs text-slate-500">Efectivo</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-emerald-700">
            {formatCurrency(summary.cash)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <div className="text-xs text-slate-500">Tarjeta</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-blue-700">
            {formatCurrency(summary.card)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <div className="text-xs text-slate-500">Transferencia</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-violet-700">
            {formatCurrency(summary.transfer)}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-xs">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-4 py-2.5">Folio</th>
              <th className="px-4 py-2.5">Hora</th>
              <th className="px-4 py-2.5">Pago</th>
              <th className="px-4 py-2.5 text-right">Artículos</th>
              <th className="px-4 py-2.5 text-right">Total</th>
              <th className="px-4 py-2.5 text-right">Pagó / Cambio</th>
              <th className="px-4 py-2.5 text-right">Detalle</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                  Cargando ventas...
                </td>
              </tr>
            ) : sales.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                  Aún no hay ventas registradas hoy.
                </td>
              </tr>
            ) : (
              sales.map((sale) => {
                const isOpen = expandedId === sale.id;
                const itemCount = sale.items.reduce((sum, i) => sum + i.quantity, 0);
                return (
                  <Fragment key={sale.id}>
                    <tr
                      onClick={() => setExpandedId(isOpen ? null : sale.id)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                        {sale.folio}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600">
                        {formatSaleTime(sale.created_at)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                            METHOD_BADGE[sale.payment_method] ?? METHOD_BADGE.OTHER
                          }`}
                        >
                          {PAYMENT_METHOD_LABELS[sale.payment_method] ?? sale.payment_method}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                        {formatStock(itemCount)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                        {formatCurrency(sale.total)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-600">
                        {formatCurrency(sale.amount_paid)}
                        {sale.payment_method === "CASH" && (
                          <span className="ml-1.5 text-emerald-700">
                            (cambio {formatCurrency(sale.change_given)})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right text-xs font-medium text-blue-700">
                        {isOpen ? "Ocultar" : "Ver"}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={7} className="px-6 py-3">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500">
                                <th className="py-1 text-left font-medium">Producto</th>
                                <th className="py-1 text-right font-medium">Cant.</th>
                                <th className="py-1 text-right font-medium">P. Unit.</th>
                                <th className="py-1 text-right font-medium">Subtotal</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/60">
                              {sale.items.map((item) => (
                                <tr key={item.id}>
                                  <td className="py-1.5 text-slate-800">
                                    {item.product_name_snapshot}
                                  </td>
                                  <td className="py-1.5 text-right font-mono text-slate-700">
                                    {formatStock(item.quantity)}
                                  </td>
                                  <td className="py-1.5 text-right font-mono text-slate-600">
                                    {formatCurrency(item.unit_price)}
                                  </td>
                                  <td className="py-1.5 text-right font-mono font-semibold text-slate-900">
                                    {formatCurrency(item.subtotal)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
