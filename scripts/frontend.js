const fs = require('fs');
const http = require('http');
const path = require('path');
const QRCode = require('qrcode');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const FALLBACK_FILE = path.join(ROOT, 'data', 'fallback-2025-05.json');
const PORT = Number(process.env.FRONTEND_PORT) || 4173;
const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((request, response) => {
  let url;
  let pathname;
  try {
    url = new URL(request.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400).end('Solicitud inválida.');
    return;
  }

  if (pathname === '/runtime-config.js') {
    const apiUrl = process.env.API_URL || 'http://localhost:3000/api';
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    response.end(`window.ECONOVA_API_URL = ${JSON.stringify(apiUrl)};`);
    return;
  }

  if (pathname === '/demo-qr') {
    const text = url.searchParams.get('text') || '';
    if (!text || text.length > 200) {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Contenido QR inválido.');
      return;
    }

    QRCode.toString(text, { type: 'svg', margin: 1, color: { dark: '#17392c', light: '#ffffff' } })
      .then((svg) => {
        response.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
        response.end(svg);
      })
      .catch((error) => {
        console.error('[frontend] No se pudo generar el código QR:', error);
        response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No se pudo generar el código QR.');
      });
    return;
  }

  const requestedFile = pathname === '/demo-data/fallback-2025-05.json'
    ? FALLBACK_FILE
    : path.resolve(PUBLIC_DIR, `.${pathname === '/' ? '/index.html' : pathname}`);
  const allowedFile = requestedFile === FALLBACK_FILE
    || requestedFile.startsWith(`${PUBLIC_DIR}${path.sep}`);

  if (!allowedFile || !fs.existsSync(requestedFile) || !fs.statSync(requestedFile).isFile()) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado.');
    return;
  }

  response.writeHead(200, {
    'Content-Type': CONTENT_TYPES[path.extname(requestedFile)] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(requestedFile).pipe(response);
});

server.listen(PORT, () => {
  console.log(`Frontend Cartagena Circular: http://localhost:${PORT}`);
  console.log(`API configurada en: ${process.env.API_URL || 'http://localhost:3000/api'}`);
});
