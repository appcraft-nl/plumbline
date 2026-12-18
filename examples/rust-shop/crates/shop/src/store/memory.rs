use super::super::domain::order::Order;

pub fn price(order: &Order) -> i64 {
    order.lines.len() as i64
}

mod cache {
    // Relative to this inline module: super::super is the store module.
    use super::super::Store;

    pub fn warm(_store: &Store) {}
}
