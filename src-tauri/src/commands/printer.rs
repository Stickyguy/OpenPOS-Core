use crate::commands::cash::compute_cash_session_summary;
use crate::commands::sales::get_sale_by_id;
use crate::commands::DbState;
use crate::printer::escpos::ESC_OPEN_DRAWER;
use crate::printer::spooler::{list_system_printers, send_raw_bytes};
use crate::printer::templates::{
    build_cash_cut_ticket, build_sale_ticket, build_test_ticket, StoreSettings,
};
use rusqlite::{params, Connection};
use std::collections::HashMap;
use tauri::State;

const ALLOWED_SETTINGS_KEYS: [&str; 8] = [
    "store_name",
    "store_address",
    "store_phone",
    "ticket_footer",
    "printer_name",
    "paper_width",
    "auto_print_sale",
    "open_drawer_on_cash",
];

pub(crate) fn query_settings(conn: &Connection) -> Result<HashMap<String, String>, String> {
    let mut stmt = conn
        .prepare("SELECT key, value FROM settings")
        .map_err(|e| format!("Error preparando consulta de configuración: {e}"))?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| format!("Error leyendo configuración: {e}"))?;

    let mut map = HashMap::new();
    for pair in rows {
        let (k, v) = pair.map_err(|e| format!("Error mapeando configuración: {e}"))?;
        map.insert(k, v);
    }
    Ok(map)
}

