import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Product, formatStock } from "../types/inventory";

function suggestedShortfall(product: Product): number {
  const diff = Math.round((product.min_stock - product.stock) * 10000) / 10000;
  return diff > 0 ? diff : 0;
}

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function RestockPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadLowStock = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await invoke<Product[]>("get_low_stock_products");
      setProducts(list);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLowStock();
  }, [loadLowStock]);

  async function handleCopyWhatsApp() {
    if (products.length === 0) return;
    const today = new Date().toLocaleDateString("es-MX");
    const lines = [
      `Lista de resurtido (${today})`,
      ...products.map((p) => {
        const shortfall = suggestedShortfall(p);
        const need = shortfall > 0 ? `Faltan ${formatStock(shortfall)}` : "En mínimo";
        const cat = p.category_name ? ` [${p.category_name}]` : "";
        return `- ${p.name}${cat} — Stock: ${formatStock(p.stock)} / Mín: ${formatStock(p.min_stock)} (${need})`;
      }),
    ];
    const text = lines.join("\n");

    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }

    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  function handleExportCsv() {
    if (products.length === 0) return;
    const header = [
      "Producto",
      "Categoría",
      "Código de barras",
      "SKU",
      "Stock actual",
      "Stock mínimo",
      "Faltante sugerido",
    ];
    const rows = products.map((p) => [
      csvEscape(p.name),
      csvEscape(p.category_name ?? "Sin categoría"),
      csvEscape(p.barcode ?? ""),
      csvEscape(p.sku),
      formatStock(p.stock),
      formatStock(p.min_stock),
      formatStock(suggestedShortfall(p)),
    ]);

    // Prefix UTF-8 BOM so Excel on Windows preserves Spanish accents cleanly.
    const csv = `\uFEFF${[header.join(","), ...rows.map((r) => r.join(","))].join("\r\n")}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `resurtido-${stamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-base font-bold text-slate-900">Resurtido (Stock bajo)</h1>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              products.length > 0
                ? "bg-amber-100 text-amber-800"
                : "bg-emerald-100 text-emerald-800"
            }`}
          >
            {products.length} {products.length === 1 ? "producto en alerta" : "productos en alerta"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={products.length === 0}
            onClick={handleCopyWhatsApp}
            className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            {copied ? "¡Lista copiada!" : "Copiar lista (WhatsApp)"}
          </button>
          <button
            type="button"
            disabled={products.length === 0}
            onClick={handleExportCsv}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={loadLowStock}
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

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-xs">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-4 py-2.5">Producto</th>
              <th className="px-4 py-2.5">Categoría</th>
              <th className="px-4 py-2.5 text-right">Stock actual</th>
              <th className="px-4 py-2.5 text-right">Stock mínimo</th>
              <th className="px-4 py-2.5 text-right">Faltante sugerido</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                  Verificando inventario...
                </td>
              </tr>
            ) : products.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-emerald-700 font-medium">
                  Todo el inventario está por encima del stock mínimo.
                </td>
              </tr>
            ) : (
              products.map((p) => {
                const shortfall = suggestedShortfall(p);
                const depleted = p.stock <= 0;
                return (
                  <tr
                    key={p.id}
                    className={depleted ? "bg-red-50/60 hover:bg-red-50" : "hover:bg-slate-50"}
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{p.name}</div>
                      {(p.barcode || p.sku) && (
                        <div className="font-mono text-xs text-slate-400">
                          {[p.barcode, p.sku].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {p.category_name ?? "Sin categoría"}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-red-700">
                      {formatStock(p.stock)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {formatStock(p.min_stock)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                      {shortfall > 0 ? (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-900">
                          +{formatStock(shortfall)}
                        </span>
                      ) : (
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-sans text-xs text-slate-600">
                          En mínimo
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
