// A server that fails before it listens: launch() must report this, with the output.
console.error('fixture: no data to serve');
process.exit(3);
