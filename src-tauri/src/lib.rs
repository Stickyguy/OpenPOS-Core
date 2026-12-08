pub mod commands;
pub mod db;
pub mod models;
pub mod printer;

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
            commands::printer::get_settings,
            commands::printer::save_settings,
            commands::printer::list_printers,
            commands::printer::print_test_ticket,
            commands::printer::print_sale_ticket,
            commands::printer::print_cash_cut_ticket,
            commands::printer::open_cash_drawer,
            commands::printer::preview_sale_ticket,
            commands::pdf_ticket::save_ticket_pdf,
            commands::pdf_ticket::copy_file_to_clipboard,
            commands::pdf_ticket::reveal_file_in_explorer,
            commands::pdf_ticket::open_whatsapp_chat,
            commands::held_carts::save_held_cart,
            commands::held_carts::get_held_carts,
            commands::held_carts::delete_held_cart,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenPOS");
}
