// Server-Sent Events hub. Channels: `order:<id>` (one customer), `staff`, `tables`.
const channels = new Map();

const perIp = new Map(); // open streams per client address - stops one visitor hogging sockets
const MAX_STREAMS_PER_IP = 30;

export function subscribe(channel, req, res, initial) {
  const ip = req.ip || req.socket.remoteAddress || '?';
  if ((perIp.get(ip) || 0) >= MAX_STREAMS_PER_IP) { res.status(429).json({ error: 'Too many open connections.' }); return; }
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  if (initial) res.write(`event: ${initial.event}\ndata: ${JSON.stringify(initial.data)}\n\n`);

  if (!channels.has(channel)) channels.set(channel, new Set());
  const set = channels.get(channel);
  set.add(res);

  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    perIp.set(ip, Math.max(0, (perIp.get(ip) || 1) - 1));
    set.delete(res);
    if (!set.size) channels.delete(channel);
  });
}

export function publish(channel, event, data) {
  const set = channels.get(channel);
  if (!set) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) res.write(payload);
}
