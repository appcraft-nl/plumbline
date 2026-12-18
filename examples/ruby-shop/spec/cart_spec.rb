require "shop"

RSpec.describe Shop::Cart do
  it("totals") { expect(Shop::Cart.new([1, 2]).total).to eq(3) }
end
