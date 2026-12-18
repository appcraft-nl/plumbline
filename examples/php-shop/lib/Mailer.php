<?php

// Loaded through the Composer classmap, not PSR-4.
namespace Shop\Mail;

final class Mailer
{
    public function send(string $id, \Shop\Domain\Money $amount): void {}
}
