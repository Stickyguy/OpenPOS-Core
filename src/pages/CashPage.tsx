import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatCurrency, parseCurrencyToCents } from "../types/inventory";
import { CashSession, CashSessionSummary, formatLocalDateTime } from "../types/cash";

export function CashPage() {
  const [summary, setSummary] = useState<CashSessionSummary | null>(null);
  const [history, setHistory] = useState<CashSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [printingSessionId, setPrintingSessionId] = useState<number | null>(null);

  // Open form state
  const [openingInput, setOpeningInput] = useState("0.00");
  const [openingNotes, setOpeningNotes] = useState("");
  const [openingSaving, setOpeningSaving] = useState(false);

  // Close form state
  const [countedInput, setCountedInput] = useState("");
  const [closingNotes, setClosingNotes] = useState("");
  const [closingSaving, setClosingSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [active, closed] = await Promise.all([
        invoke<CashSession | null>("get_active_cash_session"),
        invoke<CashSession[]>("get_closed_cash_sessions", { limit: 50 }),
      ]);
      setHistory(closed);

      if (active) {
        const sum = await invoke<CashSessionSummary>("get_cash_session_summary", {
          sessionId: active.id,
        });
        setSummary(sum);
      } else {
        setSummary(null);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleOpenCash(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cents = parseCurrencyToCents(openingInput);
    if (cents === null) {
      setError("Ingresa un fondo inicial válido.");
      return;
    }

    setOpeningSaving(true);
    try {
      await invoke<CashSession>("open_cash_session", {
        openingAmount: cents,
        notes: openingNotes.trim() === "" ? null : openingNotes.trim(),
      });
      setOpeningInput("0.00");
      setOpeningNotes("");
      setNotice({ kind: "ok", text: "Caja abierta correctamente." });
      await loadData();
    } catch (err) {
      setError(String(err));
    } finally {
      setOpeningSaving(false);
    }
  }

  async function handleCloseCash(e: React.FormEvent) {
    e.preventDefault();
    if (!summary) return;
    setError(null);
    setNotice(null);

    const countedCents = parseCurrencyToCents(countedInput);
    if (countedCents === null) {
      setError("Ingresa el efectivo contado en caja.");
      return;
    }

    setClosingSaving(true);
    try {
      const closed = await invoke<CashSession>("close_cash_session", {
        sessionId: summary.session.id,
        countedCash: countedCents,
        notes: closingNotes.trim() === "" ? null : closingNotes.trim(),
      });
      setCountedInput("");
      setClosingNotes("");
      const diff = closed.difference ?? 0;
      const diffText =
        diff === 0
          ? "Cuadró exacto"
          : diff > 0
            ? `Sobrante de ${formatCurrency(diff)}`
            : `Faltante de ${formatCurrency(Math.abs(diff))}`;
      setNotice({ kind: "ok", text: `Corte #${closed.id} cerrado · ${diffText}.` });
      await loadData();
    } catch (err) {
      setError(String(err));
    } finally {
      setClosingSaving(false);
    }
  }

  async function handleOpenDrawer() {
    setDrawerBusy(true);
    setNotice(null);
    try {
      await invoke("open_cash_drawer");
      setNotice({ kind: "ok", text: "Pulso de apertura enviado al cajón." });
    } catch (err) {
      setNotice({ kind: "warn", text: `No se pudo abrir el cajón: ${err}` });
    } finally {
      setDrawerBusy(false);
    }
  }

  async function handlePrintCut(sessionId: number) {
    setPrintingSessionId(sessionId);
    setNotice(null);
    try {
      await invoke("print_cash_cut_ticket", { sessionId });
      setNotice({ kind: "ok", text: `Ticket de corte #${sessionId} enviado a la impresora.` });
    } catch (err) {
      setNotice({ kind: "warn", text: `No se pudo imprimir el corte #${sessionId}: ${err}` });
    } finally {
      setPrintingSessionId(null);
    }
  }

  const countedCents = countedInput.trim() === "" ? null : parseCurrencyToCents(countedInput);
  const liveDiff =
    summary && countedCents !== null ? countedCents - summary.expected_cash : null;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-5 py-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-base font-bold text-slate-900">Caja y Cortes</h1>
          {summary ? (
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
              Caja abierta · Turno #{summary.session.id}
            </span>
          ) : (
            !loading && (
              <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                Caja cerrada
              </span>
            )
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={drawerBusy}
            onClick={handleOpenDrawer}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            {drawerBusy ? "Abriendo..." : "Abrir cajón"}
          </button>
          {summary && (
            <button
              type="button"
              disabled={printingSessionId === summary.session.id}
              onClick={() => handlePrintCut(summary.session.id)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {printingSessionId === summary.session.id ? "Imprimiendo..." : "Imprimir corte"}
            </button>
          )}
          <button
            type="button"
            onClick={loadData}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Actualizar
          </button>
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

      {loading ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Cargando estado de caja...
        </div>
      ) : summary ? (
        <div className="grid grid-cols-12 gap-4">
          {/* Active shift breakdown */}
          <section className="col-span-7 space-y-3 rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Resumen del turno activo</h2>
                <p className="text-xs text-slate-500">
                  Apertura: {formatLocalDateTime(summary.session.opened_at)}
                  {summary.session.notes ? ` · ${summary.session.notes}` : ""}
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500">
                {summary.completed_count}{" "}
                {summary.completed_count === 1 ? "ticket" : "tickets"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-sm">
              <div className="rounded-md bg-slate-50 p-3 border border-slate-200/80">
                <div className="text-xs text-slate-500">Fondo inicial</div>
                <div className="mt-0.5 font-mono text-lg font-semibold text-slate-900">
                  {formatCurrency(summary.session.opening_amount)}
                </div>
              </div>
              <div className="rounded-md bg-emerald-50 p-3 border border-emerald-200">
                <div className="text-xs text-emerald-800">Efectivo esperado en caja</div>
                <div className="mt-0.5 font-mono text-xl font-bold text-emerald-900">
                  {formatCurrency(summary.expected_cash)}
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-100 text-sm">
              <div className="flex justify-between py-1.5">
                <span className="text-slate-600">Ventas en Efectivo</span>
                <span className="font-mono font-semibold text-slate-900">
                  {formatCurrency(summary.cash_sales)}
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-600">Ventas con Tarjeta</span>
                <span className="font-mono font-medium text-slate-800">
                  {formatCurrency(summary.card_sales)}
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-600">Ventas por Transferencia</span>
                <span className="font-mono font-medium text-slate-800">
                  {formatCurrency(summary.transfer_sales)}
                </span>
              </div>
              {summary.other_sales > 0 && (
                <div className="flex justify-between py-1.5">
                  <span className="text-slate-600">Otros medios</span>
                  <span className="font-mono font-medium text-slate-800">
                    {formatCurrency(summary.other_sales)}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-2 font-semibold">
                <span className="text-slate-900">Total vendido (completadas)</span>
                <span className="font-mono text-slate-900">
                  {formatCurrency(summary.total_sales)}
                </span>
              </div>
              {summary.cancelled_count > 0 && (
                <div className="flex justify-between pt-1.5 text-xs text-red-700">
                  <span>Canceladas ({summary.cancelled_count}) — excluidas del corte</span>
                  <span className="font-mono">{formatCurrency(summary.cancelled_total)}</span>
                </div>
              )}
            </div>
          </section>

          {/* Cash count & close form */}
          <section className="col-span-5 rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
            <h2 className="mb-3 border-b border-slate-100 pb-2 text-sm font-semibold text-slate-900">
              Corte de caja (arqueo)
            </h2>

            <form onSubmit={handleCloseCash} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Efectivo contado físicamente ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={countedInput}
                  onChange={(e) => setCountedInput(e.target.value)}
                  placeholder={(summary.expected_cash / 100).toFixed(2)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-right font-mono text-lg font-semibold focus:border-slate-900 focus:outline-none"
                />
              </div>

              {liveDiff !== null && (
                <div
                  className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm font-semibold ${
                    liveDiff === 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : liveDiff > 0
                        ? "border-blue-200 bg-blue-50 text-blue-800"
                        : "border-red-200 bg-red-50 text-red-800"
                  }`}
                >
                  <span>
                    {liveDiff === 0
                      ? "Cuadra exacto"
                      : liveDiff > 0
                        ? "Sobra en caja"
                        : "Falta en caja"}
                  </span>
                  <span className="font-mono">
                    {liveDiff > 0 ? "+" : liveDiff < 0 ? "-" : ""}
                    {formatCurrency(Math.abs(liveDiff))}
                  </span>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Notas de cierre <span className="text-slate-400">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={closingNotes}
                  onChange={(e) => setClosingNotes(e.target.value)}
                  placeholder="Ej. Retiro a sobre, observación de diferencia..."
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={closingSaving || countedCents === null}
                className="w-full rounded-md bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {closingSaving ? "Cerrando turno..." : "Cerrar caja y guardar corte"}
              </button>
            </form>
          </section>
        </div>
      ) : (
        <section className="max-w-lg rounded-lg border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">Abrir nuevo turno de caja</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Debes abrir caja con un fondo inicial para poder registrar ventas en el Punto de Venta.
          </p>
          <form onSubmit={handleOpenCash} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Fondo inicial ($)
              </label>
              <input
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
                value={openingNotes}
                onChange={(e) => setOpeningNotes(e.target.value)}
                placeholder="Ej. Turno matutino"
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={openingSaving}
              className="rounded-md bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {openingSaving ? "Abriendo..." : "Abrir caja"}
            </button>
          </form>
        </section>
      )}

      {/* Closed sessions history */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-900">Historial de cortes cerrados</h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-xs">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2.5">Turno</th>
                <th className="px-4 py-2.5">Apertura</th>
                <th className="px-4 py-2.5">Cierre</th>
                <th className="px-4 py-2.5 text-right">Fondo</th>
                <th className="px-4 py-2.5 text-right">Esperado</th>
                <th className="px-4 py-2.5 text-right">Contado</th>
                <th className="px-4 py-2.5 text-right">Diferencia</th>
                <th className="px-4 py-2.5">Notas</th>
                <th className="px-4 py-2.5 text-right">Ticket</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                    Todavía no hay cortes de caja cerrados.
                  </td>
                </tr>
              ) : (
                history.map((s) => {
                  const diff = s.difference ?? 0;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono font-semibold text-slate-900">#{s.id}</td>
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-slate-600">
                        {formatLocalDateTime(s.opened_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-slate-600">
                        {s.closed_at ? formatLocalDateTime(s.closed_at) : "—"}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600">
                        {formatCurrency(s.opening_amount)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800">
                        {s.expected_cash !== null ? formatCurrency(s.expected_cash) : "—"}
                      </td>
                      <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {s.counted_cash !== null ? formatCurrency(s.counted_cash) : "—"}
                      </td>
                      <td
                        className={`px-4 py-2 text-right font-mono font-semibold tabular-nums ${
                          diff === 0
                            ? "text-emerald-700"
                            : diff > 0
                              ? "text-blue-700"
                              : "text-red-700"
                        }`}
                      >
                        {diff > 0 ? "+" : diff < 0 ? "-" : ""}
                        {formatCurrency(Math.abs(diff))}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-600">{s.notes ?? "—"}</td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          disabled={printingSessionId === s.id}
                          onClick={() => handlePrintCut(s.id)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {printingSessionId === s.id ? "..." : "Imprimir"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
