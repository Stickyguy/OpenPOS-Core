use crate::commands::{effective_unit_price, map_product_row, round_stock, DbState, PRODUCT_SELECT};
use crate::db::VALID_PAYMENT_METHODS;
use crate::models::{CreateSalePayload, Product, Sale, SaleItem};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use tauri::State;

pub(crate) fn query_product_by_barcode(
    conn: &Connection,
    barcode: &str,
) -> Result<Option<Product>, String> {
    let code = barcode.trim();
    if code.is_empty() {
        return Ok(None);
    }

    let sql = format!("{PRODUCT_SELECT} WHERE p.barcode = ?1 AND p.is_active = 1");
    conn.query_row(&sql, params![code], map_product_row)
        .optional()
        .map_err(|e| format!("Error buscando código de barras: {e}"))
}

pub(crate) fn query_quick_access_products(conn: &Connection) -> Result<Vec<Product>, String> {
    let sql = "
        SELECT
            p.id, p.barcode, p.sku, p.name, p.category_id, c.name,
            p.cost_price, p.sale_price, p.stock, p.min_stock,
            p.is_service, p.is_active, p.created_at, p.updated_at,
            p.wholesale_min_qty, p.wholesale_price
        FROM products p
        LEFT JOIN categories c ON c.id = p.category_id
        LEFT JOIN (
            SELECT product_id, COUNT(*) AS sales_count
            FROM sale_items
            GROUP BY product_id
        ) si ON si.product_id = p.id
        WHERE p.is_active = 1
        ORDER BY
            p.is_service DESC,
            COALESCE(si.sales_count, 0) DESC,
            (p.barcode IS NULL) DESC,
            p.name COLLATE NOCASE ASC
        LIMIT 12
    ";

    let mut stmt = conn
        .prepare(sql)
        .map_err(|e| format!("Error preparando productos de acceso rápido: {e}"))?;
    let rows = stmt
        .query_map([], map_product_row)
        .map_err(|e| format!("Error consultando productos de acceso rápido: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error leyendo productos de acceso rápido: {e}"))
}

fn load_sale_items(conn: &Connection, sale_id: i64) -> Result<Vec<SaleItem>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, sale_id, product_id, product_name_snapshot, quantity, unit_price, subtotal
             FROM sale_items
             WHERE sale_id = ?1
             ORDER BY id ASC",
        )
        .map_err(|e| format!("Error preparando detalle de venta: {e}"))?;

    let rows = stmt
        .query_map(params![sale_id], |r| {
            Ok(SaleItem {
                id: r.get(0)?,
                sale_id: r.get(1)?,
                product_id: r.get(2)?,
                product_name_snapshot: r.get(3)?,
                quantity: r.get(4)?,
                unit_price: r.get(5)?,
                subtotal: r.get(6)?,
            })
        })
        .map_err(|e| format!("Error consultando detalle de venta #{sale_id}: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error leyendo detalle de venta #{sale_id}: {e}"))
}

pub(crate) fn get_sale_by_id(conn: &Connection, sale_id: i64) -> Result<Sale, String> {
    let mut sale = conn
        .query_row(
            "SELECT id, folio, total, payment_method, amount_paid, change_given, status,
                    cash_session_id, cancelled_at, cancellation_reason, created_at
             FROM sales
             WHERE id = ?1",
            params![sale_id],
            |r| {
                Ok(Sale {
                    id: r.get(0)?,
                    folio: r.get(1)?,
                    total: r.get(2)?,
                    payment_method: r.get(3)?,
                    amount_paid: r.get(4)?,
                    change_given: r.get(5)?,
                    status: r.get(6)?,
                    cash_session_id: r.get(7)?,
                    cancelled_at: r.get(8)?,
                    cancellation_reason: r.get(9)?,
                    created_at: r.get(10)?,
                    items: Vec::new(),
                })
            },
        )
        .optional()
        .map_err(|e| format!("Error consultando venta #{sale_id}: {e}"))?
        .ok_or_else(|| format!("Venta #{sale_id} no encontrada"))?;

    sale.items = load_sale_items(conn, sale_id)?;
    Ok(sale)
}

struct PreparedLine {
    product_id: i64,
    name: String,
    quantity: f64,
    unit_price: i64,
    subtotal: i64,
    previous_stock: f64,
    is_service: bool,
}

