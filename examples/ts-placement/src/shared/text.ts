export const formatEuro = (amount: number) => `€${amount.toFixed(2)}`;

export const formatDay = (date: Date) => date.toISOString().slice(0, 10);

export const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
