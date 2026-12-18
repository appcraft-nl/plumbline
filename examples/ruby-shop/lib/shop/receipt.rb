module Shop
  class Receipt
    def to_json(*)
      JSON.generate(lines: [])
    end
  end
end
