const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const PORT = Number(process.env.PORT || 8787);
const ROOT = __dirname;
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon' };

const server = http.createServer((req, res) => {
  const requestPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const relative = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
  const file = path.resolve(ROOT, relative);
  if (!file.startsWith(ROOT + path.sep)) return res.writeHead(403).end('Forbidden');
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
});

const wss = new WebSocket.Server({ server, path: '/ws' });
const rooms = new Map();
function send(ws, data) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function peers(room, except) { return [...(rooms.get(room) || [])].filter(peer => peer !== except); }
wss.on('connection', (ws, req) => {
  const query = new URL(req.url, `http://${req.headers.host}`).searchParams;
  ws.room = query.get('room') || 'A7K2'; ws.userId = query.get('userId') || `guest-${Date.now()}`;
  if (!rooms.has(ws.room)) rooms.set(ws.room, new Set());
  rooms.get(ws.room).add(ws);
  send(ws, { type:'connected', room:ws.room, members:[...rooms.get(ws.room)].map(peer => peer.userId) });
  peers(ws.room, ws).forEach(peer => send(peer, { type:'member-joined', userId:ws.userId }));
  ws.on('message', raw => {
    let data; try { data = JSON.parse(raw.toString()); } catch { return; }
    if (!data || typeof data.type !== 'string') return;
    const message = { ...data, senderId: ws.userId };
    peers(ws.room, ws).forEach(peer => send(peer, message));
  });
  ws.on('close', () => { const set = rooms.get(ws.room); set?.delete(ws); peers(ws.room, ws).forEach(peer => send(peer, { type:'member-left', userId:ws.userId })); if (set?.size === 0) rooms.delete(ws.room); });
});
server.listen(PORT, '0.0.0.0', () => console.log(`reelroom running on port ${PORT}`));
