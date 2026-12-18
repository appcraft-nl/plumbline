class OrdersController < ApplicationController
  def create
    OrderService.new.call(Order.find(params[:id]))
    head :created
  end
end
