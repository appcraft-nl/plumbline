// Lets the editor type-check the adapters without installing Node's types.
declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
declare module 'node:net' {
  export interface Socket {
    end(data: string, callback: () => void): void;
    on(event: 'error', listener: (error: Error) => void): this;
  }
  export function createConnection(port: number, host: string, listener: () => void): Socket;
}
