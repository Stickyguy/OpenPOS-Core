import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { MovementType, Product, formatStock } from "../types/inventory";

interface StockAdjustModalProps {
  product: Product;
  onClose: () => void;
  onAdjusted: () => void;
}

const MOVEMENT_OPTIONS: { type: MovementType; label: string; hint: string }[] = [
  { type: "IN", label: "Entrada (+)", hint: "Compra o reposición" },
  { type: "OUT", label: "Salida (-)", hint: "Merma o retiro" },
  { type: "ADJUSTMENT", label: "Ajuste (+/-)", hint: "Conteo físico" },
  { type: "RETURN", label: "Devolución (+)", hint: "Reingreso" },
];

export function StockAdjustModal({ product, onClose, onAdjusted }: StockAdjustModalProps) {
  const qtyRef = useRef<HTMLInputElement>(null);
  const [movementType, setMovementType] = useState<MovementType>("IN");
  const [quantityInput, setQuantityInput] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    qtyRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  function computeDelta(): number | null {
    const raw = Number(quantityInput);
    if (!Number.isFinite(raw) || raw === 0) return null;
    if (movementType === "IN" || movementType === "RETURN") return Math.abs(raw);
    if (movementType === "OUT") return -Math.abs(raw);
    return raw;
  }

  const delta = computeDelta();
  const previewStock = delta !== null ? Math.round((product.stock + delta) * 10000) / 10000 : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (delta === null) {
      setError("Ingresa una cantidad válida distinta de 0.");
      return;
    }
    if (!reason.trim()) {
      setError("Ingresa el motivo del ajuste.");
      return;
    }

    setSaving(true);
    try {
      await invoke("adjust_stock", {
        productId: product.id,
        quantityDelta: delta,
        movementType,
        reason: reason.trim(),
      });
      onAdjusted();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-md rounded-lg bg-white shadow-xl border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Ajustar stock</h2>
            <p className="text-xs text-slate-500">
              {product.name} {product.sku ? `· ${product.sku}` : ""}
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

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between rounded-md bg-slate-50 px-3.5 py-2.5 border border-slate-200">
            <span className="text-xs font-medium text-slate-600">Stock actual</span>
            <span className="font-mono text-lg font-semibold text-slate-900">
              {formatStock(product.stock)}
            </span>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">Tipo de movimiento</label>
            <div className="grid grid-cols-2 gap-2">
              {MOVEMENT_OPTIONS.map((opt) => (
                <button
                  key={opt.type}
                  type="button"
                  onClick={() => setMovementType(opt.type)}
                  className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                    movementType === opt.type
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <div className="font-semibold">{opt.label}</div>
                  <div className={movementType === opt.type ? "text-slate-300" : "text-slate-500"}>
                    {opt.hint}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {movementType === "ADJUSTMENT"
                ? "Diferencia (+ para sumar, - para restar)"
                : "Cantidad"}
            </label>
            <input
              ref={qtyRef}
              type="number"
              step="any"
              min={movementType === "ADJUSTMENT" ? undefined : "0.0001"}
              required
              value={quantityInput}
              onChange={(e) => setQuantityInput(e.target.value)}
              placeholder={movementType === "ADJUSTMENT" ? "Ej. 5 o -3" : "Ej. 10"}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm focus:border-slate-900 focus:outline-none"
            />
            {previewStock !== null && (
              <p
                className={`mt-1 text-xs font-medium ${
                  previewStock < 0 ? "text-red-600" : "text-slate-600"
                }`}
              >
                Stock resultante: <span className="font-mono">{formatStock(previewStock)}</span>
                {previewStock < 0 && " (no permitido)"}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Motivo *</label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ej. Compra a proveedor, conteo físico, pieza dañada..."
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || (previewStock !== null && previewStock < 0)}
              className="rounded-md bg-slate-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? "Aplicando..." : "Confirmar ajuste"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
