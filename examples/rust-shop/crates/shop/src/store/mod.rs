mod memory;

use std::collections::HashMap;

use crate::domain::order::Order;
use shop_money::Money;

#[derive(Default)]
pub struct Store {
    orders: HashMap<String, Order>,
    total: Money,
}

impl Store {
    pub fn save(&mut self, order: Order) {
        self.total = Money(self.total.0 + memory::price(&order));
        self.orders.insert(order.id.clone(), order);
    }
}
