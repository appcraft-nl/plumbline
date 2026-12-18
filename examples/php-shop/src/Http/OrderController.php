<?php

namespace Shop\Http;

use Shop\Services\OrderService;
use function Shop\Support\money_format;

final class OrderController
{
    public function __construct(private OrderService $service) {}

    public function checkout(string $id): string
    {
        $order = $this->service->place(new \Shop\Domain\Order($id));
        return Json::encode(money_format($order->total()->cents));
    }
}
