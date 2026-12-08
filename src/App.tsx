import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Product } from "./types/inventory";
import { PosPage } from "./pages/PosPage";
import { InventoryPage } from "./pages/InventoryPage";
import { SalesPage } from "./pages/SalesPage";
import { CashPage } from "./pages/CashPage";
import { RestockPage } from "./pages/RestockPage";
import { SettingsPage } from "./pages/SettingsPage";

type View = "pos" | "inventory" | "sales" | "cash" | "restock" | "settings";

const NAV_ITEMS: { id: View; label: string }[] = [
  { id: "pos", label: "Punto de Venta" },
  { id: "inventory", label: "Inventario" },
  { id: "sales", label: "Ventas del día" },
  { id: "cash", label: "Caja" },
  { id: "restock", label: "Resurtido" },
  { id: "settings", label: "Configuración" },
];

export default function App() {
  const [view, setView] = useState<View>("pos");
  const [lowStockCount, setLowStockCount] = useState(0);

  const refreshLowStockBadge = useCallback(async () => {
    try {
      const list = await invoke<Product[]>("get_low_stock_products");
      setLowStockCount(list.length);
    } catch {
      // Badge is advisory; individual views surface DB errors directly.
    }
  }, []);

  useEffect(() => {
    refreshLowStockBadge();
  }, [view, refreshLowStockBadge]);

  return (
    <div className="flex min-h-screen flex-col">
      <nav className="sticky top-0 z-40 h-12 border-b border-slate-200 bg-slate-900 text-white">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-4">
          <div className="flex items-center gap-5">
            <span className="text-sm font-bold tracking-tight text-white">OpenPOS</span>
            <div className="flex items-center gap-1">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    view === item.id
                      ? "bg-white text-slate-900"
                      : "text-slate-300 hover:bg-slate-800 hover:text-white"
                  }`}
                >
                  <span>{item.label}</span>
                  {item.id === "restock" && lowStockCount > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold leading-4 ${
                        view === "restock"
                          ? "bg-red-600 text-white"
                          : "bg-amber-400 text-slate-950"
                      }`}
                    >
                      {lowStockCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="hidden text-[11px] text-slate-400 lg:block">
            {view === "pos"
              ? "F2 Buscar · F8 Pausar · F12 Cobrar · Esc Limpiar/Cerrar"
              : view === "inventory"
                ? "F2 Nuevo producto · Ctrl+K Buscar"
                : "Offline-First · SQLite Local"}
          </div>
        </div>
      </nav>

      <div className="flex-1">
        {view === "pos" && <PosPage onInventoryChanged={refreshLowStockBadge} />}
        {view === "inventory" && <InventoryPage onInventoryChanged={refreshLowStockBadge} />}
        {view === "sales" && <SalesPage onInventoryChanged={refreshLowStockBadge} />}
        {view === "cash" && <CashPage />}
        {view === "restock" && <RestockPage />}
        {view === "settings" && <SettingsPage />}
      </div>
    </div>
  );
}
