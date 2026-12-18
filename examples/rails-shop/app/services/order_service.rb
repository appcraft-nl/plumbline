class OrderService
  def call(order)
    Billing::Invoice.create!(order: order)
    Payments::Gateway.charge(order)
  end
end
