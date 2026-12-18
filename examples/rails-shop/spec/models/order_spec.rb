RSpec.describe Order do
  it("has statuses") { expect(Order::STATUSES).to include("open") }
end
