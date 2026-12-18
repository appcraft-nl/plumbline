using System;
using Shop.Services;
using static Shop.Domain.Money;

namespace Shop.Web;

public class OrdersController
{
    private readonly OrderService _service = new();

    public string Checkout(string id) => Json.Write(_service.Place(id).Total ?? Zero);
}
