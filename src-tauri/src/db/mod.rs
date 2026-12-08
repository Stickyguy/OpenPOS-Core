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

    if version < 3 {
        migrate_v3(conn)?;
    }

    if version < 4 {
        migrate_v4(conn)?;
    }

    if version < 5 {
        migrate_v5(conn)?;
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

fn has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| format!("Error inspeccionando tabla {table}: {e}"))?;
    let names = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| format!("Error leyendo columnas de {table}: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Error mapeando columnas de {table}: {e}"))?;
    Ok(names.iter().any(|n| n.eq_ignore_ascii_case(column)))
}

fn migrate_v3(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS cash_sessions (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            opened_at      TEXT NOT NULL DEFAULT (datetime('now')),
            closed_at      TEXT,
            opening_amount INTEGER NOT NULL CHECK (opening_amount >= 0),
            expected_cash  INTEGER,
            counted_cash   INTEGER,
            difference     INTEGER,
            status         TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
            notes          TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_cash_sessions_status ON cash_sessions(status);
        ",
    )
    .map_err(|e| format!("Error ejecutando migración v3 (cash_sessions): {e}"))?;

    if !has_column(conn, "sales", "cash_session_id")? {
        conn.execute_batch(
            "ALTER TABLE sales ADD COLUMN cash_session_id INTEGER REFERENCES cash_sessions(id) ON DELETE SET NULL;",
        )
        .map_err(|e| format!("Error agregando sales.cash_session_id: {e}"))?;
    }
    if !has_column(conn, "sales", "cancelled_at")? {
        conn.execute_batch("ALTER TABLE sales ADD COLUMN cancelled_at TEXT;")
            .map_err(|e| format!("Error agregando sales.cancelled_at: {e}"))?;
    }
    if !has_column(conn, "sales", "cancellation_reason")? {
        conn.execute_batch("ALTER TABLE sales ADD COLUMN cancellation_reason TEXT;")
            .map_err(|e| format!("Error agregando sales.cancellation_reason: {e}"))?;
    }

    conn.execute_batch(
        "
        CREATE INDEX IF NOT EXISTS idx_sales_cash_session_id ON sales(cash_session_id);
        PRAGMA user_version = 3;
        ",
    )
    .map_err(|e| format!("Error finalizando migración v3: {e}"))?;

    Ok(())
}

fn migrate_v4(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS settings (
            key        TEXT PRIMARY KEY,
            value      TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT OR IGNORE INTO settings (key, value) VALUES ('store_name', 'Mi Papelería');
        INSERT OR IGNORE INTO settings (key, value) VALUES ('store_address', '');
        INSERT OR IGNORE INTO settings (key, value) VALUES ('store_phone', '');
        INSERT OR IGNORE INTO settings (key, value) VALUES ('ticket_footer', '¡Gracias por su compra!');
        INSERT OR IGNORE INTO settings (key, value) VALUES ('printer_name', '');
        INSERT OR IGNORE INTO settings (key, value) VALUES ('paper_width', '58');
        INSERT OR IGNORE INTO settings (key, value) VALUES ('auto_print_sale', 'false');
        INSERT OR IGNORE INTO settings (key, value) VALUES ('open_drawer_on_cash', 'true');

        PRAGMA user_version = 4;
        ",
    )
    .map_err(|e| format!("Error ejecutando migración v4 (settings): {e}"))?;

    Ok(())
}

fn migrate_v5(conn: &Connection) -> Result<(), String> {
    if !has_column(conn, "products", "wholesale_min_qty")? {
        conn.execute_batch("ALTER TABLE products ADD COLUMN wholesale_min_qty REAL;")
            .map_err(|e| format!("Error agregando products.wholesale_min_qty: {e}"))?;
    }
    if !has_column(conn, "products", "wholesale_price")? {
        conn.execute_batch("ALTER TABLE products ADD COLUMN wholesale_price INTEGER;")
            .map_err(|e| format!("Error agregando products.wholesale_price: {e}"))?;
    }

    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS held_carts (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            folio         TEXT NOT NULL UNIQUE,
            cart_type     TEXT NOT NULL CHECK (cart_type IN ('HOLD', 'QUOTE')),
            customer_name TEXT,
            notes         TEXT,
            total         INTEGER NOT NULL CHECK (total >= 0),
            created_at    TEXT NOT NULL DEFAULT (datetime('now')),
            expires_at    TEXT
        );

        CREATE TABLE IF NOT EXISTS held_cart_items (
            id                    INTEGER PRIMARY KEY AUTOINCREMENT,
            held_cart_id          INTEGER NOT NULL REFERENCES held_carts(id) ON DELETE CASCADE,
            product_id            INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
            product_name_snapshot TEXT NOT NULL,
            quantity              REAL NOT NULL CHECK (quantity > 0),
            unit_price            INTEGER NOT NULL CHECK (unit_price >= 0),
            is_wholesale          INTEGER NOT NULL DEFAULT 0 CHECK (is_wholesale IN (0, 1)),
            subtotal              INTEGER NOT NULL CHECK (subtotal >= 0)
        );

        CREATE INDEX IF NOT EXISTS idx_held_carts_type ON held_carts(cart_type);
        CREATE INDEX IF NOT EXISTS idx_held_cart_items_cart_id ON held_cart_items(held_cart_id);

        PRAGMA user_version = 5;
        ",
    )
    .map_err(|e| format!("Error ejecutando migración v5 (mayoreo y carritos en espera): {e}"))?;

    Ok(())
}
