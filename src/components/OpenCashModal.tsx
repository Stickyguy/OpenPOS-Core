import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseCurrencyToCents } from "../types/inventory";
import { CashSession } from "../types/cash";

interface OpenCashModalProps {
  onOpened: (session: CashSession) => void;
  onDismiss?: () => void;
}

export function OpenCashModal({ onOpened, onDismiss }: OpenCashModalProps) {
  const amountRef = useRef<HTMLInputElement>(null);
  const [openingInput, setOpeningInput] = useState("0.00");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    amountRef.current?.focus();
    amountRef.current?.select();
    if (!onDismiss) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cents = parseCurrencyToCents(openingInput);
    if (cents === null) {
      setError("Ingresa un fondo inicial válido (mayor o igual a 0).");
      return;
    }

    setSaving(true);
    try {
      const session = await invoke<CashSession>("open_cash_session", {
        openingAmount: cents,
        notes: notes.trim() === "" ? null : notes.trim(),
      });
      onOpened(session);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      onMouseDown={(e) => onDismiss && e.target === e.currentTarget && onDismiss()}
    >
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Abrir caja</h2>
            <p className="text-xs text-slate-500">
              Ingresa el fondo inicial para comenzar a cobrar en este turno.
            </p>
          </div>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
            >
              Esc
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Fondo inicial en efectivo ($)
            </label>
            <input
              ref={amountRef}
              type="number"
              step="0.01"
              min="0"
              required
              value={openingInput}
              onChange={(e) => setOpeningInput(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-right font-mono text-lg font-semibold focus:border-slate-900 focus:outline-none"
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
              placeholder="Ej. Turno matutino, morralla..."
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Ahora no
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? "Abriendo..." : "Abrir caja"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
