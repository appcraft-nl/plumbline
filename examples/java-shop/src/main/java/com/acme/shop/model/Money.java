package com.acme.shop.model;

import java.math.BigDecimal;

public record Money(BigDecimal amount) implements Comparable<Money> {
    public static final Money ZERO = new Money(BigDecimal.ZERO);

    public int compareTo(Money other) {
        return amount.compareTo(other.amount);
    }
}
