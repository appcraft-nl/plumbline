using System.Collections.Generic;
using Shop.Data.Sql;

namespace Shop.Data
{
    using Shop.Domain;

    public class OrderRepository
    {
        private readonly List<Order> _orders = new();

        public void Save(Order order)
        {
            _orders.Add(order);
            Queries.Log(Queries.Insert);
        }
    }
}
