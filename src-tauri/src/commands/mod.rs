pub mod cash;
pub mod held_carts;
pub mod pdf_ticket;
pub mod printer;
pub mod sales;

use crate::db::VALID_MOVEMENT_TYPES;
use crate::models::{Category, InventoryMovement, Product, ProductPayload};
use rusqlite::{params, Connection, OptionalExtension, Row};
use std::sync::Mutex;
use tauri::State;

pub struct DbState(pub Mutex<Connection>);

pub(crate) fn round_stock(val: f64) -> f64 {
    (val * 10_000.0).round() / 10_000.0
}

fn normalize_barcode(barcode: Option<String>) -> Option<String> {
    barcode.and_then(|b| {
        let trimmed = b.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

pub(crate) fn effective_unit_price(
    sale_price: i64,
    wholesale_min_qty: Option<f64>,
    wholesale_price: Option<i64>,
    quantity: f64,
) -> (i64, bool) {
    if let (Some(min_qty), Some(w_price)) = (wholesale_min_qty, wholesale_price) {
        if min_qty > 0.0 && quantity + 1e-9 >= min_qty {
            return (w_price, true);
        }
    }
    (sale_price, false)
}

pub(crate) fn map_product_row(row: &Row) -> rusqlite::Result<Product> {
    Ok(Product {
        id: row.get(0)?,
        barcode: row.get(1)?,
        sku: row.get(2)?,
        name: row.get(3)?,
        category_id: row.get(4)?,
        category_name: row.get(5)?,
        cost_price: row.get(6)?,
        sale_price: row.get(7)?,
        wholesale_min_qty: row.get(14)?,
        wholesale_price: row.get(15)?,
        stock: row.get(8)?,
        min_stock: row.get(9)?,
        is_service: row.get::<_, i64>(10)? != 0,
        is_active: row.get::<_, i64>(11)? != 0,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

pub(crate) const PRODUCT_SELECT: &str = "
    SELECT
        p.id, p.barcode, p.sku, p.name, p.category_id, c.name,
        p.cost_price, p.sale_price, p.stock, p.min_stock,
        p.is_service, p.is_active, p.created_at, p.updated_at,
        p.wholesale_min_qty, p.wholesale_price
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
";

fn get_product_by_id(conn: &Connection, id: i64) -> Result<Product, String> {
    let sql = format!("{PRODUCT_SELECT} WHERE p.id = ?1");
    conn.query_row(&sql, params![id], map_product_row)
        .optional()
        .map_err(|e| format!("Error consultando producto: {e}"))?
        .ok_or_else(|| format!("Producto #{id} no encontrado"))
}

fn validate_product_payload(payload: &ProductPayload) -> Result<(), String> {
    if payload.name.trim().is_empty() {
        return Err("El nombre del producto es obligatorio".into());
    }
    if payload.cost_price < 0 || payload.sale_price < 0 {
        return Err("Los precios no pueden ser negativos".into());
    }
    if !payload.min_stock.is_finite() || payload.min_stock < 0.0 {
        return Err("El stock mínimo debe ser un número mayor o igual a 0".into());
    }
    if let Some(stock) = payload.stock {
        if !stock.is_finite() || stock < 0.0 {
            return Err("El stock inicial debe ser un número mayor o igual a 0".into());
        }
    }
    match (payload.wholesale_min_qty, payload.wholesale_price) {
        (Some(min_qty), Some(w_price)) => {
            if !min_qty.is_finite() || min_qty <= 0.0 {
                return Err("La cantidad mínima de mayoreo debe ser mayor a 0".into());
            }
            if w_price < 0 {
                return Err("El precio de mayoreo no puede ser negativo".into());
            }
            if w_price > payload.sale_price {
                return Err(
                    "El precio de mayoreo debe ser menor o igual al precio de venta normal".into(),
                );
            }
        }
        (None, None) => {}
        _ => {
            return Err(
                "Para configurar mayoreo debes llenar tanto la cantidad mínima como el precio"
                    .into(),
            );
        }
    }
    Ok(())
}

fn map_sqlite_err(err: rusqlite::Error, context: &str) -> String {
    let msg = err.to_string();
    if msg.contains("UNIQUE constraint failed: products.barcode") {
        "Ya existe un producto con ese código de barras".into()
    } else if msg.contains("UNIQUE constraint failed: categories.name") {
        "Ya existe una categoría con ese nombre".into()
    } else if msg.contains("FOREIGN KEY constraint failed") {
        "La categoría seleccionada no existe".into()
    } else {
        format!("{context}: {msg}")
    }
}

pub(crate) fn query_categories(conn: &Connection) -> Result<Vec<Category>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, created_at FROM categories ORDER BY name COLLATE NOCASE ASC")
        .map_err(|e| format!("Error preparando consulta de categorías: {e}"))?;

    let rows = stmt
        .query_map([], |row| {
            Ok(Category {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
            })
        })
        .map_err(|e| format!("Error leyendo categorías: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error mapeando categorías: {e}"))
}

pub(crate) fn insert_category(conn: &Connection, name: &str) -> Result<Category, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("El nombre de la categoría es obligatorio".into());
    }
    conn.execute("INSERT INTO categories (name) VALUES (?1)", params![trimmed])
        .map_err(|e| map_sqlite_err(e, "Error creando categoría"))?;

    let id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, name, created_at FROM categories WHERE id = ?1",
        params![id],
        |row| {
            Ok(Category {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
            })
        },
    )
    .map_err(|e| format!("Error recuperando categoría creada: {e}"))
}

pub(crate) fn query_products(
    conn: &Connection,
    search: Option<String>,
    include_inactive: bool,
) -> Result<Vec<Product>, String> {
    let term = search.unwrap_or_default().trim().to_string();
    let active_clause = if include_inactive {
        "1 = 1"
    } else {
        "p.is_active = 1"
    };

    if term.is_empty() {
        let sql = format!(
            "{PRODUCT_SELECT} WHERE {active_clause} ORDER BY p.is_active DESC, p.name COLLATE NOCASE ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("Error preparando consulta de productos: {e}"))?;
        let rows = stmt
            .query_map([], map_product_row)
            .map_err(|e| format!("Error listando productos: {e}"))?;
        return rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Error leyendo productos: {e}"));
    }

    let like = format!("%{term}%");
    let sql = format!(
        "{PRODUCT_SELECT}
         WHERE {active_clause}
           AND (
               p.name LIKE ?1 COLLATE NOCASE
               OR p.sku LIKE ?1 COLLATE NOCASE
               OR COALESCE(p.barcode, '') LIKE ?1 COLLATE NOCASE
           )
         ORDER BY
           CASE WHEN p.barcode = ?2 THEN 0 ELSE 1 END,
           p.is_active DESC,
           p.name COLLATE NOCASE ASC"
    );

    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Error preparando búsqueda de productos: {e}"))?;
    let rows = stmt
        .query_map(params![like, term], map_product_row)
        .map_err(|e| format!("Error buscando productos: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error leyendo resultados: {e}"))
}

pub(crate) fn insert_product(
    conn: &mut Connection,
    payload: ProductPayload,
) -> Result<Product, String> {
    validate_product_payload(&payload)?;

    let barcode = normalize_barcode(payload.barcode);
    let sku = payload.sku.trim().to_string();
    let name = payload.name.trim().to_string();
    let initial_stock = if payload.is_service {
        0.0
    } else {
        round_stock(payload.stock.unwrap_or(0.0))
    };
    let min_stock = if payload.is_service {
        0.0
    } else {
        round_stock(payload.min_stock)
    };

    let wholesale_min_qty = payload.wholesale_min_qty.map(round_stock);

    let tx = conn
        .transaction()
        .map_err(|e| format!("Error iniciando transacción: {e}"))?;

    tx.execute(
        "INSERT INTO products (
            barcode, sku, name, category_id, cost_price, sale_price,
            stock, min_stock, is_service, wholesale_min_qty, wholesale_price
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            barcode,
            sku,
            name,
            payload.category_id,
            payload.cost_price,
            payload.sale_price,
            initial_stock,
            min_stock,
            payload.is_service as i64,
            wholesale_min_qty,
            payload.wholesale_price,
        ],
    )
    .map_err(|e| map_sqlite_err(e, "Error creando producto"))?;

    let product_id = tx.last_insert_rowid();

    // Keep Kardex consistent when a product starts with stock on hand.
    if !payload.is_service && initial_stock > 0.0 {
        tx.execute(
            "INSERT INTO inventory_movements (product_id, movement_type, quantity, previous_stock, new_stock, reason)
             VALUES (?1, 'IN', ?2, 0, ?2, 'Inventario inicial')",
            params![product_id, initial_stock],
        )
        .map_err(|e| format!("Error registrando inventario inicial en Kardex: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("Error confirmando creación de producto: {e}"))?;

    get_product_by_id(conn, product_id)
}

pub(crate) fn modify_product(
    conn: &Connection,
    id: i64,
    payload: ProductPayload,
) -> Result<Product, String> {
    validate_product_payload(&payload)?;

    let barcode = normalize_barcode(payload.barcode);
    let sku = payload.sku.trim().to_string();
    let name = payload.name.trim().to_string();
    let min_stock = if payload.is_service {
        0.0
    } else {
        round_stock(payload.min_stock)
    };

    let wholesale_min_qty = payload.wholesale_min_qty.map(round_stock);

    let affected = conn
        .execute(
            "UPDATE products
             SET barcode = ?1,
                 sku = ?2,
                 name = ?3,
                 category_id = ?4,
                 cost_price = ?5,
                 sale_price = ?6,
                 min_stock = ?7,
                 is_service = ?8,
                 stock = CASE WHEN ?8 = 1 THEN 0 ELSE stock END,
                 wholesale_min_qty = ?9,
                 wholesale_price = ?10,
                 updated_at = datetime('now')
             WHERE id = ?11",
            params![
                barcode,
                sku,
                name,
                payload.category_id,
                payload.cost_price,
                payload.sale_price,
                min_stock,
                payload.is_service as i64,
                wholesale_min_qty,
                payload.wholesale_price,
                id,
            ],
        )
        .map_err(|e| map_sqlite_err(e, "Error actualizando producto"))?;

    if affected == 0 {
        return Err(format!("Producto #{id} no encontrado"));
    }

    get_product_by_id(conn, id)
}

pub(crate) fn set_product_status(
    conn: &Connection,
    id: i64,
    is_active: bool,
) -> Result<Product, String> {
    let affected = conn
        .execute(
            "UPDATE products SET is_active = ?1, updated_at = datetime('now') WHERE id = ?2",
            params![is_active as i64, id],
        )
        .map_err(|e| format!("Error actualizando estado del producto: {e}"))?;

    if affected == 0 {
        return Err(format!("Producto #{id} no encontrado"));
    }

    get_product_by_id(conn, id)
}

pub(crate) fn apply_stock_adjustment(
    conn: &mut Connection,
    product_id: i64,
    quantity_delta: f64,
    movement_type: &str,
    reason: &str,
) -> Result<Product, String> {
    let mtype = movement_type.trim().to_uppercase();
    if !VALID_MOVEMENT_TYPES.contains(&mtype.as_str()) {
        return Err(format!("Tipo de movimiento inválido: {movement_type}"));
    }

    if !quantity_delta.is_finite() || quantity_delta == 0.0 {
        return Err("La cantidad del movimiento debe ser distinta de 0".into());
    }

    match mtype.as_str() {
        "IN" | "RETURN" if quantity_delta < 0.0 => {
            return Err("Un movimiento de entrada o devolución requiere cantidad positiva".into());
        }
        "OUT" | "SALE" if quantity_delta > 0.0 => {
            return Err("Un movimiento de salida o venta requiere cantidad negativa".into());
        }
        _ => {}
    }

    let trimmed_reason = reason.trim();
    if trimmed_reason.is_empty() {
        return Err("El motivo del movimiento es obligatorio".into());
    }

    let delta = round_stock(quantity_delta);
    let tx = conn
        .transaction()
        .map_err(|e| format!("Error iniciando transacción de stock: {e}"))?;

    let (previous_stock, is_service): (f64, i64) = tx
        .query_row(
            "SELECT stock, is_service FROM products WHERE id = ?1",
            params![product_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("Error consultando stock actual: {e}"))?
        .ok_or_else(|| format!("Producto #{product_id} no encontrado"))?;

    if is_service != 0 {
        return Err("No se puede ajustar stock a un servicio".into());
    }

    let new_stock = round_stock(previous_stock + delta);
    if new_stock < 0.0 {
        return Err(format!(
            "Stock insuficiente (actual: {previous_stock}, cambio: {delta})"
        ));
    }

    tx.execute(
        "UPDATE products SET stock = ?1, updated_at = datetime('now') WHERE id = ?2",
        params![new_stock, product_id],
    )
    .map_err(|e| format!("Error actualizando stock: {e}"))?;

    tx.execute(
        "INSERT INTO inventory_movements (product_id, movement_type, quantity, previous_stock, new_stock, reason)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            product_id,
            mtype,
            delta,
            previous_stock,
            new_stock,
            trimmed_reason,
        ],
    )
    .map_err(|e| format!("Error insertando movimiento en Kardex: {e}"))?;

    tx.commit()
        .map_err(|e| format!("Error confirmando ajuste de stock: {e}"))?;

    get_product_by_id(conn, product_id)
}

pub(crate) fn query_product_kardex(
    conn: &Connection,
    product_id: i64,
) -> Result<Vec<InventoryMovement>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, product_id, movement_type, quantity, previous_stock, new_stock, reason, created_at
             FROM inventory_movements
             WHERE product_id = ?1
             ORDER BY id DESC",
        )
        .map_err(|e| format!("Error preparando consulta de Kardex: {e}"))?;

    let rows = stmt
        .query_map(params![product_id], |row| {
            Ok(InventoryMovement {
                id: row.get(0)?,
                product_id: row.get(1)?,
                movement_type: row.get(2)?,
                quantity: row.get(3)?,
                previous_stock: row.get(4)?,
                new_stock: row.get(5)?,
                reason: row.get(6)?,
                created_at: row.get(7)?,
            })
        })
        .map_err(|e| format!("Error consultando Kardex: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error leyendo Kardex: {e}"))
}

#[tauri::command]
pub fn get_categories(state: State<'_, DbState>) -> Result<Vec<Category>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_categories(&conn)
}

#[tauri::command]
pub fn create_category(state: State<'_, DbState>, name: String) -> Result<Category, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    insert_category(&conn, &name)
}

#[tauri::command]
pub fn get_products(
    state: State<'_, DbState>,
    search: Option<String>,
    include_inactive: bool,
) -> Result<Vec<Product>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_products(&conn, search, include_inactive)
}

#[tauri::command]
pub fn create_product(
    state: State<'_, DbState>,
    payload: ProductPayload,
) -> Result<Product, String> {
    let mut conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    insert_product(&mut conn, payload)
}

#[tauri::command]
pub fn update_product(
    state: State<'_, DbState>,
    id: i64,
    payload: ProductPayload,
) -> Result<Product, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    modify_product(&conn, id, payload)
}

#[tauri::command]
pub fn toggle_product_status(
    state: State<'_, DbState>,
    id: i64,
    is_active: bool,
) -> Result<Product, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    set_product_status(&conn, id, is_active)
}

