from shop.db.session import save
from shop.models.order import Order


def place(order_id: str) -> Order:
    order = Order(order_id)
    save(order)
    return order
