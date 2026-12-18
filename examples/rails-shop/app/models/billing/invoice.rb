module Billing
  class Invoice < ApplicationRecord
    belongs_to :order

    # LineItem is Billing::LineItem; Order::STATUSES is defined in order.rb.
    def lines
      [LineItem.new(status: Order::STATUSES.first)]
    end
  end
end
