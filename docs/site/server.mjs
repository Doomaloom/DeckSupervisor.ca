import { createServer } from 'node:http';
import { createReadStream, statSync, watch } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT || 18943);
const types = {
    '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
    '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.json': 'application/json',
    '.csv': 'text/csv', '.md': 'text/plain', '.txt': 'text/plain',
};

if (process.argv.includes('--dev')) {
    const { build } = await import('./build.mjs');
    build();
    let timer;
    watch(root, { recursive: true }, (_, file) => {
        if (!file || /^(dist|node_modules|[.])/.test(file)) return;
        clearTimeout(timer);
        timer = setTimeout(build, 150);
    });
}

createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
    let route;
    try {
        route = decodeURIComponent(req.url.split('?')[0]);
    } catch {
        return res.writeHead(400).end();
    }
    if (route.includes('\\') || route.includes('\0') || route.split('/').includes('..')) {
        return res.writeHead(400).end();
    }
    if (route.endsWith('/')) route += 'index.html';
    const file = join(root, 'dist', route);
    const info = statSync(file, { throwIfNoEntry: false });
    if (!info?.isFile()) return res.writeHead(404).end('Document not found');
    res.setHeader('Content-Type', types[extname(file)] || 'text/plain');
    res.setHeader('Content-Length', info.size);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`Documentation ready at http://127.0.0.1:${port}/`));
