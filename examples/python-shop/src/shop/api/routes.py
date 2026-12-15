from shop.services import orders
from ..models.order import Order
import json


def create(payload: str) -> Order:
    return orders.place(json.loads(payload)["id"])
