package com.acme.shop.service;

import com.acme.shop.web.OrderController;

class OrderServiceTest {
    void places() {
        new OrderController().checkout("1");
    }
}
