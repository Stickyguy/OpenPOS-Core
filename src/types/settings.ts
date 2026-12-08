export interface AppSettings {
  store_name: string;
  store_address: string;
  store_phone: string;
  ticket_footer: string;
  printer_name: string;
  paper_width: "58" | "80";
  auto_print_sale: "true" | "false";
  open_drawer_on_cash: "true" | "false";
}

export const DEFAULT_SETTINGS: AppSettings = {
  store_name: "Mi Papelería",
  store_address: "",
  store_phone: "",
  ticket_footer: "¡Gracias por su compra!",
  printer_name: "",
  paper_width: "58",
  auto_print_sale: "false",
  open_drawer_on_cash: "true",
};

export function normalizeSettings(raw: Record<string, string>): AppSettings {
  return {
    store_name: raw.store_name ?? DEFAULT_SETTINGS.store_name,
    store_address: raw.store_address ?? "",
    store_phone: raw.store_phone ?? "",
    ticket_footer: raw.ticket_footer ?? DEFAULT_SETTINGS.ticket_footer,
    printer_name: raw.printer_name ?? "",
    paper_width: raw.paper_width === "80" ? "80" : "58",
    auto_print_sale: raw.auto_print_sale === "true" ? "true" : "false",
    open_drawer_on_cash: raw.open_drawer_on_cash === "false" ? "false" : "true",
  };
}
