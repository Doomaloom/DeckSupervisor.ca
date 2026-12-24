// Companion to the disposable scripts/schema-qa.sh stack on its default port.
import { cpSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import react from '@vitejs/plugin-react';
import { PASSWORD } from './fixture.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.env.QA_PHONE_PORT || 18089);
const upstream = process.env.QA_VITE_URL || 'http://127.0.0.1:18085';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(upstream)) throw new Error('Expected the local QA server');
const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
const client = readFileSync(new URL('./phone-connection.js', import.meta.url));
const config = {
    root,
    configFile: false,
    envDir: false,
    build: { outDir: 'dist-phone' },
};

let roster = null;
if (process.argv.includes('--build')) {
    // Keep the public QA fixture and phone script out of production builds.
    await build({
        ...config,
        define: {
            'import.meta.env.VITE_SYNTHETIC_AUTH': JSON.stringify('true'),
            'import.meta.env.VITE_PHONE_FIXTURE': JSON.stringify(PASSWORD),
        },
        plugins: [react(), {
            name: 'phone-connection',
            transformIndexHtml: () => [{ tag: 'script', attrs: { defer: true, src: '/__phone/connection.js' } }],
        }],
    });
    cpSync(new URL('../../../docs/ux-lab/sign-in/', import.meta.url),
        new URL('../../dist-phone/design/sign-in/', import.meta.url), { recursive: true });
} else {
    if (process.argv.includes('--seed')) {
        // The shared fixture helper verifies the disposable database before writing.
        const { seedPhonePreview } = await import('./phone-seed.mjs');
        roster = await seedPhonePreview();
    }
    const server = await preview({
        ...config,
        preview: {
            host: '127.0.0.1', port, strictPort: true, cors: false,
            proxy: { '/api': { target: upstream, changeOrigin: true } },
        },
        plugins: [{
            name: 'local-phone',
            configurePreviewServer(server) {
                server.middlewares.use(phoneRequests);
            },
        }],
    });
    server.httpServer.keepAliveTimeout = 65000;
    console.log('Phone preview ready on port', port);
}

function phoneRequests(req, res, next) {
    const { host, origin } = req.headers;
    if (!hosts.has(host) || (origin && origin !== 'http://' + host)) {
        return res.writeHead(403).end();
    }
    if (req.url === '/__phone/roster') {
        return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(roster));
    }
    if (req.url === '/__phone/connection.js') {
        return res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(client);
    }
    if (req.url === '/__phone/live') {
        // Keep the forwarded socket active while someone types on the phone.
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
        res.write('retry: 1200\n\ndata: connected\n\n');
        const pulse = setInterval(() => res.write('data: connected\n\n'), 4500);
        res.once('close', () => clearInterval(pulse));
        return;
    }

    // Translate only the exact phone origin checked above. Missing origins
    // stay missing so the API still applies its normal write checks.
    if (origin) req.headers.origin = upstream;
    if (req.url.startsWith('/api/auth/sign-in')) {
        res.once('finish', () => console.log('Sign-in HTTP', res.statusCode));
    }
    next();
}
