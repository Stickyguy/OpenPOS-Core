import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Product, formatCurrency, formatStock, getEffectiveUnitPrice } from "../types/inventory";
import { CartItem, PAYMENT_METHOD_LABELS } from "../types/sales";
import { CashSession } from "../types/cash";
import { HeldCart } from "../types/heldCarts";
import { AppSettings, DEFAULT_SETTINGS, normalizeSettings } from "../types/settings";
import { CheckoutModal, CheckoutResult } from "../components/CheckoutModal";
import { OpenCashModal } from "../components/OpenCashModal";
import { TicketPreviewModal } from "../components/TicketPreviewModal";
import { PdfShareModal } from "../components/PdfShareModal";
import { HeldCartsModal } from "../components/HeldCartsModal";
import { SaveQuoteModal } from "../components/SaveQuoteModal";
import {
  buildWhatsAppQuoteMessage,
  buildWhatsAppTicketMessage,
  generateQuotePdf,
  generateSaleTicketPdf,
} from "../utils/ticketPdf";

interface PosPageProps {
  onInventoryChanged?: () => void;
}

export function PosPage({ onInventoryChanged }: PosPageProps) {
  const searchRef = useRef<HTMLInputElement>(null);

  const [activeSession, setActiveSession] = useState<CashSession | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [openCashPrompt, setOpenCashPrompt] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Product[]>([]);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [quickProducts, setQuickProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [printerWarning, setPrinterWarning] = useState<{
    saleId: number;
    folio: string;
    message: string;
    mode: "print" | "drawer";
  } | null>(null);
  const [previewSale, setPreviewSale] = useState<{ id: number; folio: string } | null>(null);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [pdfShare, setPdfShare] = useState<{
    folio: string;
    storeName: string;
    filePath: string;
    copiedToClipboard: boolean;
    clipboardError?: string | null;
    initialPhone?: string;
    title?: string;
    customMessage?: string;
  } | null>(null);

  const focusSearch = useCallback(() => {
    window.requestAnimationFrame(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    });
  }, []);

  const loadQuickProducts = useCallback(async () => {
    try {
      const list = await invoke<Product[]>("get_quick_access_products");
      setQuickProducts(list);
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    }
  }, []);

  const checkCashSession = useCallback(async () => {
    try {
      const session = await invoke<CashSession | null>("get_active_cash_session");
      setActiveSession(session);
      setOpenCashPrompt(session === null);
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    } finally {
      setSessionChecked(true);
    }
  }, []);

  const loadHeldCarts = useCallback(async () => {
    try {
      const list = await invoke<HeldCart[]>("get_held_carts", { cartType: null });
      setHeldCarts(list);
    } catch {
      // Non-blocking badge refresh.
    }
  }, []);

  useEffect(() => {
    checkCashSession();
    loadQuickProducts();
    loadHeldCarts();
    invoke<Record<string, string>>("get_settings")
      .then((raw) => setSettings(normalizeSettings(raw)))
      .catch(() => {});
  }, [checkCashSession, loadQuickProducts, loadHeldCarts]);

  useEffect(() => {
    if (sessionChecked && activeSession && !openCashPrompt) {
      focusSearch();
    }
  }, [sessionChecked, activeSession, openCashPrompt, focusSearch]);

  // Search active products as the cashier types.
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSuggestions([]);
      setActiveSuggestion(0);
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const rows = await invoke<Product[]>("get_products", {
          search: trimmed,
          includeInactive: false,
        });
        setSuggestions(rows.slice(0, 8));
        setActiveSuggestion(0);
      } catch (err) {
        setNotice({ kind: "error", text: String(err) });
      }
    }, 90);

    return () => window.clearTimeout(timer);
  }, [query]);

  const handleHoldCart = useCallback(async () => {
    if (cart.length === 0) return;
    setNotice(null);
    try {
      const saved = await invoke<HeldCart>("save_held_cart", {
        cartType: "HOLD",
        customerName: null,
        notes: null,
        items: cart.map((i) => ({ product_id: i.product.id, quantity: i.quantity })),
      });
      setCart([]);
      setQuery("");
      setSuggestions([]);
      loadHeldCarts();
      setNotice({
        kind: "success",
        text: `Venta pausada (${saved.folio}). Retómala desde "En espera / Cotizaciones".`,
      });
      focusSearch();
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    }
  }, [cart, loadHeldCarts, focusSearch]);

  // Counter keyboard shortcuts: F2 focus search, F8 hold cart, F12 checkout, Esc clear search.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        checkoutOpen ||
        openCashPrompt ||
        previewSale !== null ||
        pdfShare !== null ||
        heldModalOpen ||
        quoteModalOpen
      ) {
        return;
      }

      if (e.key === "F2") {
        e.preventDefault();
        focusSearch();
      } else if (e.key === "F8") {
        e.preventDefault();
        void handleHoldCart();
      } else if (e.key === "F12") {
        e.preventDefault();
        if (!activeSession) {
          setOpenCashPrompt(true);
        } else if (cart.length > 0) {
          setCheckoutOpen(true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    checkoutOpen,
    openCashPrompt,
    previewSale,
    pdfShare,
    heldModalOpen,
    quoteModalOpen,
    activeSession,
    cart.length,
    focusSearch,
    handleHoldCart,
  ]);

  const addProductToCart = useCallback(
    (product: Product) => {
      setNotice(null);
      setCart((prev) => {
        const existing = prev.find((i) => i.product.id === product.id);
        const nextQty = existing ? Math.round((existing.quantity + 1) * 10000) / 10000 : 1;

        if (!product.is_service && nextQty > product.stock + 1e-9) {
          setNotice({
            kind: "error",
            text: `Stock insuficiente para "${product.name}" (disponible: ${formatStock(product.stock)})`,
          });
          return prev;
        }

        if (existing) {
          return prev.map((i) =>
            i.product.id === product.id ? { product, quantity: nextQty } : i,
          );
        }
        return [...prev, { product, quantity: 1 }];
      });
    },
    [],
  );

  async function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setQuery("");
      setSuggestions([]);
      return;
    }
    if (e.key === "ArrowDown" && suggestions.length > 0) {
      e.preventDefault();
      setActiveSuggestion((idx) => (idx + 1) % suggestions.length);
      return;
    }
    if (e.key === "ArrowUp" && suggestions.length > 0) {
      e.preventDefault();
      setActiveSuggestion((idx) => (idx - 1 + suggestions.length) % suggestions.length);
      return;
    }
    if (e.key !== "Enter") return;

    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    try {
      const exact = await invoke<Product | null>("find_product_by_barcode", {
        barcode: trimmed,
      });

      if (exact) {
        addProductToCart(exact);
        setQuery("");
        setSuggestions([]);
        return;
      }

      if (suggestions.length > 0) {
        const chosen = suggestions[activeSuggestion] ?? suggestions[0];
        addProductToCart(chosen);
        setQuery("");
        setSuggestions([]);
        return;
      }

      setNotice({ kind: "error", text: `No se encontró producto activo para "${trimmed}"` });
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    }
  }

  function updateItemQuantity(productId: number, rawQty: number) {
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }

    const qty = Math.round(rawQty * 10000) / 10000;
    setCart((prev) =>
      prev.map((item) => {
        if (item.product.id !== productId) return item;
        if (!item.product.is_service && qty > item.product.stock + 1e-9) {
          setNotice({
            kind: "error",
            text: `Stock máximo disponible para "${item.product.name}": ${formatStock(item.product.stock)}`,
          });
          return item;
        }
        setNotice(null);
        return { ...item, quantity: qty };
      }),
    );
  }

  function removeItem(productId: number) {
    setCart((prev) => prev.filter((i) => i.product.id !== productId));
    focusSearch();
  }

  const totalCents = useMemo(
    () =>
      cart.reduce((sum, item) => {
        const { unitPrice } = getEffectiveUnitPrice(item.product, item.quantity);
        return sum + Math.round(item.quantity * unitPrice);
      }, 0),
    [cart],
  );

  async function shareQuoteAsPdf(quote: HeldCart) {
    let cfg = settings;
    try {
      const raw = await invoke<Record<string, string>>("get_settings");
      cfg = normalizeSettings(raw);
      setSettings(cfg);
    } catch {
      // Keep last loaded settings.
    }

    try {
      const pdfBytes = generateQuotePdf(cfg, quote, quote.items);
      const filePath = await invoke<string>("save_ticket_pdf", {
        folio: quote.folio,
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

      setHeldModalOpen(false);
      setPdfShare({
        folio: quote.folio,
        storeName: cfg.store_name,
        filePath,
        copiedToClipboard,
        clipboardError,
        title: `Cotización PDF — ${quote.folio}`,
        customMessage: buildWhatsAppQuoteMessage(quote.folio, cfg.store_name, quote.customer_name),
      });
    } catch (err) {
      setNotice({ kind: "error", text: `Error generando PDF de cotización: ${err}` });
    }
  }

  async function handleResumeHeldCart(held: HeldCart) {
    setNotice(null);
    try {
      const activeProducts = await invoke<Product[]>("get_products", {
        search: null,
        includeInactive: false,
      });
      const byId = new Map(activeProducts.map((p) => [p.id, p]));

      const resumed: CartItem[] = [];
      const skipped: string[] = [];

      for (const item of held.items) {
        const live = byId.get(item.product_id);
        if (!live) {
          skipped.push(item.product_name_snapshot);
          continue;
        }
        resumed.push({ product: live, quantity: item.quantity });
      }

      if (resumed.length === 0) {
        setNotice({
          kind: "error",
          text: "Ningún producto de ese carrito sigue activo en el inventario.",
        });
        return;
      }

      setCart(resumed);
      setHeldModalOpen(false);

      // Paused sales are removed upon resuming; quotes stay saved so they can be reused.
      if (held.cart_type === "HOLD") {
        await invoke("delete_held_cart", { id: held.id });
        loadHeldCarts();
      }

      const skippedNote =
        skipped.length > 0 ? ` (omitidos por baja: ${skipped.join(", ")})` : "";
      setNotice({
        kind: "success",
        text: `${held.folio} cargado en el carrito con precios vigentes.${skippedNote}`,
      });
      focusSearch();
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    }
  }

  async function handleDeleteHeldCart(id: number) {
    try {
      await invoke("delete_held_cart", { id });
      loadHeldCarts();
    } catch (err) {
      setNotice({ kind: "error", text: String(err) });
    }
  }

  const totalUnits = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart],
  );

  async function triggerPostSaleActions(result: CheckoutResult) {
    const { sale, receiptMode, whatsappPhone } = result;
    let cfg = settings;
    try {
      const raw = await invoke<Record<string, string>>("get_settings");
      cfg = normalizeSettings(raw);
      setSettings(cfg);
    } catch {
      // Keep last loaded settings if read fails.
    }

    const wantsPhysical = receiptMode === "physical" || receiptMode === "both";
    const wantsPdf = receiptMode === "pdf" || receiptMode === "both";
    const openDrawer = cfg.open_drawer_on_cash === "true" && sale.payment_method === "CASH";

    if (wantsPhysical) {
      try {
        await invoke("print_sale_ticket", { saleId: sale.id });
        setPrinterWarning(null);
      } catch (err) {
        setPrinterWarning({
          saleId: sale.id,
          folio: sale.folio,
          message: `Venta guardada, pero no se pudo imprimir el ticket: ${err}`,
          mode: "print",
        });
      }
    } else if (openDrawer && cfg.printer_name.trim() !== "") {
      try {
        await invoke("open_cash_drawer");
        setPrinterWarning(null);
      } catch (err) {
        setPrinterWarning({
          saleId: sale.id,
          folio: sale.folio,
          message: `Venta guardada, pero no se pudo abrir el cajón: ${err}`,
          mode: "drawer",
        });
      }
    }

    if (wantsPdf) {
      try {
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

        if (whatsappPhone) {
          try {
            await invoke("open_whatsapp_chat", {
              phone: whatsappPhone,
              message: buildWhatsAppTicketMessage(sale.folio, cfg.store_name),
            });
          } catch (err) {
            clipboardError = clipboardError
              ? `${clipboardError} · ${err}`
              : String(err);
          }
        }

        setPdfShare({
          folio: sale.folio,
          storeName: cfg.store_name,
          filePath,
          copiedToClipboard,
          clipboardError,
          initialPhone: whatsappPhone,
        });
      } catch (err) {
        setPrinterWarning({
          saleId: sale.id,
          folio: sale.folio,
          message: `Venta guardada, pero falló la generación/guardado del PDF: ${err}`,
          mode: "print",
        });
      }
    }
  }

  async function retryPrinterAction() {
    if (!printerWarning) return;
    const current = printerWarning;
    try {
      if (current.mode === "print") {
        await invoke("print_sale_ticket", { saleId: current.saleId });
      } else {
        await invoke("open_cash_drawer");
      }
      setPrinterWarning(null);
    } catch (err) {
      setPrinterWarning({
        ...current,
        message: `Error al reintentar: ${err}`,
      });
    }
  }

  function handleSaleCompleted(result: CheckoutResult) {
    const { sale } = result;
    setCheckoutOpen(false);
    setCart([]);
    setQuery("");
    setSuggestions([]);
    setPrinterWarning(null);
    loadQuickProducts();
    onInventoryChanged?.();

    const changeNote =
      sale.payment_method === "CASH"
        ? ` · Cambio: ${formatCurrency(sale.change_given)}`
        : "";
    setNotice({
      kind: "success",
      text: `Venta ${sale.folio} registrada (${PAYMENT_METHOD_LABELS[sale.payment_method]}) · Total: ${formatCurrency(sale.total)}${changeNote}`,
    });
    focusSearch();

    // Fire printing, RJ11 drawer, and PDF/WhatsApp asynchronously so faults never block the sale.
    void triggerPostSaleActions(result);
  }

  return (
    <div className="mx-auto flex h-[calc(100vh-3rem)] w-full max-w-[1440px] flex-col gap-3 p-4">
      {sessionChecked && !activeSession && (
        <div className="flex items-center justify-between rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2 text-sm text-amber-950">
          <span>
            <strong>Caja cerrada:</strong> abre caja con tu fondo inicial antes de cobrar.
          </span>
          <button
            type="button"
            onClick={() => setOpenCashPrompt(true)}
            className="rounded-md bg-amber-900 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-800"
          >
            Abrir caja ahora
          </button>
        </div>
      )}

      {printerWarning && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950">
          <span>{printerWarning.message}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={retryPrinterAction}
              className="rounded bg-amber-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-800"
            >
              {printerWarning.mode === "print" ? "Reintentar impresión" : "Reintentar cajón"}
            </button>
            <button
              type="button"
              onClick={() =>
                setPreviewSale({ id: printerWarning.saleId, folio: printerWarning.folio })
              }
              className="rounded border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-100"
            >
              Vista previa
            </button>
            <button
              type="button"
              onClick={() => setPrinterWarning(null)}
              className="rounded px-1.5 py-0.5 opacity-70 hover:opacity-100"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={`flex items-center justify-between rounded-md border px-3.5 py-2 text-sm font-medium ${
            notice.kind === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ml-3 rounded px-1.5 py-0.5 text-xs opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
        {/* Left column: Barcode / search capture + Quick access grid */}
        <section className="col-span-7 flex min-h-0 flex-col gap-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Escanea código de barras (Enter) o busca por nombre / SKU... (F2)"
                className="w-full rounded-lg border-2 border-slate-300 bg-white px-4 py-2.5 text-sm font-medium shadow-xs focus:border-slate-900 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setSuggestions([]);
                    focusSearch();
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100"
                >
                  Esc
                </button>
              )}

              {suggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                  {suggestions.map((p, idx) => (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        addProductToCart(p);
                        setQuery("");
                        setSuggestions([]);
                        focusSearch();
                      }}
                      className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-sm ${
                        idx === activeSuggestion ? "bg-slate-100" : "hover:bg-slate-50"
                      }`}
                    >
                      <div className="min-w-0 pr-3">
                        <div className="truncate font-medium text-slate-900">{p.name}</div>
                        <div className="font-mono text-xs text-slate-500">
                          {p.barcode ?? p.sku ?? "Sin código"} ·{" "}
                          {p.is_service ? "Servicio" : `Stock: ${formatStock(p.stock)}`}
                          {p.wholesale_min_qty !== null && p.wholesale_price !== null
                            ? ` · Mayoreo ${formatStock(p.wholesale_min_qty)}+: ${formatCurrency(p.wholesale_price)}`
                            : ""}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono font-semibold text-slate-900">
                        {formatCurrency(p.sale_price)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                loadHeldCarts();
                setHeldModalOpen(true);
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50"
            >
              <span>En espera / Cotizaciones</span>
              {heldCarts.length > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[11px] font-bold text-white">
                  {heldCarts.length}
                </span>
              )}
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-slate-200 bg-white p-3.5 shadow-xs">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Acceso rápido (servicios y frecuentes)
              </h2>
              <span className="text-[11px] text-slate-400">1 clic agrega al carrito</span>
            </div>

            {quickProducts.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-center text-sm text-slate-400">
                Agrega productos o servicios en Inventario para verlos aquí.
              </div>
            ) : (
              <div className="grid auto-rows-min grid-cols-3 gap-2.5 overflow-y-auto pr-0.5">
                {quickProducts.map((p) => {
                  const outOfStock = !p.is_service && p.stock <= 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={outOfStock}
                      onClick={() => {
                        addProductToCart(p);
                        focusSearch();
                      }}
                      className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-slate-400 hover:bg-white active:scale-[0.99] disabled:opacity-45"
                    >
                      <div className="line-clamp-2 text-sm font-medium leading-snug text-slate-900">
                        {p.name}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-1">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            p.is_service
                              ? "bg-sky-100 text-sky-800"
                              : outOfStock
                                ? "bg-red-100 text-red-700"
                                : "bg-slate-200 text-slate-700"
                          }`}
                        >
                          {p.is_service ? "Servicio" : `Stock ${formatStock(p.stock)}`}
                        </span>
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {formatCurrency(p.sale_price)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right column: Cart & Checkout */}
        <section className="col-span-5 flex min-h-0 flex-col rounded-lg border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <div className="text-sm font-semibold text-slate-900">
              Carrito{" "}
              <span className="font-normal text-slate-500">
                ({formatStock(totalUnits)} {totalUnits === 1 ? "artículo" : "artículos"})
              </span>
            </div>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCart([]);
                  focusSearch();
                }}
                className="text-xs font-medium text-red-600 hover:underline"
              >
                Vaciar
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-3">
            {cart.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-sm text-slate-400">
                <span>El carrito está vacío</span>
                <span className="text-xs">Escanea un código o usa los botones rápidos</span>
              </div>
            ) : (
              cart.map((item) => {
                const { unitPrice, isWholesale } = getEffectiveUnitPrice(
                  item.product,
                  item.quantity,
                );
                const lineSubtotal = Math.round(item.quantity * unitPrice);
                return (
                  <div key={item.product.id} className="flex items-center gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-slate-900">
                          {item.product.name}
                        </span>
                        {isWholesale && (
                          <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.2 text-[10px] font-bold text-emerald-800">
                            Mayoreo
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 font-mono text-xs text-slate-500">
                        {isWholesale && (
                          <span className="line-through text-slate-400">
                            {formatCurrency(item.product.sale_price)}
                          </span>
                        )}
                        <span className={isWholesale ? "font-semibold text-emerald-700" : ""}>
                          {formatCurrency(unitPrice)} c/u
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => updateItemQuantity(item.product.id, item.quantity - 1)}
                        className="h-7 w-7 rounded border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-100"
                        aria-label="Disminuir cantidad"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        value={item.quantity}
                        onChange={(e) => {
                          const parsed = Number(e.target.value);
                          if (Number.isFinite(parsed) && parsed > 0) {
                            updateItemQuantity(item.product.id, parsed);
                          }
                        }}
                        className="h-7 w-14 rounded border border-slate-300 px-1 text-center font-mono text-xs font-semibold focus:border-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => updateItemQuantity(item.product.id, item.quantity + 1)}
                        className="h-7 w-7 rounded border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-100"
                        aria-label="Aumentar cantidad"
                      >
                        +
                      </button>
                    </div>

                    <div className="w-20 text-right font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {formatCurrency(lineSubtotal)}
                    </div>

                    <button
                      type="button"
                      onClick={() => removeItem(item.product.id)}
                      className="rounded px-1.5 py-1 text-xs text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label="Eliminar del carrito"
                    >
                      ✕
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="border-t border-slate-200 bg-slate-50 p-4 space-y-2.5">
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-medium text-slate-600">TOTAL</span>
              <span className="font-mono text-3xl font-bold tracking-tight tabular-nums text-slate-900">
                {formatCurrency(totalCents)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={cart.length === 0}
                onClick={() => void handleHoldCart()}
                className="rounded-md border border-slate-300 bg-white py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40"
              >
                Pausar <span className="ml-1 text-[10px] font-normal text-slate-400">F8</span>
              </button>
              <button
                type="button"
                disabled={cart.length === 0}
                onClick={() => setQuoteModalOpen(true)}
                className="rounded-md border border-blue-300 bg-blue-50 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-40"
              >
                Cotizar
              </button>
            </div>

            <button
              type="button"
              disabled={cart.length === 0}
              onClick={() => {
                if (!activeSession) {
                  setOpenCashPrompt(true);
                } else {
                  setCheckoutOpen(true);
                }
              }}
              className="w-full rounded-lg bg-emerald-600 py-3 text-base font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500"
            >
              {activeSession ? (
                <>
                  Cobrar <span className="ml-1.5 text-xs font-normal opacity-85">F12</span>
                </>
              ) : (
                "Abrir caja para cobrar"
              )}
            </button>
          </div>
        </section>
      </div>

      {checkoutOpen && (
        <CheckoutModal
          items={cart}
          totalCents={totalCents}
          defaultReceiptMode={settings.auto_print_sale === "true" ? "physical" : "none"}
          onClose={() => {
            setCheckoutOpen(false);
            focusSearch();
          }}
          onCompleted={handleSaleCompleted}
        />
      )}

      {openCashPrompt && (
        <OpenCashModal
          onOpened={(session) => {
            setActiveSession(session);
            setOpenCashPrompt(false);
            setNotice({
              kind: "success",
              text: `Caja abierta (Turno #${session.id}) · Fondo inicial: ${formatCurrency(session.opening_amount)}`,
            });
            focusSearch();
          }}
          onDismiss={() => setOpenCashPrompt(false)}
        />
      )}

      {previewSale && (
        <TicketPreviewModal
          saleId={previewSale.id}
          folio={previewSale.folio}
          onClose={() => {
            setPreviewSale(null);
            focusSearch();
          }}
        />
      )}

      {pdfShare && (
        <PdfShareModal
          folio={pdfShare.folio}
          storeName={pdfShare.storeName}
          filePath={pdfShare.filePath}
          copiedToClipboard={pdfShare.copiedToClipboard}
          clipboardError={pdfShare.clipboardError}
          initialPhone={pdfShare.initialPhone}
          title={pdfShare.title}
          customMessage={pdfShare.customMessage}
          onClose={() => {
            setPdfShare(null);
            focusSearch();
          }}
        />
      )}

      {heldModalOpen && (
        <HeldCartsModal
          carts={heldCarts}
          onClose={() => {
            setHeldModalOpen(false);
            focusSearch();
          }}
          onResume={(held) => void handleResumeHeldCart(held)}
          onShareQuotePdf={(quote) => void shareQuoteAsPdf(quote)}
          onDelete={(id) => void handleDeleteHeldCart(id)}
        />
      )}

      {quoteModalOpen && (
        <SaveQuoteModal
          items={cart}
          totalCents={totalCents}
          onClose={() => {
            setQuoteModalOpen(false);
            focusSearch();
          }}
          onSaved={(quote, sharePdf) => {
            setQuoteModalOpen(false);
            setCart([]);
            setQuery("");
            setSuggestions([]);
            loadHeldCarts();
            setNotice({
              kind: "success",
              text: `Cotización ${quote.folio} guardada sin afectar inventario.`,
            });
            if (sharePdf) {
              void shareQuoteAsPdf(quote);
            } else {
              focusSearch();
            }
          }}
        />
      )}
    </div>
  );
}
