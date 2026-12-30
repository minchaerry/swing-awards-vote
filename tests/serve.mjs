// 로컬 검증용 서버: 정적 파일 + 실제 Pages Functions 모듈을 node:sqlite D1 어댑터로 실행
// 사용: node tests/serve.mjs [port] [admin_password]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createD1 } from './d1.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.argv[2] || 8787);
const ADMIN_PASSWORD = process.argv[3] || 'test-pass-1234';
const SCHEMA_PATH = path.join(ROOT, 'schema.sql');

const env = {
  DB: createD1(SCHEMA_PATH),
  ADMIN_PASSWORD: ADMIN_PASSWORD,
  TOKEN_SECRET: 'local-test-secret',
};

const ROUTES = [
  { method: 'GET', re: /^\/api\/config\/?$/, mod: '../functions/api/config.js', fn: 'onRequestGet' },
  { method: 'POST', re: /^\/api\/votes\/?$/, mod: '../functions/api/votes.js', fn: 'onRequestPost' },
  { method: 'GET', re: /^\/api\/results\/?$/, mod: '../functions/api/results.js', fn: 'onRequestGet' },
  { method: 'POST', re: /^\/api\/admin\/login\/?$/, mod: '../functions/api/admin/login.js', fn: 'onRequestPost' },
  { method: 'POST', re: /^\/api\/admin\/logout\/?$/, mod: '../functions/api/admin/logout.js', fn: 'onRequestPost' },
  { method: 'PUT', re: /^\/api\/admin\/config\/?$/, mod: '../functions/api/admin/config.js', fn: 'onRequestPut' },
  { method: 'GET', re: /^\/api\/admin\/votes\/?$/, mod: '../functions/api/admin/votes/index.js', fn: 'onRequestGet' },
  { method: 'POST', re: /^\/api\/admin\/votes\/?$/, mod: '../functions/api/admin/votes/index.js', fn: 'onRequestPost' },
  {
    method: 'DELETE',
    re: /^\/api\/admin\/votes\/(\d+)\/?$/,
    mod: '../functions/api/admin/votes/[id].js',
    fn: 'onRequestDelete',
    param: 'id',
    paramIndex: 1,
  },
];

const loaded = [];
for (const route of ROUTES) {
  const mod = await import(new URL(route.mod, import.meta.url).href);
  loaded.push(Object.assign({}, route, { handler: mod[route.fn] }));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let rel;
  if (pathname === '/' || pathname === '/index.html') rel = 'index.html';
  else if (pathname === '/results' || pathname === '/results/') rel = 'results.html';
  else if (pathname === '/admin' || pathname === '/admin/') rel = 'admin.html';
  else if (pathname === '/reveal' || pathname === '/reveal/') rel = 'reveal.html';
  else rel = pathname.replace(/^\/+/, '');

  const filePath = path.resolve(ROOT, rel);
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (rel.startsWith('tests/') || rel.startsWith('.git/') || rel.includes('/.')) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  fs.stat(filePath, function (err, stat) {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async function (req, res) {
  const url = new URL(req.url, 'http://127.0.0.1:' + PORT);
  const pathname = url.pathname;

  // 테스트 전용 초기화 라우트 (프로덕션 코드 아님)
  if (req.method === 'POST' && pathname === '/__reset') {
    env.DB = createD1(SCHEMA_PATH);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname.startsWith('/api/') || pathname === '/api') {
    let matched = null;
    let params = {};
    for (const route of loaded) {
      if (route.method !== req.method) continue;
      const m = pathname.match(route.re);
      if (m) {
        matched = route;
        if (route.param) params[route.param] = m[route.paramIndex];
        break;
      }
    }
    if (!matched) {
      sendJson(res, 404, { ok: false, error: '찾을 수 없는 주소예요.' });
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const headers = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      headers[key] = Array.isArray(value) ? value.join(', ') : value;
    }
    const init = { method: req.method, headers: headers };
    if (rawBody && req.method !== 'GET' && req.method !== 'HEAD') init.body = rawBody;
    const request = new Request('http://127.0.0.1:' + PORT + req.url, init);
    try {
      const response = await matched.handler({ request: request, env: env, params: params });
      const outHeaders = {};
      response.headers.forEach(function (value, key) {
        if (key.toLowerCase() === 'set-cookie') return;
        outHeaders[key] = value;
      });
      if (typeof response.headers.getSetCookie === 'function') {
        const cookies = response.headers.getSetCookie();
        if (cookies.length) outHeaders['set-cookie'] = cookies;
      }
      res.writeHead(response.status, outHeaders);
      res.end(await response.text());
    } catch (err) {
      console.error('[serve] handler error', err);
      sendJson(res, 500, { ok: false, error: '서버 오류: ' + String(err && err.message) });
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    res.end('Method not allowed');
    return;
  }
  serveStatic(req, res, pathname);
});

server.listen(PORT, '127.0.0.1', function () {
  console.log('swing-awards-vote test server listening on http://127.0.0.1:' + PORT);
});
