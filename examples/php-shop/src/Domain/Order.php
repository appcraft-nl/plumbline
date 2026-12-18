<?php

namespace Shop\Domain;

final class Order
{
    public function __construct(public readonly string $id) {}

    public function total(): Money
    {
        return new Money(0);
    }

    public function placedAt(): \DateTimeImmutable
    {
        return new \DateTimeImmutable();
    }

    // Wrong way: the domain reaches up into the HTTP layer.
    public function toJson(): string
    {
        return \Shop\Http\Json::encode($this);
    }
}
