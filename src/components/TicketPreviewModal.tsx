import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

interface TicketPreviewModalProps {
  saleId: number;
  folio: string;
  onClose: () => void;
}

export function TicketPreviewModal({ saleId, folio, onClose }: TicketPreviewModalProps) {
  const [preview, setPreview] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printStatus, setPrintStatus] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    invoke<string>("preview_sale_ticket", { saleId })
      .then(setPreview)
      .catch((err) => setError(String(err)))
      .finally(() => setLoading(false));

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saleId, onClose]);

  async function handleReprint() {
    setPrinting(true);
    setPrintStatus(null);
    try {
      await invoke("print_sale_ticket", { saleId });
      setPrintStatus({ kind: "ok", text: "Ticket enviado a la impresora." });
    } catch (err) {
      setPrintStatus({ kind: "warn", text: String(err) });
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Vista previa — {folio}</h2>
            <p className="text-xs text-slate-500">Simulación exacta del ancho térmico configurado</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
          >
            Esc
          </button>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100 p-5">
          {error && (
            <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          {printStatus && (
            <div
              className={`mb-3 rounded-md border px-3 py-2 text-xs font-medium ${
                printStatus.kind === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-300 bg-amber-50 text-amber-900"
              }`}
            >
              {printStatus.text}
            </div>
          )}

          {loading ? (
            <p className="py-10 text-center text-sm text-slate-500">Generando vista previa...</p>
          ) : (
            <div className="mx-auto w-fit rounded border border-slate-300 bg-white px-4 py-4 shadow-sm">
              <pre className="font-mono text-xs leading-relaxed text-slate-900 whitespace-pre">
                {preview}
              </pre>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cerrar
          </button>
          <button
            type="button"
            disabled={printing || loading}
            onClick={handleReprint}
            className="rounded-md bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {printing ? "Imprimiendo..." : "Reimprimir ticket"}
          </button>
        </div>
      </div>
    </div>
  );
}
