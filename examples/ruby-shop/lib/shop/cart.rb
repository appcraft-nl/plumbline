require "shop/pricing"

class Shop::Cart
  def initialize(items)
    @items = items
  end

  def total
    Shop::Pricing.total(@items)
  end
end
