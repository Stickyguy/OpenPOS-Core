import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Category,
  Product,
  ProductPayload,
  centsToInput,
  formatStock,
  parseCurrencyToCents,
} from "../types/inventory";

interface ProductModalProps {
  product: Product | null;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
  onCategoryCreated: (category: Category) => void;
}

export function ProductModal({
  product,
  categories,
  onClose,
  onSaved,
  onCategoryCreated,
}: ProductModalProps) {
  const isEdit = product !== null;
  const barcodeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const [barcode, setBarcode] = useState(product?.barcode ?? "");
  const [sku, setSku] = useState(product?.sku ?? "");
  const [name, setName] = useState(product?.name ?? "");
  const [categoryId, setCategoryId] = useState<string>(
    product?.category_id ? String(product.category_id) : categories[0] ? String(categories[0].id) : "",
  );
  const [costPrice, setCostPrice] = useState(product ? centsToInput(product.cost_price) : "0.00");
  const [salePrice, setSalePrice] = useState(product ? centsToInput(product.sale_price) : "0.00");
  const [wholesaleMinQty, setWholesaleMinQty] = useState(
    product?.wholesale_min_qty != null ? formatStock(product.wholesale_min_qty) : "",
  );
  const [wholesalePrice, setWholesalePrice] = useState(
    product?.wholesale_price != null ? centsToInput(product.wholesale_price) : "",
  );
  const [stock, setStock] = useState(product ? formatStock(product.stock) : "0");
  const [minStock, setMinStock] = useState(product ? formatStock(product.min_stock) : "5");
  const [isService, setIsService] = useState(product?.is_service ?? false);

  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (isEdit ? nameRef.current : barcodeRef.current)?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isEdit, onClose]);

  async function handleCreateCategory() {
    if (!newCategoryName.trim()) return;
    setError(null);
    try {
      const created = await invoke<Category>("create_category", { name: newCategoryName.trim() });
      onCategoryCreated(created);
      setCategoryId(String(created.id));
      setNewCategoryName("");
      setAddingCategory(false);
    } catch (err) {
      setError(String(err));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const costCents = parseCurrencyToCents(costPrice);
    const saleCents = parseCurrencyToCents(salePrice);
    if (costCents === null || saleCents === null) {
      setError("Ingresa precios válidos (mayores o iguales a 0).");
      return;
    }

    const parsedMinStock = isService ? 0 : Number(minStock);
    const parsedStock = isService ? 0 : Number(stock);
    if (!isService && (!Number.isFinite(parsedMinStock) || parsedMinStock < 0)) {
      setError("El stock mínimo debe ser un número válido mayor o igual a 0.");
      return;
    }
    if (!isEdit && !isService && (!Number.isFinite(parsedStock) || parsedStock < 0)) {
      setError("El stock inicial debe ser un número válido mayor o igual a 0.");
      return;
    }

    const hasMinQty = wholesaleMinQty.trim() !== "";
    const hasWholesalePrice = wholesalePrice.trim() !== "";
    let parsedWholesaleMin: number | null = null;
    let parsedWholesaleCents: number | null = null;

    if (hasMinQty !== hasWholesalePrice) {
      setError("Para precio de mayoreo llena tanto la cantidad mínima como el precio unitario.");
      return;
    }
    if (hasMinQty && hasWholesalePrice) {
      const minQtyNum = Number(wholesaleMinQty);
      const wCents = parseCurrencyToCents(wholesalePrice);
      if (!Number.isFinite(minQtyNum) || minQtyNum <= 0) {
        setError("La cantidad mínima de mayoreo debe ser mayor a 0.");
        return;
      }
      if (wCents === null) {
        setError("Ingresa un precio de mayoreo válido.");
        return;
      }
      if (wCents > saleCents) {
        setError("El precio de mayoreo debe ser menor o igual al precio de venta normal.");
        return;
      }
      parsedWholesaleMin = minQtyNum;
      parsedWholesaleCents = wCents;
    }

    const payload: ProductPayload = {
      barcode: barcode.trim() === "" ? null : barcode.trim(),
      sku: sku.trim(),
      name: name.trim(),
      category_id: categoryId ? Number(categoryId) : null,
      cost_price: costCents,
      sale_price: saleCents,
      wholesale_min_qty: parsedWholesaleMin,
      wholesale_price: parsedWholesaleCents,
      stock: isEdit ? null : parsedStock,
      min_stock: parsedMinStock,
      is_service: isService,
    };

    setSaving(true);
    try {
      if (isEdit && product) {
        await invoke("update_product", { id: product.id, payload });
      } else {
        await invoke("create_product", { payload });
      }
      onSaved();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-lg rounded-lg bg-white shadow-xl border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-base font-semibold text-slate-900">
            {isEdit ? "Editar producto" : "Nuevo producto"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar"
          >
            Esc
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          <label className="flex items-center gap-2.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={isService}
              onChange={(e) => setIsService(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-slate-900"
            />
            <span>
              Es servicio <span className="text-slate-500">(copias, impresiones — no descuenta stock)</span>
            </span>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Código de barras {isService && <span className="text-slate-400">(opcional)</span>}
              </label>
              <input
                ref={barcodeRef}
                type="text"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                onKeyDown={(e) => {
                  // Barcode scanners append Enter; move to Name instead of submitting early.
                  if (e.key === "Enter" && !name.trim()) {
                    e.preventDefault();
                    nameRef.current?.focus();
                  }
                }}
                placeholder="Escanea o escribe..."
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">SKU</label>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Ej. PAP-001"
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Nombre *</label>
            <input
              ref={nameRef}
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Cuaderno profesional cuadro grande 100h"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">Categoría</label>
              <button
                type="button"
                onClick={() => setAddingCategory((v) => !v)}
                className="text-xs font-medium text-blue-700 hover:underline"
              >
                {addingCategory ? "Cancelar" : "+ Nueva categoría"}
              </button>
            </div>
            {addingCategory ? (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleCreateCategory();
                    }
                  }}
                  placeholder="Nombre de categoría"
                  className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleCreateCategory}
                  className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
                >
                  Agregar
                </button>
              </div>
            ) : (
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none"
              >
                <option value="">Sin categoría</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Precio costo ($)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={costPrice}
                onChange={(e) => setCostPrice(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-right font-mono text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Precio venta ($)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={salePrice}
                onChange={(e) => setSalePrice(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-right font-mono text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50/80 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Precio de Mayoreo <span className="font-normal text-slate-400">(opcional)</span>
              </span>
              {(wholesaleMinQty || wholesalePrice) && (
                <button
                  type="button"
                  onClick={() => {
                    setWholesaleMinQty("");
                    setWholesalePrice("");
                  }}
                  className="text-[11px] text-slate-500 hover:underline"
                >
                  Quitar mayoreo
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Cantidad mínima
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={wholesaleMinQty}
                  onChange={(e) => setWholesaleMinQty(e.target.value)}
                  placeholder="Ej. 10"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-right font-mono text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Precio unitario mayoreo ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={wholesalePrice}
                  onChange={(e) => setWholesalePrice(e.target.value)}
                  placeholder="Ej. 6.50"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-right font-mono text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {!isService && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {isEdit ? "Stock actual (solo lectura)" : "Stock inicial"}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  disabled={isEdit}
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-right font-mono text-sm focus:border-slate-900 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                />
                {isEdit && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Usa &ldquo;Ajustar stock&rdquo; para mantener el Kardex.
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Stock mínimo</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-right font-mono text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-slate-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? "Guardando..." : isEdit ? "Guardar cambios" : "Crear producto"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
