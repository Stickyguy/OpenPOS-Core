import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Category, Product, formatCurrency, formatStock } from "../types/inventory";
import { ProductModal } from "../components/ProductModal";
import { StockAdjustModal } from "../components/StockAdjustModal";
import { KardexModal } from "../components/KardexModal";

type StatusFilter = "active" | "inactive" | "all";

interface InventoryPageProps {
  onInventoryChanged?: () => void;
}

export function InventoryPage({ onInventoryChanged }: InventoryPageProps) {
  const searchRef = useRef<HTMLInputElement>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [stockProduct, setStockProduct] = useState<Product | null>(null);
  const [kardexProduct, setKardexProduct] = useState<Product | null>(null);

  const loadCategories = useCallback(async () => {
    try {
      const list = await invoke<Category[]>("get_categories");
      setCategories(list);
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const loadProducts = useCallback(async (query: string, filter: StatusFilter) => {
    setLoading(true);
    setError(null);
    try {
      const rows = await invoke<Product[]>("get_products", {
        search: query.trim() === "" ? null : query.trim(),
        includeInactive: filter !== "active",
      });
      setProducts(filter === "inactive" ? rows.filter((p) => !p.is_active) : rows);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadProducts(search, statusFilter);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [search, statusFilter, loadProducts]);

  // Counter keyboard shortcuts: F2 new product, Ctrl+K or / focuses search.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const hasModal = productModalOpen || stockProduct !== null || kardexProduct !== null;
      if (hasModal) return;

      if (e.key === "F2") {
        e.preventDefault();
        setEditingProduct(null);
        setProductModalOpen(true);
      } else if ((e.ctrlKey && e.key.toLowerCase() === "k") || (e.key === "/" && document.activeElement !== searchRef.current)) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [productModalOpen, stockProduct, kardexProduct]);

  async function handleToggleStatus(product: Product) {
    setError(null);
    try {
      await invoke("toggle_product_status", {
        id: product.id,
        isActive: !product.is_active,
      });
      loadProducts(search, statusFilter);
      onInventoryChanged?.();
    } catch (err) {
      setError(String(err));
    }
  }

  const lowStockCount = products.filter(
    (p) => p.is_active && !p.is_service && p.stock <= p.min_stock,
  ).length;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-base font-bold text-slate-900">Inventario</h1>
          {lowStockCount > 0 && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
              {lowStockCount} en stock bajo
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingProduct(null);
            setProductModalOpen(true);
          }}
          className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
        >
          + Nuevo producto <span className="ml-1 text-slate-400">F2</span>
        </button>
      </div>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[280px] flex-1 max-w-xl">
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setSearch("");
              }}
              placeholder="Buscar por nombre, SKU o escanear código de barras... (Ctrl+K)"
              className="w-full rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm shadow-xs focus:border-slate-900 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100"
              >
                Limpiar
              </button>
            )}
          </div>

          <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-xs font-medium">
            {(
              [
                { id: "active", label: "Solo activos" },
                { id: "inactive", label: "Descontinuados" },
                { id: "all", label: "Todos" },
              ] as { id: StatusFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded px-3 py-1.5 transition ${
                  statusFilter === tab.id
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {tab.label}
              </button>
            ))}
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
                <th className="px-4 py-2.5">Código / SKU</th>
                <th className="px-4 py-2.5 text-right">Costo</th>
                <th className="px-4 py-2.5 text-right">Precio</th>
                <th className="px-4 py-2.5 text-right">Stock</th>
                <th className="px-4 py-2.5 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Cargando inventario...
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    {search
                      ? "No se encontraron productos para esa búsqueda."
                      : statusFilter === "inactive"
                        ? "No hay productos descontinuados."
                        : "Sin productos todavía. Presiona F2 o '+ Nuevo producto' para comenzar."}
                  </td>
                </tr>
              ) : (
                products.map((p) => {
                  const isLowStock = !p.is_service && p.is_active && p.stock <= p.min_stock;
                  return (
                    <tr
                      key={p.id}
                      className={`hover:bg-slate-50 ${
                        !p.is_active ? "bg-slate-50/70 text-slate-500" : isLowStock ? "bg-amber-50/60" : ""
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`font-medium ${p.is_active ? "text-slate-900" : "line-through"}`}>
                            {p.name}
                          </span>
                          {p.is_service && (
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-800">
                              Servicio
                            </span>
                          )}
                          {!p.is_active && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                              Descontinuado
                            </span>
                          )}
                        </div>
                        {p.category_name && (
                          <div className="text-xs text-slate-500">{p.category_name}</div>
                        )}
                      </td>

                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600">
                        <div>{p.barcode ?? "—"}</div>
                        {p.sku && <div className="text-slate-400">{p.sku}</div>}
                      </td>

                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                        {formatCurrency(p.cost_price)}
                      </td>

                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                        <div>{formatCurrency(p.sale_price)}</div>
                        {p.wholesale_min_qty !== null && p.wholesale_price !== null && (
                          <div className="text-[11px] font-medium text-emerald-700">
                            {formatStock(p.wholesale_min_qty)}+: {formatCurrency(p.wholesale_price)}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {p.is_service ? (
                          <span className="text-xs text-slate-400">N/A</span>
                        ) : (
                          <div className="flex items-center justify-end gap-1.5">
                            {isLowStock && (
                              <span
                                title={`Stock mínimo: ${formatStock(p.min_stock)}`}
                                className="rounded bg-red-100 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-red-700"
                              >
                                Bajo
                              </span>
                            )}
                            <span className={isLowStock ? "font-bold text-red-700" : "font-medium text-slate-900"}>
                              {formatStock(p.stock)}
                            </span>
                            <span className="text-xs text-slate-400">/ {formatStock(p.min_stock)}</span>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {!p.is_service && p.is_active && (
                            <button
                              type="button"
                              onClick={() => setStockProduct(p)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Ajustar stock
                            </button>
                          )}
                          {!p.is_service && (
                            <button
                              type="button"
                              onClick={() => setKardexProduct(p)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Kardex
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(p);
                              setProductModalOpen(true);
                            }}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(p)}
                            className={`rounded border px-2.5 py-1 text-xs font-medium ${
                              p.is_active
                                ? "border-red-200 text-red-700 hover:bg-red-50"
                                : "border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                            }`}
                          >
                            {p.is_active ? "Descontinuar" : "Reactivar"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {productModalOpen && (
        <ProductModal
          product={editingProduct}
          categories={categories}
          onClose={() => setProductModalOpen(false)}
          onSaved={() => {
            setProductModalOpen(false);
            loadProducts(search, statusFilter);
            onInventoryChanged?.();
          }}
          onCategoryCreated={(cat) =>
            setCategories((prev) => [...prev, cat].sort((a, b) => a.name.localeCompare(b.name)))
          }
        />
      )}

      {stockProduct && (
        <StockAdjustModal
          product={stockProduct}
          onClose={() => setStockProduct(null)}
          onAdjusted={() => {
            setStockProduct(null);
            loadProducts(search, statusFilter);
            onInventoryChanged?.();
          }}
        />
      )}

      {kardexProduct && (
        <KardexModal product={kardexProduct} onClose={() => setKardexProduct(null)} />
      )}
    </div>
  );
}
