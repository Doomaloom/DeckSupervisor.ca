// Local phone companion for scripts/schema-qa.sh. Keep the QA database running
// when the phone disconnects or the preview is restarted.
import http from 'node:http';
import { readFileSync } from 'node:fs';

const upstream = new URL('http://127.0.0.1:18085');
const port = 18089;
const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
const client = readFileSync(new URL('./phone-connection.js', import.meta.url));

const server = http.createServer((req, res) => {
    const { host, origin } = req.headers;
    if (!hosts.has(host) || (origin && origin !== 'http://' + host)) {
        return res.writeHead(403).end();
    }
    if (req.url === '/__phone/connection.js') {
        return res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(client);
    }
    if (req.url === '/__phone/live') {
        // Frequent small writes keep the forwarded socket active while someone
        // types. EventSource also reconnects after a phone network change.
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
        res.write('retry: 1200\n\ndata: connected\n\n');
        const pulse = setInterval(() => res.write('data: connected\n\n'), 4500);
        res.once('close', () => clearInterval(pulse));
        return;
    }

    const headers = { ...req.headers, host: upstream.host, 'accept-encoding': 'identity' };
    // Only translate the exact phone origin checked above. Missing origins
    // stay missing so the API still applies its normal write checks.
    if (origin) headers.origin = upstream.origin;
    const proxy = http.request(upstream, { path: req.url, method: req.method, headers }, response => {
        const status = response.statusCode;
        const output = { ...response.headers };
        if (req.url.startsWith('/api/auth/sign-in')) console.log('Sign-in HTTP', status);
        if (!output['content-type']?.startsWith('text/html')) {
            res.writeHead(status, output);
            response.pipe(res);
            return;
        }
        delete output['content-length'];
        delete output.etag;
        output['cache-control'] = 'no-store';
        let html = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { html += chunk; });
        response.on('end', () => res.writeHead(status, output).end(
            html.replace('</head>', '<script defer src="/__phone/connection.js"></script></head>'),
        ));
    });
    proxy.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end('The local preview is offline.');
    });
    res.on('close', () => proxy.destroy());
    req.pipe(proxy);
});
server.keepAliveTimeout = 65000;
server.listen(port, '127.0.0.1', () => console.log('Phone preview ready on port', port));
