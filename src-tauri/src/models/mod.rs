use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Category {
    pub id: i64,
    pub name: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Product {
    pub id: i64,
    pub barcode: Option<String>,
    pub sku: String,
    pub name: String,
    pub category_id: Option<i64>,
    pub category_name: Option<String>,
    /// Price in centavos (e.g. 1250 = $12.50)
    pub cost_price: i64,
    /// Price in centavos (e.g. 1800 = $18.00)
    pub sale_price: i64,
    pub wholesale_min_qty: Option<f64>,
    /// Wholesale unit price in centavos when quantity >= wholesale_min_qty
    pub wholesale_price: Option<i64>,
    pub stock: f64,
    pub min_stock: f64,
    pub is_service: bool,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProductPayload {
    pub barcode: Option<String>,
    pub sku: String,
    pub name: String,
    pub category_id: Option<i64>,
    pub cost_price: i64,
    pub sale_price: i64,
    #[serde(default)]
    pub wholesale_min_qty: Option<f64>,
    #[serde(default)]
    pub wholesale_price: Option<i64>,
    /// Used only on product creation as initial stock; stock updates go through adjust_stock.
    pub stock: Option<f64>,
    pub min_stock: f64,
    pub is_service: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InventoryMovement {
    pub id: i64,
    pub product_id: i64,
    pub movement_type: String,
    pub quantity: f64,
    pub previous_stock: f64,
    pub new_stock: f64,
    pub reason: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaleItemInput {
    pub product_id: i64,
    pub quantity: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateSalePayload {
    pub items: Vec<SaleItemInput>,
    pub payment_method: String,
    /// Amount received in centavos (validated >= total for CASH; normalized to total otherwise).
    pub amount_paid: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaleItem {
    pub id: i64,
    pub sale_id: i64,
    pub product_id: i64,
    pub product_name_snapshot: String,
    pub quantity: f64,
    pub unit_price: i64,
    pub subtotal: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Sale {
    pub id: i64,
    pub folio: String,
    pub total: i64,
    pub payment_method: String,
    pub amount_paid: i64,
    pub change_given: i64,
    pub status: String,
    pub cash_session_id: Option<i64>,
    pub cancelled_at: Option<String>,
    pub cancellation_reason: Option<String>,
    pub created_at: String,
    pub items: Vec<SaleItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CashSession {
    pub id: i64,
    pub opened_at: String,
    pub closed_at: Option<String>,
    pub opening_amount: i64,
    pub expected_cash: Option<i64>,
    pub counted_cash: Option<i64>,
    pub difference: Option<i64>,
    pub status: String,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CashSessionSummary {
    pub session: CashSession,
    pub cash_sales: i64,
    pub card_sales: i64,
    pub transfer_sales: i64,
    pub other_sales: i64,
    pub total_sales: i64,
    pub completed_count: i64,
    pub cancelled_count: i64,
    pub cancelled_total: i64,
    pub expected_cash: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HeldCartItem {
    pub id: i64,
    pub held_cart_id: i64,
    pub product_id: i64,
    pub product_name_snapshot: String,
    pub quantity: f64,
    pub unit_price: i64,
    pub is_wholesale: bool,
    pub subtotal: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HeldCart {
    pub id: i64,
    pub folio: String,
    pub cart_type: String,
    pub customer_name: Option<String>,
    pub notes: Option<String>,
    pub total: i64,
    pub created_at: String,
    pub expires_at: Option<String>,
    pub items: Vec<HeldCartItem>,
}
