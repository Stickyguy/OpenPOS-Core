import { useState } from "react";
import { PosPage } from "./pages/PosPage";
import { InventoryPage } from "./pages/InventoryPage";
import { SalesPage } from "./pages/SalesPage";

type View = "pos" | "inventory" | "sales";

const NAV_ITEMS: { id: View; label: string }[] = [
  { id: "pos", label: "Punto de Venta" },
  { id: "inventory", label: "Inventario" },
  { id: "sales", label: "Ventas del día" },
];

export default function App() {
  const [view, setView] = useState<View>("pos");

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
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    view === item.id
                      ? "bg-white text-slate-900"
                      : "text-slate-300 hover:bg-slate-800 hover:text-white"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="hidden text-[11px] text-slate-400 sm:block">
            {view === "pos"
              ? "F2 Buscar · F12 Cobrar · Esc Limpiar/Cerrar"
              : view === "inventory"
                ? "F2 Nuevo producto · Ctrl+K Buscar"
                : "Offline-First · SQLite Local"}
          </div>
        </div>
      </nav>

      <div className="flex-1">
        {view === "pos" && <PosPage />}
        {view === "inventory" && <InventoryPage />}
        {view === "sales" && <SalesPage />}
      </div>
    </div>
  );
}
