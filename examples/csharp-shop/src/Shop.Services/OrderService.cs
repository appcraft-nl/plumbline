using Shop.Data;
using Shop.Domain;

namespace Shop.Services;

public class OrderService
{
    private readonly OrderRepository _orders = new();

    public Order Place(string id)
    {
        var order = new Order(id);
        _orders.Save(order);
        return order;
    }
}
