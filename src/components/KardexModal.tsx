import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { InventoryMovement, MovementType, Product, formatStock } from "../types/inventory";

interface KardexModalProps {
  product: Product;
  onClose: () => void;
}

const TYPE_STYLES: Record<MovementType, { label: string; cls: string }> = {
  IN: { label: "ENTRADA", cls: "bg-emerald-100 text-emerald-800" },
  OUT: { label: "SALIDA", cls: "bg-red-100 text-red-800" },
  ADJUSTMENT: { label: "AJUSTE", cls: "bg-amber-100 text-amber-800" },
  SALE: { label: "VENTA", cls: "bg-rose-100 text-rose-800" },
  RETURN: { label: "DEVOLUCIÓN", cls: "bg-blue-100 text-blue-800" },
};

export function KardexModal({ product, onClose }: KardexModalProps) {
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    invoke<InventoryMovement[]>("get_product_kardex", { productId: product.id })
      .then(setMovements)
      .catch((err) => setError(String(err)))
      .finally(() => setLoading(false));

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [product.id, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex max-h-[82vh] w-full max-w-3xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Kardex — {product.name}</h2>
            <p className="text-xs text-slate-500">
              {product.barcode ? `Código: ${product.barcode} · ` : ""}
              Stock actual: <span className="font-mono font-semibold">{formatStock(product.stock)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
          >
            Esc
          </button>
        </div>

        <div className="flex-1 overflow-auto p-5">
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          {loading ? (
            <p className="py-8 text-center text-sm text-slate-500">Cargando movimientos...</p>
          ) : movements.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Este producto aún no tiene movimientos en el Kardex.
            </p>
          ) : (
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-3">Fecha (UTC)</th>
                  <th className="py-2 pr-3">Tipo</th>
                  <th className="py-2 pr-3 text-right">Cambio</th>
                  <th className="py-2 pr-3 text-right">Anterior</th>
                  <th className="py-2 pr-3 text-right">Nuevo</th>
                  <th className="py-2">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => {
                  const badge = TYPE_STYLES[m.movement_type] ?? {
                    label: m.movement_type,
                    cls: "bg-slate-100 text-slate-700",
                  };
                  const sign = m.quantity > 0 ? "+" : "";
                  return (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap py-2 pr-3 font-mono text-xs text-slate-600">
                        {m.created_at}
                      </td>
                      <td className="py-2 pr-3">
                        <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td
                        className={`py-2 pr-3 text-right font-mono font-semibold ${
                          m.quantity >= 0 ? "text-emerald-700" : "text-red-700"
                        }`}
                      >
                        {sign}
                        {formatStock(m.quantity)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-500">
                        {formatStock(m.previous_stock)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono font-medium text-slate-900">
                        {formatStock(m.new_stock)}
                      </td>
                      <td className="py-2 text-slate-700">{m.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
