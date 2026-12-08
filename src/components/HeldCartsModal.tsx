import { useEffect, useState } from "react";
import { formatCurrency, formatStock } from "../types/inventory";
import { formatLocalDateTime } from "../types/cash";
import { HeldCart, HeldCartType } from "../types/heldCarts";

interface HeldCartsModalProps {
  carts: HeldCart[];
  onClose: () => void;
  onResume: (cart: HeldCart) => void;
  onShareQuotePdf: (quote: HeldCart) => void;
  onDelete: (id: number) => void;
}

export function HeldCartsModal({
  carts,
  onClose,
  onResume,
  onShareQuotePdf,
  onDelete,
}: HeldCartsModalProps) {
  const holds = carts.filter((c) => c.cart_type === "HOLD");
  const quotes = carts.filter((c) => c.cart_type === "QUOTE");

  const [tab, setTab] = useState<HeldCartType>(
    holds.length > 0 ? "HOLD" : quotes.length > 0 ? "QUOTE" : "HOLD",
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const visible = tab === "HOLD" ? holds : quotes;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold text-slate-900">En espera y Cotizaciones</h2>
            <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTab("HOLD")}
                className={`rounded px-3 py-1 transition ${
                  tab === "HOLD" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"
                }`}
              >
                Pausadas ({holds.length})
              </button>
              <button
                type="button"
                onClick={() => setTab("QUOTE")}
                className={`rounded px-3 py-1 transition ${
                  tab === "QUOTE" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"
                }`}
              >
                Cotizaciones ({quotes.length})
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
          >
            Esc
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              {tab === "HOLD"
                ? "No hay ventas pausadas. Usa el botón 'Pausar (F8)' desde el carrito."
                : "No hay cotizaciones guardadas. Usa el botón 'Cotizar' desde el carrito."}
            </p>
          ) : (
            visible.map((cart) => (
              <div
                key={cart.id}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {cart.folio}
                      </span>
                      {cart.customer_name && (
                        <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-900">
                          {cart.customer_name}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      Creado: {formatLocalDateTime(cart.created_at)}
                      {cart.expires_at ? ` · Vigencia: ${formatLocalDateTime(cart.expires_at)}` : ""}
                    </div>
                    {cart.notes && (
                      <div className="mt-0.5 text-xs text-slate-600">Nota: {cart.notes}</div>
                    )}
                  </div>

                  <div className="text-right">
                    <div className="font-mono text-base font-bold text-slate-900">
                      {formatCurrency(cart.total)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {cart.items.length} {cart.items.length === 1 ? "producto" : "productos"}
                    </div>
                  </div>
                </div>

                <div className="rounded border border-slate-200 bg-white px-3 py-2 text-xs divide-y divide-slate-100">
                  {cart.items.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-2 py-1">
                      <div className="min-w-0 truncate text-slate-800">
                        <span className="font-mono font-semibold text-slate-600">
                          {formatStock(item.quantity)}×
                        </span>{" "}
                        {item.product_name_snapshot}
                        {item.is_wholesale && (
                          <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-800">
                            Mayoreo
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-slate-700">
                        {formatCurrency(item.subtotal)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onResume(cart)}
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Retomar en carrito
                  </button>
                  {cart.cart_type === "QUOTE" && (
                    <button
                      type="button"
                      onClick={() => onShareQuotePdf(cart)}
                      className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      PDF / WhatsApp
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDelete(cart.id)}
                    className="rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
