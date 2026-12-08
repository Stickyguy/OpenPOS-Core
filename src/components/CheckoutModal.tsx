import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { centsToInput, formatCurrency, parseCurrencyToCents } from "../types/inventory";
import { CartItem, CreateSalePayload, PaymentMethod, Sale } from "../types/sales";

export type ReceiptMode = "physical" | "pdf" | "both" | "none";

export interface CheckoutResult {
  sale: Sale;
  receiptMode: ReceiptMode;
  whatsappPhone: string;
}

interface CheckoutModalProps {
  items: CartItem[];
  totalCents: number;
  defaultReceiptMode: ReceiptMode;
  onClose: () => void;
  onCompleted: (result: CheckoutResult) => void;
}

const METHODS: { id: PaymentMethod; label: string }[] = [
  { id: "CASH", label: "Efectivo" },
  { id: "CARD", label: "Tarjeta" },
  { id: "TRANSFER", label: "Transferencia" },
];

const RECEIPT_MODES: { id: ReceiptMode; label: string }[] = [
  { id: "physical", label: "Físico" },
  { id: "pdf", label: "PDF / WhatsApp" },
  { id: "both", label: "Ambos" },
  { id: "none", label: "Ninguno" },
];

const QUICK_BILLS = [20, 50, 100, 200, 500];

export function CheckoutModal({
  items,
  totalCents,
  defaultReceiptMode,
  onClose,
  onCompleted,
}: CheckoutModalProps) {
  const paidRef = useRef<HTMLInputElement>(null);
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [amountPaidInput, setAmountPaidInput] = useState(centsToInput(totalCents));
  const [receiptMode, setReceiptMode] = useState<ReceiptMode>(defaultReceiptMode);
  const [whatsappPhone, setWhatsappPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (method === "CASH") {
      paidRef.current?.focus();
      paidRef.current?.select();
    }
  }, [method]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const paidCents = method === "CASH" ? parseCurrencyToCents(amountPaidInput) : totalCents;
  const diffCents = paidCents !== null ? paidCents - totalCents : null;
  const canConfirm =
    !submitting && (method !== "CASH" || (paidCents !== null && paidCents >= totalCents));
  const wantsPdf = receiptMode === "pdf" || receiptMode === "both";

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!canConfirm || paidCents === null) return;
    setError(null);
    setSubmitting(true);

    const payload: CreateSalePayload = {
      items: items.map((item) => ({
        product_id: item.product.id,
        quantity: item.quantity,
      })),
      payment_method: method,
      amount_paid: method === "CASH" ? paidCents : totalCents,
    };

    try {
      const sale = await invoke<Sale>("create_sale", { payload });
      onCompleted({
        sale,
        receiptMode,
        whatsappPhone: whatsappPhone.trim(),
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-base font-semibold text-slate-900">Cobrar venta</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
          >
            Esc
          </button>
        </div>

        <form onSubmit={handleConfirm} className="space-y-3.5 p-5">
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between rounded-lg bg-slate-900 px-4 py-3 text-white">
            <span className="text-xs uppercase tracking-wide text-slate-300">Total a cobrar</span>
            <span className="font-mono text-2xl font-bold tabular-nums">
              {formatCurrency(totalCents)}
            </span>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">Medio de pago</label>
            <div className="grid grid-cols-3 gap-2">
              {METHODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMethod(m.id)}
                  className={`rounded-md border py-2 text-sm font-medium transition ${
                    method === m.id
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {method === "CASH" ? (
            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Paga con ($)</label>
                <input
                  ref={paidRef}
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={amountPaidInput}
                  onChange={(e) => setAmountPaidInput(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-right font-mono text-lg font-semibold focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setAmountPaidInput(centsToInput(totalCents))}
                  className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Exacto
                </button>
                {QUICK_BILLS.map((bill) => (
                  <button
                    key={bill}
                    type="button"
                    onClick={() => setAmountPaidInput(bill.toFixed(2))}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs font-medium text-slate-800 hover:bg-slate-100"
                  >
                    ${bill}
                  </button>
                ))}
              </div>

              <div
                className={`flex items-center justify-between rounded-md border px-3.5 py-2 ${
                  diffCents !== null && diffCents >= 0
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-red-200 bg-red-50 text-red-800"
                }`}
              >
                <span className="text-xs font-medium">
                  {diffCents !== null && diffCents < 0 ? "Falta" : "Cambio"}
                </span>
                <span className="font-mono text-xl font-bold tabular-nums">
                  {diffCents === null ? "—" : formatCurrency(Math.abs(diffCents))}
                </span>
              </div>
            </div>
          ) : (
            <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Registro informativo de pago por{" "}
              <span className="font-semibold">
                {method === "CARD" ? "Tarjeta" : "Transferencia"}
              </span>{" "}
              por el importe exacto de {formatCurrency(totalCents)}.
            </p>
          )}

          {/* Receipt delivery selector */}
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <label className="block text-xs font-medium text-slate-700">Comprobante</label>
            <div className="grid grid-cols-4 gap-1.5">
              {RECEIPT_MODES.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReceiptMode(opt.id)}
                  className={`rounded-md border px-1.5 py-1.5 text-[11px] font-semibold transition ${
                    receiptMode === opt.id
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {wantsPdf && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  WhatsApp del cliente <span className="text-slate-400">(10 dígitos, opcional)</span>
                </label>
                <input
                  type="tel"
                  value={whatsappPhone}
                  onChange={(e) => setWhatsappPhone(e.target.value)}
                  placeholder="Ej. 5512345678"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!canConfirm}
              className="rounded-md bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting ? "Registrando..." : "Confirmar cobro"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
