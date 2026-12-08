import { jsPDF } from "jspdf";
import { formatCurrency, formatStock } from "../types/inventory";
import { formatLocalDateTime } from "../types/cash";
import { PAYMENT_METHOD_LABELS, Sale, SaleItem } from "../types/sales";
import { HeldCart, HeldCartItem } from "../types/heldCarts";
import { AppSettings } from "../types/settings";

const PAGE_WIDTH_MM = 80;
const MARGIN_X_MM = 5;
const CONTENT_WIDTH_MM = PAGE_WIDTH_MM - MARGIN_X_MM * 2;

function safeWinAnsi(text: string): string {
  return text
    .replace(/[\u2014\u2013]/g, "-")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");
}

function drawReceiptContent(
  doc: jsPDF,
  settings: AppSettings,
  sale: Sale,
  items: SaleItem[],
): number {
  let y = 7;
  const centerX = PAGE_WIDTH_MM / 2;
  const rightX = PAGE_WIDTH_MM - MARGIN_X_MM;

  const drawRule = (double = false) => {
    doc.setLineWidth(double ? 0.35 : 0.2);
    doc.setDrawColor(60);
    doc.line(MARGIN_X_MM, y, rightX, y);
    if (double) {
      doc.line(MARGIN_X_MM, y + 0.8, rightX, y + 0.8);
      y += 3.6;
    } else {
      y += 3.0;
    }
  };

  // Store header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  const storeName = safeWinAnsi(settings.store_name.trim() || "Mi Papelería");
  const nameLines = doc.splitTextToSize(storeName, CONTENT_WIDTH_MM) as string[];
  for (const line of nameLines) {
    doc.text(line, centerX, y, { align: "center" });
    y += 4.8;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  if (settings.store_address.trim()) {
    const addrLines = doc.splitTextToSize(
      safeWinAnsi(settings.store_address.trim()),
      CONTENT_WIDTH_MM,
    ) as string[];
    for (const line of addrLines) {
      doc.text(line, centerX, y, { align: "center" });
      y += 3.6;
    }
  }
  if (settings.store_phone.trim()) {
    doc.text(safeWinAnsi(`Tel: ${settings.store_phone.trim()}`), centerX, y, {
      align: "center",
    });
    y += 3.8;
  }

  y += 0.8;
  drawRule(true);

  if (sale.status === "CANCELLED") {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text("*** VENTA CANCELADA ***", centerX, y, { align: "center" });
    y += 4.2;
    drawRule(false);
  }

  // Sale metadata
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text(`Folio: ${sale.folio}`, MARGIN_X_MM, y);
  doc.setFont("courier", "normal");
  const payLabel = PAYMENT_METHOD_LABELS[sale.payment_method] ?? sale.payment_method;
  doc.text(safeWinAnsi(payLabel), rightX, y, { align: "right" });
  y += 3.8;

  doc.text(`Fecha: ${formatLocalDateTime(sale.created_at)}`, MARGIN_X_MM, y);
  y += 3.4;

  drawRule(false);

  // Column header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("ARTÍCULO / CANT.", MARGIN_X_MM, y);
  doc.text("IMPORTE", rightX, y, { align: "right" });
  y += 3.2;
  drawRule(false);

  // Line items
  for (const item of items) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const prodLines = doc.splitTextToSize(
      safeWinAnsi(item.product_name_snapshot),
      CONTENT_WIDTH_MM,
    ) as string[];
    for (const line of prodLines) {
      doc.text(line, MARGIN_X_MM, y);
      y += 3.6;
    }

    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    const qtyDetail = `  ${formatStock(item.quantity)} x ${formatCurrency(item.unit_price)}`;
    doc.text(qtyDetail, MARGIN_X_MM, y);
    doc.setFont("courier", "bold");
    doc.text(formatCurrency(item.subtotal), rightX, y, { align: "right" });
    y += 4.2;
  }

  drawRule(false);

  // Totals
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("TOTAL", MARGIN_X_MM, y + 0.6);
  doc.setFont("courier", "bold");
  doc.text(formatCurrency(sale.total), rightX, y + 0.6, { align: "right" });
  y += 5.4;

  if (sale.payment_method === "CASH") {
    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    doc.text("RECIBIDO:", MARGIN_X_MM, y);
    doc.text(formatCurrency(sale.amount_paid), rightX, y, { align: "right" });
    y += 3.8;

    doc.setFont("courier", "bold");
    doc.text("CAMBIO:", MARGIN_X_MM, y);
    doc.text(formatCurrency(sale.change_given), rightX, y, { align: "right" });
    y += 4.2;
  }

  if (settings.ticket_footer.trim()) {
    drawRule(true);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const footerLines = doc.splitTextToSize(
      safeWinAnsi(settings.ticket_footer.trim()),
      CONTENT_WIDTH_MM,
    ) as string[];
    for (const line of footerLines) {
      doc.text(line, centerX, y, { align: "center" });
      y += 3.8;
    }
  }

  return y;
}

