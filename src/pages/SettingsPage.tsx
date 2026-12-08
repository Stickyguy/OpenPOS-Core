import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppSettings, DEFAULT_SETTINGS, normalizeSettings } from "../types/settings";

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [printers, setPrinters] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingPrint, setTestingPrint] = useState(false);
  const [testingDrawer, setTestingDrawer] = useState(false);
  const [refreshingPrinters, setRefreshingPrinters] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "warn" | "error"; text: string } | null>(
    null,
  );

  const loadPrinters = useCallback(async () => {
    setRefreshingPrinters(true);
    try {
      const list = await invoke<string[]>("list_printers");
      setPrinters(list);
    } catch (err) {
      setFeedback({ kind: "warn", text: `No se pudieron listar impresoras: ${err}` });
    } finally {
      setRefreshingPrinters(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([
      invoke<Record<string, string>>("get_settings").then((raw) =>
        setSettings(normalizeSettings(raw)),
      ),
      invoke<string[]>("list_printers").then(setPrinters).catch(() => setPrinters([])),
    ])
      .catch((err) => setFeedback({ kind: "error", text: String(err) }))
      .finally(() => setLoading(false));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await invoke<Record<string, string>>("save_settings", {
        settingsMap: settings,
      });
      setSettings(normalizeSettings(saved));
      setFeedback({ kind: "ok", text: "Configuración guardada correctamente." });
    } catch (err) {
      setFeedback({ kind: "error", text: String(err) });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestPrint() {
    setFeedback(null);
    if (!settings.printer_name.trim()) {
      setFeedback({ kind: "warn", text: "Selecciona una impresora antes de imprimir prueba." });
      return;
    }
    setTestingPrint(true);
    try {
      await invoke("print_test_ticket", {
        printerName: settings.printer_name,
        paperWidth: Number(settings.paper_width),
      });
      setFeedback({
        kind: "ok",
        text: `Ticket de prueba enviado a "${settings.printer_name}" (${settings.paper_width} mm).`,
      });
    } catch (err) {
      setFeedback({ kind: "warn", text: `Fallo al imprimir prueba: ${err}` });
    } finally {
      setTestingPrint(false);
    }
  }

  async function handleTestDrawer() {
    setFeedback(null);
    if (!settings.printer_name.trim()) {
      setFeedback({ kind: "warn", text: "Selecciona y guarda una impresora para abrir el cajón." });
      return;
    }
    setTestingDrawer(true);
    try {
      // Save printer_name first so open_cash_drawer uses the selected printer immediately.
      await invoke("save_settings", { settingsMap: settings });
      await invoke("open_cash_drawer");
      setFeedback({ kind: "ok", text: "Pulso de apertura RJ11 enviado al cajón." });
    } catch (err) {
      setFeedback({ kind: "warn", text: `No se pudo abrir el cajón: ${err}` });
    } finally {
      setTestingDrawer(false);
    }
  }

  const printerOptions =
    settings.printer_name && !printers.includes(settings.printer_name)
      ? [settings.printer_name, ...printers]
      : printers;

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-5 py-8 text-center text-sm text-slate-500">
        Cargando configuración...
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-5 py-4">
      <div className="flex items-center justify-between">
        <h1 className="text-base font-bold text-slate-900">Configuración de Negocio y Hardware</h1>
      </div>

      {feedback && (
        <div
          className={`flex items-center justify-between rounded-md border px-4 py-2.5 text-sm font-medium ${
            feedback.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : feedback.kind === "warn"
                ? "border-amber-300 bg-amber-50 text-amber-950"
                : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="ml-3 text-xs opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-12 gap-4">
        {/* Store ticket header/footer */}
        <section className="col-span-6 space-y-3.5 rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="border-b border-slate-100 pb-2 text-sm font-semibold text-slate-900">
            Datos del ticket
          </h2>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Nombre del negocio
            </label>
            <input
              type="text"
              required
              value={settings.store_name}
              onChange={(e) => setSettings((s) => ({ ...s, store_name: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Dirección</label>
            <input
              type="text"
              value={settings.store_address}
              onChange={(e) => setSettings((s) => ({ ...s, store_address: e.target.value }))}
              placeholder="Ej. Calle Hidalgo #123, Col. Centro"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Teléfono</label>
            <input
              type="text"
              value={settings.store_phone}
              onChange={(e) => setSettings((s) => ({ ...s, store_phone: e.target.value }))}
              placeholder="Ej. 55 1234 5678"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Pie del ticket</label>
            <input
              type="text"
              value={settings.ticket_footer}
              onChange={(e) => setSettings((s) => ({ ...s, ticket_footer: e.target.value }))}
              placeholder="¡Gracias por su compra!"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>
        </section>

        {/* Printer & RJ11 Drawer */}
        <section className="col-span-6 space-y-3.5 rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="border-b border-slate-100 pb-2 text-sm font-semibold text-slate-900">
            Impresora térmica ESC/POS y cajón RJ11
          </h2>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">Impresora del sistema</label>
              <button
                type="button"
                disabled={refreshingPrinters}
                onClick={loadPrinters}
                className="text-xs font-medium text-blue-700 hover:underline disabled:opacity-50"
              >
                {refreshingPrinters ? "Actualizando..." : "Actualizar lista"}
              </button>
            </div>
            <select
              value={settings.printer_name}
              onChange={(e) => setSettings((s) => ({ ...s, printer_name: e.target.value }))}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            >
              <option value="">Sin impresora (solo vista previa)</option>
              {printerOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                  {!printers.includes(name) ? " (desconectada)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">Ancho de papel</label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { width: "58", label: "58 mm (32 cols)" },
                  { width: "80", label: "80 mm (48 cols)" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.width}
                  type="button"
                  onClick={() => setSettings((s) => ({ ...s, paper_width: opt.width }))}
                  className={`rounded-md border py-2 text-xs font-semibold transition ${
                    settings.paper_width === opt.width
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2.5 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={settings.auto_print_sale === "true"}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    auto_print_sale: e.target.checked ? "true" : "false",
                  }))
                }
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>Imprimir ticket automáticamente al cobrar</span>
            </label>

            <label className="flex items-center gap-2.5 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={settings.open_drawer_on_cash === "true"}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    open_drawer_on_cash: e.target.checked ? "true" : "false",
                  }))
                }
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>Abrir cajón RJ11 en pagos en efectivo</span>
            </label>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              disabled={testingPrint}
              onClick={handleTestPrint}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {testingPrint ? "Imprimiendo..." : "Imprimir ticket de prueba"}
            </button>
            <button
              type="button"
              disabled={testingDrawer}
              onClick={handleTestDrawer}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {testingDrawer ? "Abriendo..." : "Probar apertura de cajón"}
            </button>
          </div>
        </section>

        <div className="col-span-12 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? "Guardando..." : "Guardar configuración"}
          </button>
        </div>
      </form>
    </div>
  );
}
