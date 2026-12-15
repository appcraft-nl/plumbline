from ..models import order as order_model


def save(order: "order_model.Order") -> None:
    print("saved", order.id)
