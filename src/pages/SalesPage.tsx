import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatCurrency, formatStock } from "../types/inventory";
import { PAYMENT_METHOD_LABELS, PaymentMethod, Sale, formatSaleTime } from "../types/sales";
import { normalizeSettings } from "../types/settings";
import { TicketPreviewModal } from "../components/TicketPreviewModal";
import { PdfShareModal } from "../components/PdfShareModal";
import { generateSaleTicketPdf } from "../utils/ticketPdf";

const METHOD_BADGE: Record<PaymentMethod, string> = {
  CASH: "bg-emerald-100 text-emerald-800",
  CARD: "bg-blue-100 text-blue-800",
  TRANSFER: "bg-violet-100 text-violet-800",
  OTHER: "bg-slate-200 text-slate-700",
};

interface SalesPageProps {
  onInventoryChanged?: () => void;
}

export function SalesPage({ onInventoryChanged }: SalesPageProps) {
  const reasonRef = useRef<HTMLInputElement>(null);

  const [sales, setSales] = useState<Sale[]>([]);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [previewSale, setPreviewSale] = useState<{ id: number; folio: string } | null>(null);
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [pdfBusyId, setPdfBusyId] = useState<number | null>(null);
  const [pdfShare, setPdfShare] = useState<{
    folio: string;
    storeName: string;
    filePath: string;
    copiedToClipboard: boolean;
    clipboardError?: string | null;
  } | null>(null);

  const [cancellingSale, setCancellingSale] = useState<Sale | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSaving, setCancelSaving] = useState(false);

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

  useEffect(() => {
    if (!cancellingSale) return;
    reasonRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCancellingSale(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cancellingSale]);

  async function handleConfirmCancel(e: React.FormEvent) {
    e.preventDefault();
    if (!cancellingSale) return;
    if (!cancelReason.trim()) {
      setCancelError("Ingresa el motivo de la cancelación.");
      return;
    }

    setCancelError(null);
    setCancelSaving(true);
    try {
      const updated = await invoke<Sale>("cancel_sale", {
        saleId: cancellingSale.id,
        reason: cancelReason.trim(),
      });
      setCancellingSale(null);
      setCancelReason("");
      setNotice({
        kind: "ok",
        text: `Venta ${updated.folio} cancelada. El stock físico fue restaurado en el Kardex.`,
      });
      await loadSales();
      onInventoryChanged?.();
    } catch (err) {
      setCancelError(String(err));
    } finally {
      setCancelSaving(false);
    }
  }

  async function handleReprint(sale: Sale) {
    setPrintingId(sale.id);
    setNotice(null);
    try {
      await invoke("print_sale_ticket", { saleId: sale.id });
      setNotice({ kind: "ok", text: `Ticket ${sale.folio} enviado a la impresora.` });
    } catch (err) {
      setNotice({
        kind: "warn",
        text: `No se pudo imprimir ${sale.folio}: ${err}`,
      });
    } finally {
      setPrintingId(null);
    }
  }

  async function handlePdfWhatsApp(sale: Sale) {
    setPdfBusyId(sale.id);
    setNotice(null);
    try {
      const raw = await invoke<Record<string, string>>("get_settings");
      const cfg = normalizeSettings(raw);
      const pdfBytes = generateSaleTicketPdf(cfg, sale, sale.items);
      const filePath = await invoke<string>("save_ticket_pdf", {
        folio: sale.folio,
        pdfBytes: Array.from(pdfBytes),
      });

      let copiedToClipboard = false;
      let clipboardError: string | null = null;
      try {
        await invoke("copy_file_to_clipboard", { filePath });
        copiedToClipboard = true;
      } catch (err) {
        clipboardError = String(err);
      }

      setPdfShare({
        folio: sale.folio,
        storeName: cfg.store_name,
        filePath,
        copiedToClipboard,
        clipboardError,
      });
    } catch (err) {
      setNotice({
        kind: "warn",
        text: `No se pudo generar el PDF de ${sale.folio}: ${err}`,
      });
    } finally {
      setPdfBusyId(null);
    }
  }

  const summary = useMemo(() => {
    let completedCount = 0;
    let cancelledCount = 0;
    let total = 0;
    let cash = 0;
    let card = 0;
    let transfer = 0;
    for (const s of sales) {
      if (s.status === "CANCELLED") {
        cancelledCount += 1;
        continue;
      }
      completedCount += 1;
      total += s.total;
      if (s.payment_method === "CASH") cash += s.total;
      else if (s.payment_method === "CARD") card += s.total;
      else if (s.payment_method === "TRANSFER") transfer += s.total;
    }
    return { completedCount, cancelledCount, total, cash, card, transfer };
  }, [sales]);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-base font-bold text-slate-900">Ventas del día</h1>
          <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            {summary.completedCount} {summary.completedCount === 1 ? "completada" : "completadas"}
          </span>
          {summary.cancelledCount > 0 && (
            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700">
              {summary.cancelledCount} {summary.cancelledCount === 1 ? "cancelada" : "canceladas"}
            </span>
          )}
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
          <div className="text-xs text-slate-500">Total vigente del día</div>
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

      {notice && (
        <div
          className={`flex items-center justify-between rounded-md border px-4 py-2.5 text-sm font-medium ${
            notice.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-300 bg-amber-50 text-amber-950"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs opacity-70 hover:opacity-100"
          >
            ✕
          </button>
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
              <th className="px-4 py-2.5 text-right">Acciones</th>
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
                const isCancelled = sale.status === "CANCELLED";
                const itemCount = sale.items.reduce((sum, i) => sum + i.quantity, 0);
                return (
                  <Fragment key={sale.id}>
                    <tr
                      onClick={() => setExpandedId(isOpen ? null : sale.id)}
                      className={`cursor-pointer hover:bg-slate-50 ${
                        isCancelled ? "bg-red-50/40 text-slate-500" : ""
                      }`}
                    >
                      <td className="px-4 py-2.5 font-mono font-semibold">
                        <span className={isCancelled ? "line-through text-slate-500" : "text-slate-900"}>
                          {sale.folio}
                        </span>
                        {isCancelled && (
                          <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-red-700">
                            Cancelada
                          </span>
                        )}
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
                      <td
                        className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums ${
                          isCancelled ? "line-through text-slate-400" : "text-slate-900"
                        }`}
                      >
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
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={pdfBusyId === sale.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePdfWhatsApp(sale);
                            }}
                            className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            {pdfBusyId === sale.id ? "..." : "PDF / WhatsApp"}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewSale({ id: sale.id, folio: sale.folio });
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Vista previa
                          </button>
                          <button
                            type="button"
                            disabled={printingId === sale.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleReprint(sale);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                          >
                            {printingId === sale.id ? "..." : "Reimprimir"}
                          </button>
                          {!isCancelled && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCancellingSale(sale);
                                setCancelReason("");
                                setCancelError(null);
                              }}
                              className="rounded border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                            >
                              Cancelar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={7} className="px-6 py-3 space-y-2">
                          {isCancelled && sale.cancellation_reason && (
                            <div className="rounded border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-800">
                              <strong>Motivo de cancelación:</strong> {sale.cancellation_reason}
                            </div>
                          )}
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

      {cancellingSale && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          onMouseDown={(e) => e.target === e.currentTarget && setCancellingSale(null)}
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Cancelar venta {cancellingSale.folio}
                </h2>
                <p className="text-xs text-slate-500">
                  Total: {formatCurrency(cancellingSale.total)} · Se devolverá el stock físico al inventario.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCancellingSale(null)}
                className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
              >
                Esc
              </button>
            </div>

            <form onSubmit={handleConfirmCancel} className="space-y-4 p-5">
              {cancelError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {cancelError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Motivo de cancelación *
                </label>
                <input
                  ref={reasonRef}
                  type="text"
                  required
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Ej. Error de cobro, cliente cambió producto..."
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setCancellingSale(null)}
                  className="rounded-md border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Volver
                </button>
                <button
                  type="submit"
                  disabled={cancelSaving}
                  className="rounded-md bg-red-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {cancelSaving ? "Cancelando..." : "Confirmar cancelación"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {previewSale && (
        <TicketPreviewModal
          saleId={previewSale.id}
          folio={previewSale.folio}
          onClose={() => setPreviewSale(null)}
        />
      )}

      {pdfShare && (
        <PdfShareModal
          folio={pdfShare.folio}
          storeName={pdfShare.storeName}
          filePath={pdfShare.filePath}
          copiedToClipboard={pdfShare.copiedToClipboard}
          clipboardError={pdfShare.clipboardError}
          onClose={() => setPdfShare(null)}
        />
      )}
    </div>
  );
}
