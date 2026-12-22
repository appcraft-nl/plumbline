// Lets the editor type-check the adapters without installing Node's types.
declare module 'node:fs' {
  export function appendFileSync(path: string, data: string): void;
}
