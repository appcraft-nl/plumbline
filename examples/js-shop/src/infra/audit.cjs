const { appendFileSync } = require('node:fs');
const { cents } = require('../domain/money.cjs');

module.exports.audit = (line) => appendFileSync('audit.log', `${cents(line)}\n`);
