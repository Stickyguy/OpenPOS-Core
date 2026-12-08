use crate::models::{CashSessionSummary, Sale};
use crate::printer::escpos::{RenderedTicket, TicketBuilder};
use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct StoreSettings {
    pub store_name: String,
    pub store_address: String,
    pub store_phone: String,
    pub ticket_footer: String,
    pub printer_name: String,
    pub paper_width: u8,
    pub auto_print_sale: bool,
    pub open_drawer_on_cash: bool,
}

impl StoreSettings {
    pub fn from_map(map: &HashMap<String, String>) -> Self {
        let get = |k: &str, default: &str| {
            map.get(k)
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| default.to_string())
        };
        let paper_width = match get("paper_width", "58").as_str() {
            "80" => 80,
            _ => 58,
        };
        Self {
            store_name: {
                let name = get("store_name", "Mi Papelería");
                if name.is_empty() {
                    "Mi Papelería".to_string()
                } else {
                    name
                }
            },
            store_address: get("store_address", ""),
            store_phone: get("store_phone", ""),
            ticket_footer: get("ticket_footer", "¡Gracias por su compra!"),
            printer_name: get("printer_name", ""),
            paper_width,
            auto_print_sale: get("auto_print_sale", "false") == "true",
            open_drawer_on_cash: get("open_drawer_on_cash", "true") == "true",
        }
    }
}

fn fmt_money(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    format!("{sign}${}.{:02}", abs / 100, abs % 100)
}

fn fmt_qty(qty: f64) -> String {
    if (qty - qty.round()).abs() < 1e-6 {
        format!("{}", qty.round() as i64)
    } else {
        let s = format!("{qty:.2}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

fn payment_label(method: &str) -> &'static str {
    match method {
        "CASH" => "Efectivo",
        "CARD" => "Tarjeta",
        "TRANSFER" => "Transferencia",
        _ => "Otro",
    }
}

fn emit_store_header(tb: &mut TicketBuilder, settings: &StoreSettings) {
    tb.wrapped_center(&settings.store_name, true);
    if !settings.store_address.is_empty() {
        tb.wrapped_center(&settings.store_address, false);
    }
    if !settings.store_phone.is_empty() {
        tb.line_center(&format!("Tel: {}", settings.store_phone), false);
    }
}

pub fn build_sale_ticket(
    settings: &StoreSettings,
    sale: &Sale,
    include_drawer_pulse: bool,
) -> RenderedTicket {
    let mut tb = TicketBuilder::new(settings.paper_width);

    emit_store_header(&mut tb, settings);
    tb.separator('=');

    if sale.status == "CANCELLED" {
        tb.line_center("*** VENTA CANCELADA ***", true);
        tb.separator('-');
    }

    tb.row_lr(&format!("Folio: {}", sale.folio), payment_label(&sale.payment_method), false);
    tb.line_left(&format!("Fecha: {}", sale.created_at), false);
    tb.separator('-');

    for item in &sale.items {
        tb.line_left(&item.product_name_snapshot, false);
        let qty_line = format!("  {} x {}", fmt_qty(item.quantity), fmt_money(item.unit_price));
        tb.row_lr(&qty_line, &fmt_money(item.subtotal), false);
    }

    tb.separator('-');
    tb.row_lr("TOTAL", &fmt_money(sale.total), true);
    if sale.payment_method == "CASH" {
        tb.row_lr("PAGO", &fmt_money(sale.amount_paid), false);
        tb.row_lr("CAMBIO", &fmt_money(sale.change_given), false);
    }

    if !settings.ticket_footer.is_empty() {
        tb.separator('=');
        tb.wrapped_center(&settings.ticket_footer, false);
    }

    tb.cut();
    if include_drawer_pulse {
        tb.open_drawer();
    }

    tb.finish()
}

pub fn build_cash_cut_ticket(
    settings: &StoreSettings,
    summary: &CashSessionSummary,
) -> RenderedTicket {
    let mut tb = TicketBuilder::new(settings.paper_width);

    emit_store_header(&mut tb, settings);
    tb.separator('=');
    tb.line_center("CORTE DE CAJA", true);
    tb.row_lr(
        &format!("Turno #{}", summary.session.id),
        if summary.session.status == "CLOSED" {
            "CERRADO"
        } else {
            "PARCIAL"
        },
        false,
    );
    tb.line_left(&format!("Apertura: {}", summary.session.opened_at), false);
    if let Some(ref closed_at) = summary.session.closed_at {
        tb.line_left(&format!("Cierre:   {closed_at}"), false);
    }

    tb.separator('-');
    tb.row_lr("Fondo inicial", &fmt_money(summary.session.opening_amount), false);
    tb.row_lr("Ventas Efectivo", &fmt_money(summary.cash_sales), false);
    tb.row_lr("Ventas Tarjeta", &fmt_money(summary.card_sales), false);
    tb.row_lr("Ventas Transf.", &fmt_money(summary.transfer_sales), false);
    if summary.other_sales > 0 {
        tb.row_lr("Ventas Otros", &fmt_money(summary.other_sales), false);
    }
    tb.separator('-');
    tb.row_lr("Total ventas", &fmt_money(summary.total_sales), true);
    tb.row_lr("Tickets comp.", &summary.completed_count.to_string(), false);
    if summary.cancelled_count > 0 {
        tb.row_lr(
            &format!("Canceladas ({})", summary.cancelled_count),
            &fmt_money(summary.cancelled_total),
            false,
        );
    }

    tb.separator('-');
    let expected = summary.session.expected_cash.unwrap_or(summary.expected_cash);
    tb.row_lr("Efectivo esperado", &fmt_money(expected), true);
    if let Some(counted) = summary.session.counted_cash {
        tb.row_lr("Efectivo contado", &fmt_money(counted), false);
    }
    if let Some(diff) = summary.session.difference {
        let label = if diff == 0 {
            "Diferencia (OK)"
        } else if diff > 0 {
            "Sobrante"
        } else {
            "Faltante"
        };
        let sign = if diff > 0 { "+" } else { "" };
        tb.row_lr(label, &format!("{sign}{}", fmt_money(diff)), true);
    }

    if let Some(ref notes) = summary.session.notes {
        if !notes.trim().is_empty() {
            tb.separator('-');
            tb.wrapped_left(&format!("Notas: {notes}"), false);
        }
    }

    tb.separator('=');
    tb.cut();
    tb.finish()
}

pub fn build_test_ticket(settings: &StoreSettings, paper_width: u8) -> RenderedTicket {
    let mut tb = TicketBuilder::new(paper_width);
    emit_store_header(&mut tb, settings);
    tb.separator('=');
    tb.line_center("TICKET DE PRUEBA", true);
    tb.row_lr("Ancho papel", &format!("{paper_width} mm ({} cols)", tb.cols()), false);
    tb.separator('-');
    tb.line_left("CP850: áéíóú ÁÉÍÓÚ ñÑ ¿¡", false);
    let ruler: String = (0..tb.cols())
        .map(|i| char::from_digit(((i + 1) % 10) as u32, 10).unwrap())
        .collect();
    tb.line_left(&ruler, false);
    tb.separator('-');
    tb.line_center("Impresion ESC/POS OK", true);
    tb.separator('=');
    tb.cut();
    tb.finish()
}
