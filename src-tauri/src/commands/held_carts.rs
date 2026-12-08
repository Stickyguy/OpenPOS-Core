use crate::commands::{effective_unit_price, round_stock, DbState};
use crate::models::{HeldCart, HeldCartItem, SaleItemInput};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use tauri::State;

fn normalize_opt(val: Option<String>) -> Option<String> {
    val.and_then(|s| {
        let trimmed = s.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

fn load_held_cart_items(conn: &Connection, held_cart_id: i64) -> Result<Vec<HeldCartItem>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, held_cart_id, product_id, product_name_snapshot,
                    quantity, unit_price, is_wholesale, subtotal
             FROM held_cart_items
             WHERE held_cart_id = ?1
             ORDER BY id ASC",
        )
        .map_err(|e| format!("Error preparando ítems del carrito en espera: {e}"))?;

    let rows = stmt
        .query_map(params![held_cart_id], |r| {
            Ok(HeldCartItem {
                id: r.get(0)?,
                held_cart_id: r.get(1)?,
                product_id: r.get(2)?,
                product_name_snapshot: r.get(3)?,
                quantity: r.get(4)?,
                unit_price: r.get(5)?,
                is_wholesale: r.get::<_, i64>(6)? != 0,
                subtotal: r.get(7)?,
            })
        })
        .map_err(|e| format!("Error consultando ítems del carrito #{held_cart_id}: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error leyendo ítems del carrito #{held_cart_id}: {e}"))
}

pub(crate) fn insert_held_cart(
    conn: &mut Connection,
    cart_type: &str,
    customer_name: Option<String>,
    notes: Option<String>,
    items: Vec<SaleItemInput>,
) -> Result<HeldCart, String> {
    let kind = cart_type.trim().to_uppercase();
    if kind != "HOLD" && kind != "QUOTE" {
        return Err(format!("Tipo de carrito inválido: {cart_type}"));
    }
    if items.is_empty() {
        return Err("No puedes guardar un carrito vacío".into());
    }

    let mut merged: Vec<(i64, f64)> = Vec::with_capacity(items.len());
    for item in items {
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

    let clean_customer = normalize_opt(customer_name);
    let clean_notes = normalize_opt(notes);

    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Error iniciando transacción: {e}"))?;

    struct PreparedItem {
        product_id: i64,
        name: String,
        quantity: f64,
        unit_price: i64,
        is_wholesale: bool,
        subtotal: i64,
    }

    let mut lines = Vec::with_capacity(merged.len());
    let mut total: i64 = 0;

    for (product_id, qty) in merged {
        let row: Option<(String, i64, Option<f64>, Option<i64>, i64)> = tx
            .query_row(
                "SELECT name, sale_price, wholesale_min_qty, wholesale_price, is_active
                 FROM products
                 WHERE id = ?1",
                params![product_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(|e| format!("Error consultando producto #{product_id}: {e}"))?;

        let (name, sale_price, w_min, w_price, is_active) =
            row.ok_or_else(|| format!("Producto #{product_id} no encontrado"))?;

        if is_active == 0 {
            return Err(format!("El producto '{name}' está descontinuado"));
        }

        let (unit_price, is_wholesale) = effective_unit_price(sale_price, w_min, w_price, qty);
        let subtotal = (qty * unit_price as f64).round() as i64;
        total = total
            .checked_add(subtotal)
            .ok_or_else(|| "El total excede el límite permitido".to_string())?;

        lines.push(PreparedItem {
            product_id,
            name,
            quantity: qty,
            unit_price,
            is_wholesale,
            subtotal,
        });
    }

    // Use sqlite_sequence so deleting a previous held cart never reuses or collides folios.
    let next_seq: i64 = tx
        .query_row(
            "SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'held_carts'), 0) + 1",
            [],
            |r| r.get(0),
        )
        .map_err(|e| format!("Error generando folio: {e}"))?;
    let prefix = if kind == "QUOTE" { "COT" } else { "ESP" };
    let folio = format!("{prefix}-{next_seq:06}");

    let expires_sql = if kind == "QUOTE" {
        "datetime('now', '+7 days')"
    } else {
        "NULL"
    };

    tx.execute(
        &format!(
            "INSERT INTO held_carts (folio, cart_type, customer_name, notes, total, expires_at)
             VALUES (?1, ?2, ?3, ?4, ?5, {expires_sql})"
        ),
        params![folio, kind, clean_customer, clean_notes, total],
    )
    .map_err(|e| format!("Error guardando carrito/cotización: {e}"))?;

    let cart_id = tx.last_insert_rowid();
    let (created_at, expires_at): (String, Option<String>) = tx
        .query_row(
            "SELECT created_at, expires_at FROM held_carts WHERE id = ?1",
            params![cart_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| format!("Error leyendo fecha del carrito guardado: {e}"))?;

    let mut saved_items = Vec::with_capacity(lines.len());
    for line in lines {
        tx.execute(
            "INSERT INTO held_cart_items (
                held_cart_id, product_id, product_name_snapshot,
                quantity, unit_price, is_wholesale, subtotal
             )
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                cart_id,
                line.product_id,
                line.name,
                line.quantity,
                line.unit_price,
                line.is_wholesale as i64,
                line.subtotal,
            ],
        )
        .map_err(|e| format!("Error guardando renglón de cotización: {e}"))?;

        saved_items.push(HeldCartItem {
            id: tx.last_insert_rowid(),
            held_cart_id: cart_id,
            product_id: line.product_id,
            product_name_snapshot: line.name,
            quantity: line.quantity,
            unit_price: line.unit_price,
            is_wholesale: line.is_wholesale,
            subtotal: line.subtotal,
        });
    }

    tx.commit()
        .map_err(|e| format!("Error confirmando carrito/cotización: {e}"))?;

    Ok(HeldCart {
        id: cart_id,
        folio,
        cart_type: kind,
        customer_name: clean_customer,
        notes: clean_notes,
        total,
        created_at,
        expires_at,
        items: saved_items,
    })
}

pub(crate) fn query_held_carts(
    conn: &Connection,
    cart_type: Option<String>,
) -> Result<Vec<HeldCart>, String> {
    let filter = normalize_opt(cart_type).map(|s| s.to_uppercase());
    if let Some(ref f) = filter {
        if f != "HOLD" && f != "QUOTE" {
            return Err(format!("Filtro de tipo de carrito inválido: {f}"));
        }
    }

    let mut carts = if let Some(kind) = filter {
        let mut stmt = conn
            .prepare(
                "SELECT id, folio, cart_type, customer_name, notes, total, created_at, expires_at
                 FROM held_carts
                 WHERE cart_type = ?1
                 ORDER BY id DESC",
            )
            .map_err(|e| format!("Error preparando consulta de carritos: {e}"))?;
        let rows = stmt
            .query_map(params![kind], |r| {
                Ok(HeldCart {
                    id: r.get(0)?,
                    folio: r.get(1)?,
                    cart_type: r.get(2)?,
                    customer_name: r.get(3)?,
                    notes: r.get(4)?,
                    total: r.get(5)?,
                    created_at: r.get(6)?,
                    expires_at: r.get(7)?,
                    items: Vec::new(),
                })
            })
            .map_err(|e| format!("Error listando carritos: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Error leyendo carritos: {e}"))?
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT id, folio, cart_type, customer_name, notes, total, created_at, expires_at
                 FROM held_carts
                 ORDER BY id DESC",
            )
            .map_err(|e| format!("Error preparando consulta de carritos: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(HeldCart {
                    id: r.get(0)?,
                    folio: r.get(1)?,
                    cart_type: r.get(2)?,
                    customer_name: r.get(3)?,
                    notes: r.get(4)?,
                    total: r.get(5)?,
                    created_at: r.get(6)?,
                    expires_at: r.get(7)?,
                    items: Vec::new(),
                })
            })
            .map_err(|e| format!("Error listando carritos: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Error leyendo carritos: {e}"))?
    };

    for cart in &mut carts {
        cart.items = load_held_cart_items(conn, cart.id)?;
    }
    Ok(carts)
}

