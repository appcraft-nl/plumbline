use crate::domain::{order::Order, self};
use crate::store::Store;

pub fn serve() {
    let mut store = Store::default();
    store.save(Order::new("1"));
    domain::log("served");
}
