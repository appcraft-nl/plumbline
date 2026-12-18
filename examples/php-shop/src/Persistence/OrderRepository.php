<?php

namespace Shop\Persistence;

use Shop\Domain\Order;

require_once __DIR__ . '/../../config/database.php';

final class OrderRepository
{
    /** @var Order[] */
    private array $orders = [];

    public function save(Order $order): void
    {
        $this->orders[$order->id] = $order;
    }
}
