// Receive HTTPS requests from Tailscale Serve on two loopback-only ports.
// Keep Rex and ordinary localhost previews working independently.
import { execFileSync } from 'node:child_process';
import { createServer, request } from 'node:http';

const [cli, socket] = process.argv.slice(2);
const status = JSON.parse(execFileSync(cli, ['--socket=' + socket, 'status', '--json'], { encoding: 'utf8' }));
const hostname = status.Self?.DNSName?.replace(/\.$/, '');
const owner = status.User?.[status.Self?.UserID]?.LoginName;
if (status.BackendState !== 'Running' || !owner || !hostname) {
    throw new Error('Sign in to Tailscale with a personal account before starting private previews.');
}

function serve({ listenPort, localPort, host, docs = false }) {
    const localHost = '127.0.0.1:' + localPort;
    createServer((req, res) => {
        // Tailscale Serve supplies a verified identity for personal devices.
        // Reject other tailnet members and requests without an identity.
        if (req.headers['tailscale-user-login'] !== owner || req.headers.host !== host ||
            (req.headers.origin && req.headers.origin !== 'https://' + host)) {
            return res.writeHead(403).end('This preview is private.');
        }
        if (!req.url.startsWith('/')) return res.writeHead(400).end();
        // The direct connection needs no Rex heartbeat or reconnect notice.
        if (!docs && req.url === '/__phone/connection.js') {
            return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('');
        }

        const headers = { host: localHost, 'x-forwarded-proto': 'https' };
        for (const [key, value] of Object.entries(req.headers)) {
            if (['host', 'connection', 'transfer-encoding', 'origin', 'forwarded'].includes(key)
                || key.startsWith('tailscale-') || key.startsWith('x-forwarded-')) continue;
            // Cookies are shared by ports on the same hostname.
            if (docs && (key === 'cookie' || key === 'authorization')) continue;
            headers[key] = value;
        }
        if (req.headers.origin) headers.origin = 'http://' + localHost;

        const upstream = request({
            hostname: '127.0.0.1', port: localPort, path: req.url, method: req.method, headers,
        }, response => {
            res.writeHead(response.statusCode, response.headers);
            response.pipe(res);
        });
        upstream.on('error', () => {
            if (!res.headersSent) res.writeHead(503);
            res.end('Local preview unavailable.');
        });
        res.on('close', () => upstream.destroy());
        req.pipe(upstream);
    }).listen(listenPort, '127.0.0.1', () => console.log('Private preview ready for https://' + host));
}

serve({ listenPort: 18950, localPort: 18089, host: hostname });
serve({ listenPort: 18951, localPort: 18943, host: hostname + ':8443', docs: true });
