use rusqlite::Connection;
use std::fs;
use std::path::Path;

pub const VALID_MOVEMENT_TYPES: [&str; 5] = ["IN", "OUT", "ADJUSTMENT", "SALE", "RETURN"];
pub const VALID_PAYMENT_METHODS: [&str; 4] = ["CASH", "CARD", "TRANSFER", "OTHER"];

pub fn init_db(db_path: &Path) -> Result<Connection, String> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo crear el directorio de datos: {e}"))?;
    }

    let conn = Connection::open(db_path)
        .map_err(|e| format!("No se pudo abrir la base de datos SQLite: {e}"))?;

    configure_and_migrate(&conn)?;
    Ok(conn)
}

pub fn configure_and_migrate(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        ",
    )
    .map_err(|e| format!("Error al configurar PRAGMAs de SQLite: {e}"))?;

    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| format!("Error leyendo versión de esquema: {e}"))?;

    if version < 1 {
        migrate_v1(conn)?;
    }

    if version < 2 {
        migrate_v2(conn)?;
    }

    Ok(())
}

fn migrate_v1(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS categories (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
            created_at  TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS products (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            barcode     TEXT UNIQUE,
            sku         TEXT NOT NULL DEFAULT '',
            name        TEXT NOT NULL,
            category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
            cost_price  INTEGER NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
            sale_price  INTEGER NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
            stock       REAL NOT NULL DEFAULT 0 CHECK (stock >= 0),
            min_stock   REAL NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
            is_service  INTEGER NOT NULL DEFAULT 0 CHECK (is_service IN (0, 1)),
            is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
            created_at  TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS inventory_movements (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id     INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
            movement_type  TEXT NOT NULL CHECK (movement_type IN ('IN', 'OUT', 'ADJUSTMENT', 'SALE', 'RETURN')),
            quantity       REAL NOT NULL,
            previous_stock REAL NOT NULL,
            new_stock      REAL NOT NULL CHECK (new_stock >= 0),
            reason         TEXT NOT NULL DEFAULT '',
            created_at     TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
        CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
        CREATE INDEX IF NOT EXISTS idx_inventory_movements_product_id ON inventory_movements(product_id);
        ",
    )
    .map_err(|e| format!("Error ejecutando migración v1: {e}"))?;

    // Seed baseline categories once so the inventory form works out of the box.
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM categories", [], |row| row.get(0))
        .map_err(|e| format!("Error verificando categorías iniciales: {e}"))?;

    if count == 0 {
        conn.execute_batch(
            "
            INSERT INTO categories (name) VALUES ('General');
            INSERT INTO categories (name) VALUES ('Papelería');
            INSERT INTO categories (name) VALUES ('Copias e Impresiones');
            ",
        )
        .map_err(|e| format!("Error creando categorías por defecto: {e}"))?;
    }

    conn.execute_batch("PRAGMA user_version = 1;")
        .map_err(|e| format!("Error actualizando user_version a 1: {e}"))?;

    Ok(())
}

fn migrate_v2(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS sales (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            folio          TEXT NOT NULL UNIQUE,
            total          INTEGER NOT NULL CHECK (total >= 0),
            payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'CARD', 'TRANSFER', 'OTHER')),
            amount_paid    INTEGER NOT NULL CHECK (amount_paid >= 0),
            change_given   INTEGER NOT NULL DEFAULT 0 CHECK (change_given >= 0),
            status         TEXT NOT NULL DEFAULT 'COMPLETED',
            created_at     TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS sale_items (
            id                    INTEGER PRIMARY KEY AUTOINCREMENT,
            sale_id               INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
            product_id            INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
            product_name_snapshot TEXT NOT NULL,
            quantity              REAL NOT NULL CHECK (quantity > 0),
            unit_price            INTEGER NOT NULL CHECK (unit_price >= 0),
            subtotal              INTEGER NOT NULL CHECK (subtotal >= 0)
        );

        CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
        CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id ON sale_items(sale_id);

        PRAGMA user_version = 2;
        ",
    )
    .map_err(|e| format!("Error ejecutando migración v2 (ventas): {e}"))?;

    Ok(())
}