pub(crate) fn process_sale(
    conn: &mut Connection,
    payload: CreateSalePayload,
) -> Result<Sale, String> {
    if payload.items.is_empty() {
        return Err("El carrito está vacío".into());
    }

    let payment_method = payload.payment_method.trim().to_uppercase();
    if !VALID_PAYMENT_METHODS.contains(&payment_method.as_str()) {
        return Err(format!("Método de pago inválido: {}", payload.payment_method));
    }

    // Aggregate duplicate product IDs while keeping display order so stock checks never race themselves.
    let mut merged: Vec<(i64, f64)> = Vec::with_capacity(payload.items.len());
    for item in payload.items {
        if !item.quantity.is_finite() || item.quantity <= 0.0 {
            return Err("La cantidad de cada producto debe ser mayor a 0".into());
        }
        let qty = round_stock(item.quantity);
        if let Some(existing) = merged.iter_mut().find(|(id, _)| *id == item.product_id) {
            existing.1 = round_stock(existing.1 + qty);
        } else {
            merged.push((item.product_id, qty));
        }
    }

    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Error iniciando transacción de venta: {e}"))?;

    let cash_session_id: i64 = tx
        .query_row(
            "SELECT id FROM cash_sessions WHERE status = 'OPEN' ORDER BY id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("Error verificando sesión de caja abierta: {e}"))?
        .ok_or_else(|| {
            "No hay caja abierta. Abre caja con fondo inicial antes de cobrar.".to_string()
        })?;

    let mut lines: Vec<PreparedLine> = Vec::with_capacity(merged.len());
    let mut total: i64 = 0;

    for (product_id, qty) in merged {
        let row: Option<(String, i64, Option<f64>, Option<i64>, f64, i64, i64)> = tx
            .query_row(
                "SELECT name, sale_price, wholesale_min_qty, wholesale_price, stock, is_service, is_active
                 FROM products
                 WHERE id = ?1",
                params![product_id],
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
            .optional()
            .map_err(|e| format!("Error consultando producto #{product_id}: {e}"))?;

        let (name, sale_price, wholesale_min_qty, wholesale_price, stock, is_service_int, is_active_int) =
            row.ok_or_else(|| format!("Producto #{product_id} no encontrado"))?;

        if is_active_int == 0 {
            return Err(format!("El producto '{name}' está descontinuado"));
        }

        let is_service = is_service_int != 0;
        if !is_service && stock + 1e-9 < qty {
            return Err(format!(
                "Stock insuficiente para '{name}' (disponible: {stock}, solicitado: {qty})"
            ));
        }

        let (unit_price, _is_wholesale) =
            effective_unit_price(sale_price, wholesale_min_qty, wholesale_price, qty);
        let subtotal = (qty * unit_price as f64).round() as i64;
        total = total
            .checked_add(subtotal)
            .ok_or_else(|| "El total de la venta excede el límite permitido".to_string())?;

        lines.push(PreparedLine {
            product_id,
            name,
            quantity: qty,
            unit_price,
            subtotal,
            previous_stock: stock,
            is_service,
        });
    }

    let (amount_paid, change_given) = if payment_method == "CASH" {
        if payload.amount_paid < total {
            return Err("El monto recibido en efectivo es menor al total de la venta".into());
        }
        (payload.amount_paid, payload.amount_paid - total)
    } else {
        (total, 0)
    };

    let next_seq: i64 = tx
        .query_row("SELECT COALESCE(MAX(id), 0) + 1 FROM sales", [], |r| {
            r.get(0)
        })
        .map_err(|e| format!("Error generando folio de venta: {e}"))?;
    let folio = format!("V-{next_seq:06}");

    tx.execute(
        "INSERT INTO sales (folio, total, payment_method, amount_paid, change_given, status, cash_session_id)
         VALUES (?1, ?2, ?3, ?4, ?5, 'COMPLETED', ?6)",
        params![
            folio,
            total,
            payment_method,
            amount_paid,
            change_given,
            cash_session_id
        ],
    )
    .map_err(|e| format!("Error guardando venta: {e}"))?;

    let sale_id = tx.last_insert_rowid();
    let created_at: String = tx
        .query_row(
            "SELECT created_at FROM sales WHERE id = ?1",
            params![sale_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Error leyendo fecha de venta: {e}"))?;

    let mut saved_items: Vec<SaleItem> = Vec::with_capacity(lines.len());
    let reason = format!("Venta {folio}");

    for line in lines {
        tx.execute(
            "INSERT INTO sale_items (sale_id, product_id, product_name_snapshot, quantity, unit_price, subtotal)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                sale_id,
                line.product_id,
                line.name,
                line.quantity,
                line.unit_price,
                line.subtotal,
            ],
        )
        .map_err(|e| format!("Error guardando renglón de venta: {e}"))?;

        let item_id = tx.last_insert_rowid();

        if !line.is_service {
            let new_stock = round_stock((line.previous_stock - line.quantity).max(0.0));
            tx.execute(
                "UPDATE products SET stock = ?1, updated_at = datetime('now') WHERE id = ?2",
                params![new_stock, line.product_id],
            )
            .map_err(|e| format!("Error descontando stock de '{}': {e}", line.name))?;

            tx.execute(
                "INSERT INTO inventory_movements (product_id, movement_type, quantity, previous_stock, new_stock, reason)
                 VALUES (?1, 'SALE', ?2, ?3, ?4, ?5)",
                params![
                    line.product_id,
                    -line.quantity,
                    line.previous_stock,
                    new_stock,
                    reason,
                ],
            )
            .map_err(|e| format!("Error registrando salida en Kardex: {e}"))?;
        }

        saved_items.push(SaleItem {
            id: item_id,
            sale_id,
            product_id: line.product_id,
            product_name_snapshot: line.name,
            quantity: line.quantity,
            unit_price: line.unit_price,
            subtotal: line.subtotal,
        });
    }

    tx.commit()
        .map_err(|e| format!("Error confirmando venta: {e}"))?;

    Ok(Sale {
        id: sale_id,
        folio,
        total,
        payment_method,
        amount_paid,
        change_given,
        status: "COMPLETED".into(),
        cash_session_id: Some(cash_session_id),
        cancelled_at: None,
        cancellation_reason: None,
        created_at,
        items: saved_items,
    })
}

pub(crate) fn revoke_sale(
    conn: &mut Connection,
    sale_id: i64,
    reason: &str,
) -> Result<Sale, String> {
    let trimmed_reason = reason.trim();
    if trimmed_reason.is_empty() {
        return Err("El motivo de cancelación es obligatorio".into());
    }

    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Error iniciando transacción de cancelación: {e}"))?;

    let sale_row: Option<(String, String)> = tx
        .query_row(
            "SELECT folio, status FROM sales WHERE id = ?1",
            params![sale_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("Error consultando venta #{sale_id}: {e}"))?;

    let (folio, status) = sale_row.ok_or_else(|| format!("Venta #{sale_id} no encontrada"))?;
    if status != "COMPLETED" {
        return Err(format!("La venta {folio} ya se encuentra cancelada"));
    }

    tx.execute(
        "UPDATE sales
         SET status = 'CANCELLED',
             cancelled_at = datetime('now'),
             cancellation_reason = ?1
         WHERE id = ?2",
        params![trimmed_reason, sale_id],
    )
    .map_err(|e| format!("Error marcando venta como cancelada: {e}"))?;

    let items: Vec<(i64, f64, i64)> = {
        let mut stmt = tx
            .prepare(
                "SELECT si.product_id, si.quantity, p.is_service
                 FROM sale_items si
                 JOIN products p ON p.id = si.product_id
                 WHERE si.sale_id = ?1
                 ORDER BY si.id ASC",
            )
            .map_err(|e| format!("Error consultando ítems de la venta: {e}"))?;
        let rows = stmt
            .query_map(params![sale_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|e| format!("Error leyendo ítems de la venta: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Error mapeando ítems de la venta: {e}"))?
    };

    let kardex_reason = format!("Cancelación {folio}: {trimmed_reason}");

    for (product_id, quantity, is_service_int) in items {
        if is_service_int != 0 {
            continue;
        }

        let previous_stock: f64 = tx
            .query_row(
                "SELECT stock FROM products WHERE id = ?1",
                params![product_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Error leyendo stock para devolución: {e}"))?;

        let new_stock = round_stock(previous_stock + quantity);

        tx.execute(
            "UPDATE products SET stock = ?1, updated_at = datetime('now') WHERE id = ?2",
            params![new_stock, product_id],
        )
        .map_err(|e| format!("Error restaurando stock del producto #{product_id}: {e}"))?;

        tx.execute(
            "INSERT INTO inventory_movements (product_id, movement_type, quantity, previous_stock, new_stock, reason)
             VALUES (?1, 'RETURN', ?2, ?3, ?4, ?5)",
            params![
                product_id,
                quantity,
                previous_stock,
                new_stock,
                kardex_reason,
            ],
        )
        .map_err(|e| format!("Error registrando devolución en Kardex: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("Error confirmando cancelación: {e}"))?;

    get_sale_by_id(conn, sale_id)
}

pub(crate) fn query_recent_sales(
    conn: &Connection,
    limit: Option<i64>,
) -> Result<Vec<Sale>, String> {
    let lim = limit.unwrap_or(50).clamp(1, 500);

    let mut sale_stmt = conn
        .prepare(
            "SELECT id, folio, total, payment_method, amount_paid, change_given, status,
                    cash_session_id, cancelled_at, cancellation_reason, created_at
             FROM sales
             WHERE date(created_at, 'localtime') = date('now', 'localtime')
             ORDER BY id DESC
             LIMIT ?1",
        )
        .map_err(|e| format!("Error preparando consulta de ventas: {e}"))?;

    let mut sales = sale_stmt
        .query_map(params![lim], |r| {
            Ok(Sale {
                id: r.get(0)?,
                folio: r.get(1)?,
                total: r.get(2)?,
                payment_method: r.get(3)?,
                amount_paid: r.get(4)?,
                change_given: r.get(5)?,
                status: r.get(6)?,
                cash_session_id: r.get(7)?,
                cancelled_at: r.get(8)?,
                cancellation_reason: r.get(9)?,
                created_at: r.get(10)?,
                items: Vec::new(),
            })
        })
        .map_err(|e| format!("Error consultando ventas del día: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error leyendo ventas del día: {e}"))?;

    for sale in &mut sales {
        sale.items = load_sale_items(conn, sale.id)?;
    }

    Ok(sales)
}

#[tauri::command]
pub fn find_product_by_barcode(
    state: State<'_, DbState>,
    barcode: String,
) -> Result<Option<Product>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_product_by_barcode(&conn, &barcode)
}

#[tauri::command]
pub fn get_quick_access_products(state: State<'_, DbState>) -> Result<Vec<Product>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_quick_access_products(&conn)
}

#[tauri::command]
pub fn create_sale(
    state: State<'_, DbState>,
    payload: CreateSalePayload,
) -> Result<Sale, String> {
    let mut conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    process_sale(&mut conn, payload)
}

#[tauri::command]
pub fn cancel_sale(
    state: State<'_, DbState>,
    sale_id: i64,
    reason: String,
) -> Result<Sale, String> {
    let mut conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    revoke_sale(&mut conn, sale_id, &reason)
}

#[tauri::command]
pub fn get_recent_sales(
    state: State<'_, DbState>,
    limit: Option<i64>,
) -> Result<Vec<Sale>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_recent_sales(&conn, limit)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::cash::insert_cash_session;
    use crate::commands::{insert_product, query_product_kardex, set_product_status};
    use crate::db::configure_and_migrate;
    use crate::models::{ProductPayload, SaleItemInput};

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        configure_and_migrate(&conn).expect("migrate");
        conn
    }

    fn mk_product(
        conn: &mut Connection,
        name: &str,
        barcode: Option<&str>,
        sale_price: i64,
        stock: f64,
        is_service: bool,
    ) -> Product {
        insert_product(
            conn,
            ProductPayload {
                barcode: barcode.map(String::from),
                sku: String::new(),
                name: name.into(),
                category_id: Some(1),
                cost_price: sale_price / 2,
                sale_price,
                wholesale_min_qty: None,
                wholesale_price: None,
                stock: Some(stock),
                min_stock: 2.0,
                is_service,
            },
        )
        .expect("insert product")
    }

    #[test]
    fn physical_sale_decrements_stock_and_logs_kardex_while_service_does_not() {
        let mut conn = test_conn();
        let session = insert_cash_session(&mut conn, 20_000, None).unwrap();
        let notebook = mk_product(&mut conn, "Cuaderno 100h", Some("7500001"), 3500, 10.0, false);
        let copy = mk_product(&mut conn, "Copia B/N", None, 100, 0.0, true);

        let sale = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![
                    SaleItemInput {
                        product_id: notebook.id,
                        quantity: 2.0,
                    },
                    SaleItemInput {
                        product_id: copy.id,
                        quantity: 5.0,
                    },
                ],
                payment_method: "CASH".into(),
                amount_paid: 10000,
            },
        )
        .expect("create sale");

        assert_eq!(sale.folio, "V-000001");
        assert_eq!(sale.cash_session_id, Some(session.id));
        assert_eq!(sale.total, 7500);
        assert_eq!(sale.change_given, 2500);
        assert_eq!(sale.items.len(), 2);

        let nb_after = query_product_by_barcode(&conn, "7500001")
            .unwrap()
            .expect("notebook");
        assert_eq!(nb_after.stock, 8.0);

        let nb_kardex = query_product_kardex(&conn, notebook.id).unwrap();
        assert_eq!(nb_kardex[0].movement_type, "SALE");
        assert_eq!(nb_kardex[0].quantity, -2.0);
        assert_eq!(nb_kardex[0].previous_stock, 10.0);
        assert_eq!(nb_kardex[0].new_stock, 8.0);
        assert_eq!(nb_kardex[0].reason, "Venta V-000001");

        // Cancelling restores physical stock, logs RETURN, and leaves service untouched.
        let cancelled = revoke_sale(&mut conn, sale.id, "Error de captura").unwrap();
        assert_eq!(cancelled.status, "CANCELLED");
        assert_eq!(
            cancelled.cancellation_reason.as_deref(),
            Some("Error de captura")
        );
        assert!(cancelled.cancelled_at.is_some());

        let nb_restored = query_product_by_barcode(&conn, "7500001")
            .unwrap()
            .expect("notebook");
        assert_eq!(nb_restored.stock, 10.0);

        let nb_kardex_after = query_product_kardex(&conn, notebook.id).unwrap();
        assert_eq!(nb_kardex_after[0].movement_type, "RETURN");
        assert_eq!(nb_kardex_after[0].quantity, 2.0);
        assert_eq!(nb_kardex_after[0].previous_stock, 8.0);
        assert_eq!(nb_kardex_after[0].new_stock, 10.0);
        assert_eq!(
            nb_kardex_after[0].reason,
            "Cancelación V-000001: Error de captura"
        );

        let copy_kardex = query_product_kardex(&conn, copy.id).unwrap();
        assert!(copy_kardex.is_empty());

        // Double cancellation must fail.
        assert!(revoke_sale(&mut conn, sale.id, "Otra vez").is_err());
    }

    #[test]
    fn insufficient_stock_rolls_back_entire_sale_atomically() {
        let mut conn = test_conn();
        insert_cash_session(&mut conn, 0, None).unwrap();
        let pen = mk_product(&mut conn, "Pluma Azul", Some("1001"), 800, 5.0, false);
        let glue = mk_product(&mut conn, "Pritt Chico", Some("1002"), 2000, 1.0, false);

        let err = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![
                    SaleItemInput {
                        product_id: pen.id,
                        quantity: 2.0,
                    },
                    SaleItemInput {
                        product_id: glue.id,
                        quantity: 3.0,
                    },
                ],
                payment_method: "CARD".into(),
                amount_paid: 7600,
            },
        );

        assert!(err.is_err());
        assert!(err.unwrap_err().contains("Pritt Chico"));

        assert_eq!(
            query_product_by_barcode(&conn, "1001").unwrap().unwrap().stock,
            5.0
        );
        assert!(query_recent_sales(&conn, None).unwrap().is_empty());
    }

    #[test]
    fn barcode_lookup_ignores_inactive_and_quick_access_prioritizes_services() {
        let mut conn = test_conn();
        let active = mk_product(&mut conn, "Borrador", Some("555"), 500, 10.0, false);
        let svc = mk_product(&mut conn, "Impresión Color", None, 500, 0.0, true);
        set_product_status(&conn, active.id, false).unwrap();

        assert!(query_product_by_barcode(&conn, "555").unwrap().is_none());

        let quick = query_quick_access_products(&conn).unwrap();
        assert_eq!(quick.len(), 1);
        assert_eq!(quick[0].id, svc.id);
    }
}
