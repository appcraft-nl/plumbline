import { createConnection } from 'node:net';

const HOST = 'pager.clinic.local';
const PORT = 7070;

export function page(pager: string, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(PORT, HOST, () => socket.end(`${pager} ${message}\n`, resolve));
    socket.on('error', reject);
  });
}
