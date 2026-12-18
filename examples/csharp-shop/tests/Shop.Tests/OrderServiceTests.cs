using Shop.Web;

namespace Shop.Tests;

public class OrderServiceTests
{
    public void Places() => new OrdersController().Checkout("1");
}
