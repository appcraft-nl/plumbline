package com.acme.shop.model;

import java.util.List;
// Wrong way: the model reaches up into the web layer.
import com.acme.shop.web.Json;

public record Order(String id, List<Money> lines) {
    public Money total() {
        return Money.ZERO;
    }

    public String toJson() {
        return Json.write(this);
    }
}