#[tauri::command]
pub fn adjust_stock(
    state: State<'_, DbState>,
    product_id: i64,
    quantity_delta: f64,
    movement_type: String,
    reason: String,
) -> Result<Product, String> {
    let mut conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    apply_stock_adjustment(&mut conn, product_id, quantity_delta, &movement_type, &reason)
}

#[tauri::command]
pub fn get_product_kardex(
    state: State<'_, DbState>,
    product_id: i64,
) -> Result<Vec<InventoryMovement>, String> {
    let conn = state.0.lock().map_err(|_| "Error de bloqueo en BD".to_string())?;
    query_product_kardex(&conn, product_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::configure_and_migrate;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        configure_and_migrate(&conn).expect("migrate");
        conn
    }

    fn sample_payload(name: &str, barcode: Option<&str>, is_service: bool) -> ProductPayload {
        ProductPayload {
            barcode: barcode.map(String::from),
            sku: "SKU-001".into(),
            name: name.into(),
            category_id: Some(1),
            cost_price: 500,
            sale_price: 1000,
            wholesale_min_qty: None,
            wholesale_price: None,
            stock: Some(10.0),
            min_stock: 3.0,
            is_service,
        }
    }

    #[test]
    fn creates_product_and_logs_initial_kardex() {
        let mut conn = test_conn();
        let p = insert_product(&mut conn, sample_payload("Cuaderno Scribe", Some("750123456"), false))
            .expect("create");
        assert_eq!(p.stock, 10.0);
        assert!(p.is_active);

        let kardex = query_product_kardex(&conn, p.id).expect("kardex");
        assert_eq!(kardex.len(), 1);
        assert_eq!(kardex[0].movement_type, "IN");
        assert_eq!(kardex[0].new_stock, 10.0);

        // Duplicate barcode must fail cleanly.
        let dup = insert_product(&mut conn, sample_payload("Otro", Some("750123456"), false));
        assert!(dup.is_err());

        // Multiple services with empty barcode normalize to NULL and do not collide.
        let s1 = insert_product(&mut conn, sample_payload("Copia B/N", Some("   "), true)).expect("s1");
        let s2 = insert_product(&mut conn, sample_payload("Copia Color", None, true)).expect("s2");
        assert_eq!(s1.barcode, None);
        assert_eq!(s1.stock, 0.0);
        assert_eq!(s2.barcode, None);
    }

    #[test]
    fn adjust_stock_is_atomic_and_validates_invariants() {
        let mut conn = test_conn();
        let p = insert_product(&mut conn, sample_payload("Lápiz #2", Some("111"), false)).unwrap();

        let p = apply_stock_adjustment(&mut conn, p.id, 5.0, "IN", "Compra proveedor").unwrap();
        assert_eq!(p.stock, 15.0);

        let p = apply_stock_adjustment(&mut conn, p.id, -4.5, "OUT", "Merma").unwrap();
        assert_eq!(p.stock, 10.5);

        // Over-drawing stock must fail and leave DB untouched.
        let err = apply_stock_adjustment(&mut conn, p.id, -20.0, "OUT", "Exceso");
        assert!(err.is_err());
        let after_fail = get_product_by_id(&conn, p.id).unwrap();
        assert_eq!(after_fail.stock, 10.5);

        // Empty reason must fail.
        assert!(apply_stock_adjustment(&mut conn, p.id, 1.0, "IN", "   ").is_err());

        // Kardex has initial IN + 1 IN + 1 OUT = 3 entries.
        let kardex = query_product_kardex(&conn, p.id).unwrap();
        assert_eq!(kardex.len(), 3);
        assert_eq!(kardex[0].previous_stock, 15.0);
        assert_eq!(kardex[0].new_stock, 10.5);

        // Services cannot have stock adjusted.
        let svc = insert_product(&mut conn, sample_payload("Engargolado", None, true)).unwrap();
        assert!(apply_stock_adjustment(&mut conn, svc.id, 1.0, "IN", "Error").is_err());
    }

    #[test]
    fn soft_delete_and_search_filtering() {
        let mut conn = test_conn();
        let p = insert_product(&mut conn, sample_payload("Pluma BIC Azul", Some("999001"), false)).unwrap();

        set_product_status(&conn, p.id, false).unwrap();
        assert!(query_products(&conn, None, false).unwrap().is_empty());
        assert_eq!(query_products(&conn, None, true).unwrap().len(), 1);
        assert_eq!(query_products(&conn, Some("999001".into()), true).unwrap().len(), 1);
    }
}
