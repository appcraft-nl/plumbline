<?php

namespace Shop\Services;

use Psr\Log\LoggerInterface;
use Shop\Domain\{Order, Money as Cash};
use Shop\Mail\Mailer;
use Shop\Persistence\OrderRepository;

final class OrderService
{
    public function __construct(
        private OrderRepository $orders,
        private Mailer $mailer,
        private LoggerInterface $log,
    ) {}

    public function place(Order $order): Order
    {
        $this->orders->save($order);
        $this->mailer->send($order->id, new Cash(0));
        $this->log->info('placed');
        return $order;
    }
}
