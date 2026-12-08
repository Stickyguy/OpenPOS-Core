use crate::commands::{map_product_row, DbState, PRODUCT_SELECT};
use crate::models::{CashSession, CashSessionSummary, Product};
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use tauri::State;

fn map_cash_session(row: &Row) -> rusqlite::Result<CashSession> {
    Ok(CashSession {
        id: row.get(0)?,
        opened_at: row.get(1)?,
        closed_at: row.get(2)?,
        opening_amount: row.get(3)?,
        expected_cash: row.get(4)?,
        counted_cash: row.get(5)?,
        difference: row.get(6)?,
        status: row.get(7)?,
        notes: row.get(8)?,
    })
}

const CASH_SESSION_SELECT: &str = "
    SELECT id, opened_at, closed_at, opening_amount, expected_cash, counted_cash, difference, status, notes
    FROM cash_sessions
";

fn normalize_notes(notes: Option<String>) -> Option<String> {
    notes.and_then(|s| {
        let trimmed = s.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

fn get_cash_session_by_id(conn: &Connection, id: i64) -> Result<CashSession, String> {
    let sql = format!("{CASH_SESSION_SELECT} WHERE id = ?1");
    conn.query_row(&sql, params![id], map_cash_session)
        .optional()
        .map_err(|e| format!("Error consultando sesión de caja: {e}"))?
        .ok_or_else(|| format!("Sesión de caja #{id} no encontrada"))
}

pub(crate) fn query_active_cash_session(conn: &Connection) -> Result<Option<CashSession>, String> {
    let sql = format!("{CASH_SESSION_SELECT} WHERE status = 'OPEN' ORDER BY id DESC LIMIT 1");
    conn.query_row(&sql, [], map_cash_session)
        .optional()
        .map_err(|e| format!("Error consultando caja abierta: {e}"))
}

pub(crate) fn insert_cash_session(
    conn: &mut Connection,
    opening_amount: i64,
    notes: Option<String>,
) -> Result<CashSession, String> {
    if opening_amount < 0 {
        return Err("El fondo inicial no puede ser negativo".into());
    }

    let clean_notes = normalize_notes(notes);
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Error iniciando transacción de apertura: {e}"))?;

    let existing: Option<i64> = tx
        .query_row(
            "SELECT id FROM cash_sessions WHERE status = 'OPEN' LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("Error verificando caja activa: {e}"))?;

    if existing.is_some() {
        return Err("Ya existe una sesión de caja abierta. Ciérrala antes de abrir otra.".into());
    }

    tx.execute(
        "INSERT INTO cash_sessions (opening_amount, status, notes) VALUES (?1, 'OPEN', ?2)",
        params![opening_amount, clean_notes],
    )
    .map_err(|e| format!("Error abriendo caja: {e}"))?;

    let id = tx.last_insert_rowid();
    tx.commit()
        .map_err(|e| format!("Error confirmando apertura de caja: {e}"))?;

    get_cash_session_by_id(conn, id)
}

pub(crate) fn compute_cash_session_summary(
    conn: &Connection,
    session_id: i64,
) -> Result<CashSessionSummary, String> {
    let session = get_cash_session_by_id(conn, session_id)?;

    let (
        cash_sales,
        card_sales,
        transfer_sales,
        other_sales,
        completed_count,
        cancelled_count,
        cancelled_total,
    ): (i64, i64, i64, i64, i64, i64, i64) = conn
        .query_row(
            "SELECT
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND payment_method = 'CASH' THEN total ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND payment_method = 'CARD' THEN total ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND payment_method = 'TRANSFER' THEN total ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND payment_method = 'OTHER' THEN total ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN status = 'CANCELLED' THEN total ELSE 0 END), 0)
             FROM sales
             WHERE cash_session_id = ?1",
            params![session_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .map_err(|e| format!("Error calculando resumen de caja: {e}"))?;

    let total_sales = cash_sales + card_sales + transfer_sales + other_sales;
    let expected_cash = session.opening_amount + cash_sales;

    Ok(CashSessionSummary {
        session,
        cash_sales,
        card_sales,
        transfer_sales,
        other_sales,
        total_sales,
        completed_count,
        cancelled_count,
        cancelled_total,
        expected_cash,
    })
}

pub(crate) fn finalize_cash_session(
    conn: &mut Connection,
    session_id: i64,
    counted_cash: i64,
    notes: Option<String>,
) -> Result<CashSession, String> {
    if counted_cash < 0 {
        return Err("El efectivo contado no puede ser negativo".into());
    }

    let closing_notes = normalize_notes(notes);
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Error iniciando transacción de cierre: {e}"))?;

    let row: Option<(i64, String, Option<String>)> = tx
        .query_row(
            "SELECT opening_amount, status, notes FROM cash_sessions WHERE id = ?1",
            params![session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| format!("Error leyendo sesión de caja: {e}"))?;

    let (opening_amount, status, existing_notes) =
        row.ok_or_else(|| format!("Sesión de caja #{session_id} no encontrada"))?;

    if status != "OPEN" {
        return Err("Esta sesión de caja ya fue cerrada".into());
    }

    let cash_sales: i64 = tx
        .query_row(
            "SELECT COALESCE(SUM(total), 0)
             FROM sales
             WHERE cash_session_id = ?1 AND status = 'COMPLETED' AND payment_method = 'CASH'",
            params![session_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Error calculando efectivo esperado: {e}"))?;

    let expected_cash = opening_amount + cash_sales;
    let difference = counted_cash - expected_cash;
    let merged_notes = match (existing_notes, closing_notes) {
        (Some(a), Some(b)) => Some(format!("{a} | {b}")),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    };

    tx.execute(
        "UPDATE cash_sessions
         SET closed_at = datetime('now'),
             expected_cash = ?1,
             counted_cash = ?2,
             difference = ?3,
             status = 'CLOSED',
             notes = ?4
         WHERE id = ?5",
        params![expected_cash, counted_cash, difference, merged_notes, session_id],
    )
    .map_err(|e| format!("Error cerrando sesión de caja: {e}"))?;

    tx.commit()
        .map_err(|e| format!("Error confirmando corte de caja: {e}"))?;

    get_cash_session_by_id(conn, session_id)
}

pub(crate) fn query_closed_cash_sessions(
    conn: &Connection,
    limit: Option<i64>,
) -> Result<Vec<CashSession>, String> {
    let lim = limit.unwrap_or(50).clamp(1, 500);
    let sql = format!("{CASH_SESSION_SELECT} WHERE status = 'CLOSED' ORDER BY id DESC LIMIT ?1");
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Error preparando historial de cortes: {e}"))?;
    let rows = stmt
        .query_map(params![lim], map_cash_session)
        .map_err(|e| format!("Error consultando historial de cortes: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error leyendo historial de cortes: {e}"))
}

pub(crate) fn query_low_stock_products(conn: &Connection) -> Result<Vec<Product>, String> {
    let sql = format!(
        "{PRODUCT_SELECT}
         WHERE p.is_active = 1 AND p.is_service = 0 AND p.stock <= p.min_stock
         ORDER BY (p.stock - p.min_stock) ASC, p.stock ASC, p.name COLLATE NOCASE ASC"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Error preparando consulta de resurtido: {e}"))?;
    let rows = stmt
        .query_map([], map_product_row)
        .map_err(|e| format!("Error consultando productos con stock bajo: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error leyendo productos con stock bajo: {e}"))
}

#[tauri::command]
pub fn get_active_cash_session(state: State<'_, DbState>) -> Result<Option<CashSession>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_active_cash_session(&conn)
}

#[tauri::command]
pub fn open_cash_session(
    state: State<'_, DbState>,
    opening_amount: i64,
    notes: Option<String>,
) -> Result<CashSession, String> {
    let mut conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    insert_cash_session(&mut conn, opening_amount, notes)
}

#[tauri::command]
pub fn get_cash_session_summary(
    state: State<'_, DbState>,
    session_id: i64,
) -> Result<CashSessionSummary, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    compute_cash_session_summary(&conn, session_id)
}

#[tauri::command]
pub fn close_cash_session(
    state: State<'_, DbState>,
    session_id: i64,
    counted_cash: i64,
    notes: Option<String>,
) -> Result<CashSession, String> {
    let mut conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    finalize_cash_session(&mut conn, session_id, counted_cash, notes)
}

#[tauri::command]
pub fn get_closed_cash_sessions(
    state: State<'_, DbState>,
    limit: Option<i64>,
) -> Result<Vec<CashSession>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_closed_cash_sessions(&conn, limit)
}

#[tauri::command]
pub fn get_low_stock_products(state: State<'_, DbState>) -> Result<Vec<Product>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_low_stock_products(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::insert_product;
    use crate::commands::sales::{process_sale, revoke_sale};
    use crate::db::configure_and_migrate;
    use crate::models::{CreateSalePayload, ProductPayload, SaleItemInput};

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        configure_and_migrate(&conn).expect("migrate");
        conn
    }

    fn mk_product(conn: &mut Connection, name: &str, price: i64, stock: f64, min_stock: f64, is_service: bool) -> Product {
        insert_product(
            conn,
            ProductPayload {
                barcode: None,
                sku: String::new(),
                name: name.into(),
                category_id: Some(1),
                cost_price: price / 2,
                sale_price: price,
                wholesale_min_qty: None,
                wholesale_price: None,
                stock: Some(stock),
                min_stock,
                is_service,
            },
        )
        .unwrap()
    }

    #[test]
    fn cash_session_lifecycle_and_cancelled_sale_exclusion() {
        let mut conn = test_conn();
        let item = mk_product(&mut conn, "Carpeta", 1500, 10.0, 2.0, false);

        // Cannot sell without an open cash session.
        let blocked = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![SaleItemInput { product_id: item.id, quantity: 1.0 }],
                payment_method: "CASH".into(),
                amount_paid: 2000,
            },
        );
        assert!(blocked.is_err());

        // Open cash session with $500.00 (50000 cents).
        let session = insert_cash_session(&mut conn, 50_000, Some("Turno mañana".into())).unwrap();
        assert_eq!(session.status, "OPEN");

        // Second open session must fail.
        assert!(insert_cash_session(&mut conn, 10_000, None).is_err());

        // Cash sale $30.00 + Card sale $15.00 + Cancelled Cash sale $15.00.
        let _s1 = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![SaleItemInput { product_id: item.id, quantity: 2.0 }],
                payment_method: "CASH".into(),
                amount_paid: 5000,
            },
        )
        .unwrap();
        let _s2 = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![SaleItemInput { product_id: item.id, quantity: 1.0 }],
                payment_method: "CARD".into(),
                amount_paid: 1500,
            },
        )
        .unwrap();
        let s3 = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![SaleItemInput { product_id: item.id, quantity: 1.0 }],
                payment_method: "CASH".into(),
                amount_paid: 2000,
            },
        )
        .unwrap();

        revoke_sale(&mut conn, s3.id, "Cliente cambió de opinión").unwrap();

        let summary = compute_cash_session_summary(&conn, session.id).unwrap();
        assert_eq!(summary.cash_sales, 3000);
        assert_eq!(summary.card_sales, 1500);
        assert_eq!(summary.completed_count, 2);
        assert_eq!(summary.cancelled_count, 1);
        assert_eq!(summary.cancelled_total, 1500);
        assert_eq!(summary.expected_cash, 53_000);

        // Close with $525.00 counted -> -$5.00 (-500 cents) difference.
        let closed = finalize_cash_session(&mut conn, session.id, 52_500, Some("Faltan $5".into())).unwrap();
        assert_eq!(closed.status, "CLOSED");
        assert_eq!(closed.expected_cash, Some(53_000));
        assert_eq!(closed.counted_cash, Some(52_500));
        assert_eq!(closed.difference, Some(-500));
        assert!(query_active_cash_session(&conn).unwrap().is_none());
        assert_eq!(query_closed_cash_sessions(&conn, None).unwrap().len(), 1);
    }

    #[test]
    fn low_stock_excludes_services_and_sorts_most_critical_first() {
        let mut conn = test_conn();
        let _ok = mk_product(&mut conn, "Suficiente", 1000, 10.0, 5.0, false);
        let _svc = mk_product(&mut conn, "Copia", 100, 0.0, 0.0, true);
        let edge = mk_product(&mut conn, "En mínimo", 1000, 5.0, 5.0, false);
        let critical = mk_product(&mut conn, "Agotado", 1000, 0.0, 12.0, false);

        let low = query_low_stock_products(&conn).unwrap();
        assert_eq!(low.len(), 2);
        assert_eq!(low[0].id, critical.id);
        assert_eq!(low[1].id, edge.id);
    }
}
