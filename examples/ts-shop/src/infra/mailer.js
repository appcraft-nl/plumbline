const { formatPrice } = require('../domain/pricing');

exports.sendReceipt = async (order) => console.log(`receipt for ${order.id}: ${formatPrice(1)}`);
