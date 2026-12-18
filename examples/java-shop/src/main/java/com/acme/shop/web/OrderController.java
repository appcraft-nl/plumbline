package com.acme.shop.web;

import com.acme.shop.service.OrderService;
import com.acme.shop.service.OrderService.Receipt;

public class OrderController {
    private final OrderService service = new OrderService();

    public String checkout(String id) {
        Receipt receipt = service.place(id);
        return Json.write(receipt.total());
    }
}
