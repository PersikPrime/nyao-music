import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe } from 'node:diagnostics_channel';

// Keep connection events local to the stream request that opened the socket.
// Reused connections have no lookup/handshake sample. No URLs, IPs or headers are recorded.
const active = new AsyncLocalStorage();
subscribe('net.client.socket', ({ socket }) => {
  const row = active.getStore();
  if (!row || row.closed) return;
  const start = performance.now();
  let resolved = start;
  socket.once('lookup', error => {
    if (error || row.closed) return;
    resolved = performance.now();
    row.dns = (row.dns || 0) + Math.round(resolved - start);
  });
  socket.once('connect', () => {
    if (!row.closed) row.tcp = (row.tcp || 0) + Math.round(performance.now() - resolved);
  });
});

export function streamTiming(send, fn) {
  if (!send) return fn(null);
  const started = performance.now();
  const row = {};
  const mark = (key, value = Math.round(performance.now() - started)) => {
    if (!row.closed) row[key] = value;
  };
  const flush = () => {
    if (row.closed) return;
    const { closed, ...data } = row;
    row.closed = true;
    try { send(data); } catch { /* Window may have closed during the fetch. */ }
  };
  const publish = (bytes, elapsed) => {
    mark('firstChunk');
    if (elapsed > 0) mark('kbps', Math.round(bytes * 8 / elapsed));
    flush();
  };
  const fail = stage => { mark('failure', stage); flush(); };
  return active.run(row, () => fn({ mark, publish, fail }));
}

export function firstChunk(body, timing) {
  if (!body || !timing) return body;
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await reader.read();
      if (done) controller.close();
      else {
        timing.publish();
        controller.enqueue(value);
      }
    },
    cancel(reason) { return reader.cancel(reason); }
  });
}
