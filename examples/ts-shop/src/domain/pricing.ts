export const price = (n: number) => n * 1.21;
export const formatPrice = (n: number) => `€${price(n).toFixed(2)}`;
