pub mod commands;
pub mod db;
pub mod models;

use commands::DbState;
use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("No se pudo resolver app_data_dir: {e}"))?;
            let db_path = data_dir.join("openpos.db");
            let conn = db::init_db(&db_path)?;
            app.manage(DbState(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_categories,
            commands::create_category,
            commands::get_products,
            commands::create_product,
            commands::update_product,
            commands::toggle_product_status,
            commands::adjust_stock,
            commands::get_product_kardex,
            commands::sales::find_product_by_barcode,
            commands::sales::get_quick_access_products,
            commands::sales::create_sale,
            commands::sales::cancel_sale,
            commands::sales::get_recent_sales,
            commands::cash::get_active_cash_session,
            commands::cash::open_cash_session,
            commands::cash::get_cash_session_summary,
            commands::cash::close_cash_session,
            commands::cash::get_closed_cash_sessions,
            commands::cash::get_low_stock_products,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenPOS");
}