pub(crate) fn upsert_settings(
    conn: &mut Connection,
    settings_map: HashMap<String, String>,
) -> Result<HashMap<String, String>, String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("Error iniciando transacción de configuración: {e}"))?;

    for (key, raw_val) in settings_map {
        if !ALLOWED_SETTINGS_KEYS.contains(&key.as_str()) {
            continue;
        }
        let val = raw_val.trim().to_string();
        match key.as_str() {
            "paper_width" if val != "58" && val != "80" => {
                return Err("El ancho de papel debe ser 58 u 80 mm".into());
            }
            "auto_print_sale" | "open_drawer_on_cash" if val != "true" && val != "false" => {
                return Err(format!("Valor booleano inválido para {key}"));
            }
            _ => {}
        }

        tx.execute(
            "INSERT INTO settings (key, value, updated_at)
             VALUES (?1, ?2, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')",
            params![key, val],
        )
        .map_err(|e| format!("Error guardando configuración '{key}': {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("Error confirmando configuración: {e}"))?;

    query_settings(conn)
}

#[tauri::command]
pub fn get_settings(state: State<'_, DbState>) -> Result<HashMap<String, String>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_settings(&conn)
}

#[tauri::command]
pub fn save_settings(
    state: State<'_, DbState>,
    settings_map: HashMap<String, String>,
) -> Result<HashMap<String, String>, String> {
    let mut conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    upsert_settings(&mut conn, settings_map)
}

#[tauri::command]
pub fn list_printers() -> Result<Vec<String>, String> {
    list_system_printers()
}

#[tauri::command]
pub fn print_test_ticket(
    state: State<'_, DbState>,
    printer_name: String,
    paper_width: u8,
) -> Result<(), String> {
    let settings = {
        let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
        StoreSettings::from_map(&query_settings(&conn)?)
    };
    let width = if paper_width >= 80 { 80 } else { 58 };
    let rendered = build_test_ticket(&settings, width);
    send_raw_bytes(&printer_name, &rendered.raw)
}

#[tauri::command]
pub fn print_sale_ticket(state: State<'_, DbState>, sale_id: i64) -> Result<(), String> {
    // Release the SQLite mutex before talking to the Windows Spooler.
    let (settings, sale) = {
        let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
        let settings = StoreSettings::from_map(&query_settings(&conn)?);
        let sale = get_sale_by_id(&conn, sale_id)?;
        (settings, sale)
    };

    let include_drawer = settings.open_drawer_on_cash && sale.payment_method == "CASH";
    let rendered = build_sale_ticket(&settings, &sale, include_drawer);
    send_raw_bytes(&settings.printer_name, &rendered.raw)
}

#[tauri::command]
pub fn print_cash_cut_ticket(state: State<'_, DbState>, session_id: i64) -> Result<(), String> {
    let (settings, summary) = {
        let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
        let settings = StoreSettings::from_map(&query_settings(&conn)?);
        let summary = compute_cash_session_summary(&conn, session_id)?;
        (settings, summary)
    };

    let rendered = build_cash_cut_ticket(&settings, &summary);
    send_raw_bytes(&settings.printer_name, &rendered.raw)
}

#[tauri::command]
pub fn open_cash_drawer(state: State<'_, DbState>) -> Result<(), String> {
    let printer_name = {
        let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
        StoreSettings::from_map(&query_settings(&conn)?).printer_name
    };
    send_raw_bytes(&printer_name, ESC_OPEN_DRAWER)
}

#[tauri::command]
pub fn preview_sale_ticket(state: State<'_, DbState>, sale_id: i64) -> Result<String, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    let settings = StoreSettings::from_map(&query_settings(&conn)?);
    let sale = get_sale_by_id(&conn, sale_id)?;
    let rendered = build_sale_ticket(&settings, &sale, false);
    Ok(rendered.preview)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::cash::{finalize_cash_session, insert_cash_session};
    use crate::commands::insert_product;
    use crate::commands::sales::process_sale;
    use crate::db::configure_and_migrate;
    use crate::models::{CreateSalePayload, ProductPayload, SaleItemInput};

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        configure_and_migrate(&conn).expect("migrate");
        conn
    }

    #[test]
    fn settings_defaults_and_templates_respect_width_and_drawer_pulse() {
        let mut conn = test_conn();
        let defaults = query_settings(&conn).unwrap();
        assert_eq!(defaults.get("store_name").map(String::as_str), Some("Mi Papelería"));
        assert_eq!(defaults.get("paper_width").map(String::as_str), Some("58"));
        assert_eq!(defaults.get("open_drawer_on_cash").map(String::as_str), Some("true"));

        let mut updates = HashMap::new();
        updates.insert("store_name".into(), "Papelería El Lápiz".into());
        updates.insert("paper_width".into(), "80".into());
        let saved = upsert_settings(&mut conn, updates).unwrap();
        let settings = StoreSettings::from_map(&saved);
        assert_eq!(settings.paper_width, 80);

        let session = insert_cash_session(&mut conn, 10_000, None).unwrap();
        let prod = insert_product(
            &mut conn,
            ProductPayload {
                barcode: Some("123".into()),
                sku: String::new(),
                name: "Cuaderno profesional español ñandú".into(),
                category_id: Some(1),
                cost_price: 1000,
                sale_price: 2500,
                wholesale_min_qty: None,
                wholesale_price: None,
                stock: Some(5.0),
                min_stock: 1.0,
                is_service: false,
            },
        )
        .unwrap();

        let sale = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![SaleItemInput {
                    product_id: prod.id,
                    quantity: 2.0,
                }],
                payment_method: "CASH".into(),
                amount_paid: 10_000,
            },
        )
        .unwrap();

        let ticket = build_sale_ticket(&settings, &sale, true);
        assert!(ticket.raw.windows(5).any(|w| w == ESC_OPEN_DRAWER));
        assert!(ticket.preview.contains("V-000001"));
        for line in ticket.preview.lines() {
            assert!(line.chars().count() <= 48);
        }

        finalize_cash_session(&mut conn, session.id, 15_000, Some("Todo ok".into())).unwrap();
        let summary = compute_cash_session_summary(&conn, session.id).unwrap();
        let cut_ticket = build_cash_cut_ticket(&settings, &summary);
        assert!(cut_ticket.preview.contains("CORTE DE CAJA"));
        for line in cut_ticket.preview.lines() {
            assert!(line.chars().count() <= 48);
        }
    }
}