export function generateSaleTicketPdf(
  settings: AppSettings,
  sale: Sale,
  items: SaleItem[] = sale.items,
): Uint8Array {
  // Pass 1: measure exact dynamic height so no text clips and no paper space is wasted.
  const measureDoc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [PAGE_WIDTH_MM, 300],
  });
  const contentBottomY = drawReceiptContent(measureDoc, settings, sale, items);
  const dynamicHeight = Math.max(55, Math.ceil(contentBottomY + 6));

  // Pass 2: render onto the exact 80mm x dynamicHeight thermal canvas.
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [PAGE_WIDTH_MM, dynamicHeight],
  });
  drawReceiptContent(doc, settings, sale, items);

  return new Uint8Array(doc.output("arraybuffer"));
}

export function buildWhatsAppTicketMessage(folio: string, storeName: string): string {
  const cleanStore = storeName.trim() || "nuestra papelería";
  return `Hola, te comparto tu ticket de compra ${folio} de ${cleanStore}.`;
}

export function buildWhatsAppQuoteMessage(
  folio: string,
  storeName: string,
  customerName?: string | null,
): string {
  const cleanStore = storeName.trim() || "nuestra papelería";
  const greeting = customerName?.trim() ? `Hola ${customerName.trim()}` : "Hola";
  return `${greeting}, te comparto la cotización ${folio} de ${cleanStore}.`;
}

