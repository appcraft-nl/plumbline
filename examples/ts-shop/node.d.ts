// Lets the editor type-check db.ts without installing Node's types.
declare module 'node:fs' {
  export function appendFileSync(path: string, data: string): void;
}
