package com.acme.shop.service;

import java.util.List;
import com.acme.shop.model.*;
import com.acme.shop.store.OrderStore;

public class OrderService {
    public record Receipt(Money total) {}

    private final OrderStore store = new OrderStore();

    public Receipt place(String id) {
        Order order = new Order(id, List.of());
        store.save(order);
        return new Receipt(order.total());
    }
}
