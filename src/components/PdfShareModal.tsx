import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { buildWhatsAppTicketMessage } from "../utils/ticketPdf";

interface PdfShareModalProps {
  folio: string;
  storeName: string;
  filePath: string;
  copiedToClipboard: boolean;
  clipboardError?: string | null;
  initialPhone?: string;
  title?: string;
  customMessage?: string;
  onClose: () => void;
}

export function PdfShareModal({
  folio,
  storeName,
  filePath,
  copiedToClipboard,
  clipboardError,
  initialPhone = "",
  title,
  customMessage,
  onClose,
}: PdfShareModalProps) {
  const phoneRef = useRef<HTMLInputElement>(null);
  const [phone, setPhone] = useState(initialPhone);
  const [copied, setCopied] = useState(copiedToClipboard);
  const [actionError, setActionError] = useState<string | null>(clipboardError ?? null);

  useEffect(() => {
    if (!initialPhone) {
      phoneRef.current?.focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [initialPhone, onClose]);

  async function handleOpenWhatsApp(e?: React.FormEvent) {
    e?.preventDefault();
    setActionError(null);
    try {
      await invoke("open_whatsapp_chat", {
        phone: phone.trim(),
        message: customMessage ?? buildWhatsAppTicketMessage(folio, storeName),
      });
    } catch (err) {
      setActionError(String(err));
    }
  }

  async function handleRevealFolder() {
    setActionError(null);
    try {
      await invoke("reveal_file_in_explorer", { filePath });
    } catch (err) {
      setActionError(String(err));
    }
  }

  async function handleRecopy() {
    setActionError(null);
    try {
      await invoke("copy_file_to_clipboard", { filePath });
      setCopied(true);
    } catch (err) {
      setActionError(String(err));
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
            <h2 className="text-base font-semibold text-slate-900">
              {title ?? `Ticket PDF — ${folio}`}
            </h2>
            <p className="text-xs text-slate-500">Envío rápido por WhatsApp</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100"
          >
            Esc
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div
            className={`rounded-md border px-3.5 py-2.5 text-sm font-medium ${
              copied
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-amber-300 bg-amber-50 text-amber-950"
            }`}
          >
            {copied
              ? "PDF guardado y copiado al portapapeles. Pega con Ctrl + V en WhatsApp."
              : "PDF guardado, pero no se pudo copiar automáticamente al portapapeles."}
          </div>

          {actionError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {actionError}
            </div>
          )}

          <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500">Archivo guardado</div>
            <div className="mt-0.5 break-all font-mono text-[11px] text-slate-700">{filePath}</div>
          </div>

          <form onSubmit={handleOpenWhatsApp} className="space-y-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                WhatsApp del cliente <span className="text-slate-400">(10 dígitos, opcional)</span>
              </label>
              <input
                ref={phoneRef}
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Ej. 5512345678"
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Abrir WhatsApp
              </button>
              <button
                type="button"
                onClick={handleRevealFolder}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Abrir carpeta
              </button>
              {!copied && (
                <button
                  type="button"
                  onClick={handleRecopy}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Copiar archivo
                </button>
              )}
            </div>
          </form>

          <div className="flex justify-end border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-slate-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              Listo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
