// Local dev server: serves ./app and routes /api/* to the same handlers Azure uses.
// Usage: ADMIN_PASSWORD=secret node scripts/dev-server.js   (then open http://localhost:4280)
const http = require('http');
const fs = require('fs');
const path = require('path');
process.env.DEV_DATA_FILE = process.env.DEV_DATA_FILE || path.join(__dirname, '..', '.dev-data.json');
const { routes } = require('../api/src/lib/handlers');

const APP = path.join(__dirname, '..', 'app');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon' };
const PORT = process.env.PORT || 4280;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    const handler = routes[`${req.method} ${url.pathname.slice(5)}`];
    if (!handler) return send(res, 404, { error: 'Not found' });
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch {}
    try {
      const out = await handler({ method: req.method, body, headers: { 'x-auth-token': req.headers['x-auth-token'] }, query: Object.fromEntries(url.searchParams) });
      return send(res, out.status, out.body);
    } catch (err) {
      console.error(err);
      return send(res, 500, { error: 'Server error' });
    }
  }
  let file = path.join(APP, path.normalize(url.pathname));
  if (!file.startsWith(APP) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(APP, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`Boardroom Quest running at http://localhost:${PORT}`));

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
