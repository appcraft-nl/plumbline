<?php

require 'src/Support/functions.php';

echo \Shop\Support\money_format((new \Shop\Domain\Money(100))->cents);
