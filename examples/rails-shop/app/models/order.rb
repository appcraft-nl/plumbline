class Order < ApplicationRecord
  include Trackable

  STATUSES = %w[open paid].freeze

  # Wrong way: the model reaches up into a controller.
  def path
    OrdersController.helpers.order_path(self)
  end
end
