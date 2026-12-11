/**
 * 本地 hook 接收器：验收提交/提问 hook 用。
 *   node scripts/hook-receiver.js
 * 默认监听 127.0.0.1:3799
 */
import http from 'http';

const host = process.env.HOOK_RECEIVER_HOST || '127.0.0.1';
const port = Number(process.env.HOOK_RECEIVER_PORT || 3799);
const secret = process.env.HOOK_SECRET || '';

const server = http.createServer(async (req, res) => {
  if (req.method === 'POST' && (req.url === '/submit' || req.url === '/ask' || req.url === '/hook')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    const got = req.headers['x-hook-secret'] || '';
    if (secret && got !== secret) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'bad secret' }));
      console.log('[reject] bad secret');
      return;
    }
    let parsed;
    try { parsed = JSON.parse(body); } catch { parsed = { raw: body }; }
    console.log('---- hook', new Date().toISOString(), req.url, 'kind=', parsed.kind, 'event=', parsed.event);
    console.log(JSON.stringify(parsed, null, 2).slice(0, 4000));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(port, host, () => {
  console.log(`[hook-receiver] http://${host}:${port}/submit  and /ask`);
});
