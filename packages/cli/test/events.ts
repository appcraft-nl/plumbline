// Test helper: the server-sent events a page receives from a live server's /events, as [event, data] pairs.
import { request } from 'node:http';

export function subscribe(url: string) {
  const events: [string, unknown][] = [];
  let buffer = '';
  const req = request(new URL('events', url), (res) => {
    res.setEncoding('utf8').on('data', (chunk: string) => {
      buffer += chunk;
      for (let i; (i = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(i + 2)) {
        const lines = buffer.slice(0, i).split('\n');
        const data = lines.find((l) => l.startsWith('data: '));
        if (data) events.push([lines.find((l) => l.startsWith('event: '))?.slice(7) ?? 'message', JSON.parse(data.slice(6))]);
      }
    });
  });
  req.on('error', () => {}).end();
  return { events, close: () => req.destroy() };
}