pub(crate) fn remove_held_cart(conn: &Connection, id: i64) -> Result<(), String> {
    let affected = conn
        .execute("DELETE FROM held_carts WHERE id = ?1", params![id])
        .map_err(|e| format!("Error eliminando carrito en espera: {e}"))?;
    if affected == 0 {
        return Err(format!("Carrito/cotización #{id} no encontrado"));
    }
    Ok(())
}

#[tauri::command]
pub fn save_held_cart(
    state: State<'_, DbState>,
    cart_type: String,
    customer_name: Option<String>,
    notes: Option<String>,
    items: Vec<SaleItemInput>,
) -> Result<HeldCart, String> {
    let mut conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    insert_held_cart(&mut conn, &cart_type, customer_name, notes, items)
}

#[tauri::command]
pub fn get_held_carts(
    state: State<'_, DbState>,
    cart_type: Option<String>,
) -> Result<Vec<HeldCart>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_held_carts(&conn, cart_type)
}

#[tauri::command]
pub fn delete_held_cart(state: State<'_, DbState>, id: i64) -> Result<(), String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    remove_held_cart(&conn, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::cash::insert_cash_session;
    use crate::commands::sales::{process_sale, query_product_by_barcode};
    use crate::commands::{insert_product, query_product_kardex};
    use crate::db::configure_and_migrate;
    use crate::models::{CreateSalePayload, ProductPayload};

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        configure_and_migrate(&conn).expect("migrate");
        conn
    }

    #[test]
    fn wholesale_price_applies_at_threshold_in_quotes_and_sales() {
        let mut conn = test_conn();
        insert_cash_session(&mut conn, 0, None).unwrap();

        let p = insert_product(
            &mut conn,
            ProductPayload {
                barcode: Some("750999".into()),
                sku: "CAR-1".into(),
                name: "Cartulina blanca".into(),
                category_id: Some(1),
                cost_price: 400,
                sale_price: 800,
                wholesale_min_qty: Some(10.0),
                wholesale_price: Some(600),
                stock: Some(50.0),
                min_stock: 5.0,
                is_service: false,
            },
        )
        .unwrap();

        // Quote of 12 units triggers wholesale ($6.00 instead of $8.00) and does NOT alter stock/Kardex.
        let quote = insert_held_cart(
            &mut conn,
            "QUOTE",
            Some("Escuela Juárez".into()),
            Some("Para lunes".into()),
            vec![SaleItemInput {
                product_id: p.id,
                quantity: 12.0,
            }],
        )
        .unwrap();

        assert_eq!(quote.folio, "COT-000001");
        assert!(quote.expires_at.is_some());
        assert_eq!(quote.total, 7200);
        assert!(quote.items[0].is_wholesale);
        assert_eq!(quote.items[0].unit_price, 600);

        // Verify inventory and Kardex were NOT touched by quote (only initial IN exists).
        let after_quote = query_product_by_barcode(&conn, "750999").unwrap().unwrap();
        assert_eq!(after_quote.stock, 50.0);
        assert_eq!(query_product_kardex(&conn, p.id).unwrap().len(), 1);

        // Sale below threshold (5 units) charges retail price ($8.00 = 4000 cents).
        let retail_sale = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![SaleItemInput {
                    product_id: p.id,
                    quantity: 5.0,
                }],
                payment_method: "CASH".into(),
                amount_paid: 5000,
            },
        )
        .unwrap();
        assert_eq!(retail_sale.total, 4000);
        assert_eq!(retail_sale.items[0].unit_price, 800);

        // Sale at/above threshold (10 units) charges wholesale price ($6.00 = 6000 cents).
        let wholesale_sale = process_sale(
            &mut conn,
            CreateSalePayload {
                items: vec![SaleItemInput {
                    product_id: p.id,
                    quantity: 10.0,
                }],
                payment_method: "CASH".into(),
                amount_paid: 6000,
            },
        )
        .unwrap();
        assert_eq!(wholesale_sale.total, 6000);
        assert_eq!(wholesale_sale.items[0].unit_price, 600);

        // Held carts list & delete cleanly.
        let listed = query_held_carts(&conn, Some("QUOTE".into())).unwrap();
        assert_eq!(listed.len(), 1);
        remove_held_cart(&conn, quote.id).unwrap();
        assert!(query_held_carts(&conn, None).unwrap().is_empty());
    }

    #[test]
    fn rejects_partial_or_higher_wholesale_pricing() {
        let mut conn = test_conn();
        let partial = insert_product(
            &mut conn,
            ProductPayload {
                barcode: None,
                sku: String::new(),
                name: "Incompleto".into(),
                category_id: Some(1),
                cost_price: 100,
                sale_price: 200,
                wholesale_min_qty: Some(10.0),
                wholesale_price: None,
                stock: Some(10.0),
                min_stock: 1.0,
                is_service: false,
            },
        );
        assert!(partial.is_err());

        let higher = insert_product(
            &mut conn,
            ProductPayload {
                barcode: None,
                sku: String::new(),
                name: "Mas caro".into(),
                category_id: Some(1),
                cost_price: 100,
                sale_price: 200,
                wholesale_min_qty: Some(10.0),
                wholesale_price: Some(250),
                stock: Some(10.0),
                min_stock: 1.0,
                is_service: false,
            },
        );
        assert!(higher.is_err());
    }
}
