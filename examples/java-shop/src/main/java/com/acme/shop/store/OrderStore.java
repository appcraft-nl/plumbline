package com.acme.shop.store;

import static com.acme.shop.model.Money.ZERO;

import java.util.ArrayList;
import java.util.List;
import com.acme.shop.model.Order;

public class OrderStore {
    private final List<Order> orders = new ArrayList<>();

    public void save(Order order) {
        if (order.total().compareTo(ZERO) >= 0) orders.add(order);
    }
}