function drawQuoteContent(
  doc: jsPDF,
  settings: AppSettings,
  quote: HeldCart,
  items: HeldCartItem[],
): number {
  let y = 7;
  const centerX = PAGE_WIDTH_MM / 2;
  const rightX = PAGE_WIDTH_MM - MARGIN_X_MM;

  const drawRule = (double = false) => {
    doc.setLineWidth(double ? 0.35 : 0.2);
    doc.setDrawColor(60);
    doc.line(MARGIN_X_MM, y, rightX, y);
    if (double) {
      doc.line(MARGIN_X_MM, y + 0.8, rightX, y + 0.8);
      y += 3.6;
    } else {
      y += 3.0;
    }
  };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  const storeName = safeWinAnsi(settings.store_name.trim() || "Mi Papelería");
  for (const line of doc.splitTextToSize(storeName, CONTENT_WIDTH_MM) as string[]) {
    doc.text(line, centerX, y, { align: "center" });
    y += 4.8;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  if (settings.store_address.trim()) {
    for (const line of doc.splitTextToSize(
      safeWinAnsi(settings.store_address.trim()),
      CONTENT_WIDTH_MM,
    ) as string[]) {
      doc.text(line, centerX, y, { align: "center" });
      y += 3.6;
    }
  }
  if (settings.store_phone.trim()) {
    doc.text(safeWinAnsi(`Tel: ${settings.store_phone.trim()}`), centerX, y, {
      align: "center",
    });
    y += 3.8;
  }

  y += 0.8;
  drawRule(true);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("COTIZACIÓN", centerX, y, { align: "center" });
  y += 3.8;
  doc.setFontSize(7.5);
  doc.text("NO ES COMPROBANTE DE PAGO", centerX, y, { align: "center" });
  y += 3.6;
  drawRule(false);

  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text(`Folio: ${quote.folio}`, MARGIN_X_MM, y);
  y += 3.8;

  doc.setFont("courier", "normal");
  doc.text(`Fecha: ${formatLocalDateTime(quote.created_at)}`, MARGIN_X_MM, y);
  y += 3.6;

  if (quote.expires_at) {
    doc.text(`Vigencia: ${formatLocalDateTime(quote.expires_at)}`, MARGIN_X_MM, y);
    y += 3.6;
  }

  if (quote.customer_name?.trim()) {
    doc.setFont("helvetica", "bold");
    for (const line of doc.splitTextToSize(
      safeWinAnsi(`Cliente: ${quote.customer_name.trim()}`),
      CONTENT_WIDTH_MM,
    ) as string[]) {
      doc.text(line, MARGIN_X_MM, y);
      y += 3.6;
    }
  }

  if (quote.notes?.trim()) {
    doc.setFont("helvetica", "normal");
    for (const line of doc.splitTextToSize(
      safeWinAnsi(`Nota: ${quote.notes.trim()}`),
      CONTENT_WIDTH_MM,
    ) as string[]) {
      doc.text(line, MARGIN_X_MM, y);
      y += 3.5;
    }
  }

  y += 0.5;
  drawRule(false);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("ARTÍCULO / CANT.", MARGIN_X_MM, y);
  doc.text("IMPORTE", rightX, y, { align: "right" });
  y += 3.2;
  drawRule(false);

  for (const item of items) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const label = item.is_wholesale
      ? `${item.product_name_snapshot} [Mayoreo]`
      : item.product_name_snapshot;
    for (const line of doc.splitTextToSize(safeWinAnsi(label), CONTENT_WIDTH_MM) as string[]) {
      doc.text(line, MARGIN_X_MM, y);
      y += 3.6;
    }

    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    doc.text(
      `  ${formatStock(item.quantity)} x ${formatCurrency(item.unit_price)}`,
      MARGIN_X_MM,
      y,
    );
    doc.setFont("courier", "bold");
    doc.text(formatCurrency(item.subtotal), rightX, y, { align: "right" });
    y += 4.2;
  }

  drawRule(false);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("TOTAL", MARGIN_X_MM, y + 0.6);
  doc.setFont("courier", "bold");
  doc.text(formatCurrency(quote.total), rightX, y + 0.6, { align: "right" });
  y += 5.4;

  drawRule(true);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.text("Precios sujetos a cambio sin previo aviso.", centerX, y, { align: "center" });
  y += 3.6;

  if (settings.ticket_footer.trim()) {
    doc.setFontSize(8.5);
    for (const line of doc.splitTextToSize(
      safeWinAnsi(settings.ticket_footer.trim()),
      CONTENT_WIDTH_MM,
    ) as string[]) {
      doc.text(line, centerX, y, { align: "center" });
      y += 3.8;
    }
  }

  return y;
}

export function generateQuotePdf(
  settings: AppSettings,
  quote: HeldCart,
  items: HeldCartItem[] = quote.items,
): Uint8Array {
  const measureDoc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [PAGE_WIDTH_MM, 300],
  });
  const bottomY = drawQuoteContent(measureDoc, settings, quote, items);
  const dynamicHeight = Math.max(65, Math.ceil(bottomY + 6));

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: [PAGE_WIDTH_MM, dynamicHeight],
  });
  drawQuoteContent(doc, settings, quote, items);

  return new Uint8Array(doc.output("arraybuffer"));
}
