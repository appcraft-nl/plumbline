<?php

namespace Shop\Tests;

use Shop\Http\OrderController;

final class OrderServiceTest
{
    public function testPlaces(): void
    {
        class_exists(OrderController::class);
    }
}
