use shop_money::Money;

#[test]
fn zero() {
    assert_eq!(Money::default(), Money(0));
}
