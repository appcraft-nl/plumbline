<?php

namespace Shop\Domain;

final class Money
{
    public function __construct(public readonly int $cents) {}
}
