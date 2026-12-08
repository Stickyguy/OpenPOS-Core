import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatCurrency } from "../types/inventory";
import { CartItem } from "../types/sales";
import { HeldCart } from "../types/heldCarts";

interface SaveQuoteModalProps {
  items: CartItem[];
  totalCents: number;
  onClose: () => void;
  onSaved: (quote: HeldCart, sharePdf: boolean) => void;
}

export function SaveQuoteModal({ items, totalCents, onClose, onSaved }: SaveQuoteModalProps) {
  const customerRef = useRef<HTMLInputElement>(null);
  const [customerName, setCustomerName] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    customerRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function save(sharePdf: boolean) {
    setError(null);
    setSaving(true);
    try {
      const saved = await invoke<HeldCart>("save_held_cart", {
        cartType: "QUOTE",
        customerName: customerName.trim() === "" ? null : customerName.trim(),
        notes: notes.trim() === "" ? null : notes.trim(),
        items: items.map((i) => ({
          product_id: i.product.id,
          quantity: i.quantity,
        })),
      });
      onSaved(saved, sharePdf);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Guardar cotización</h2>
            <p className="text-xs text-slate-500">
              No descuenta inventario · Vigencia automática de 7 días
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
          >
            Esc
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(true);
          }}
          className="space-y-4 p-5"
        >
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <span className="text-xs font-medium text-slate-600">Total cotizado</span>
            <span className="font-mono text-lg font-bold text-slate-900">
              {formatCurrency(totalCents)}
            </span>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Nombre del cliente / escuela <span className="text-slate-400">(opcional)</span>
            </label>
            <input
              ref={customerRef}
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Ej. Escuela Primaria Juárez / Sra. López"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Notas <span className="text-slate-400">(opcional)</span>
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej. Entrega el viernes, paquete escolar..."
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void save(false)}
              className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Solo guardar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? "Guardando..." : "Guardar y PDF / WhatsApp"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
