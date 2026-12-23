// Loaded only by the local phone preview. Never replay a sign-in or write
// after losing the tunnel, since the server may already have received it.
(() => {
    const banner = document.createElement('div');
    banner.setAttribute('role', 'status');
    banner.style.cssText = 'position:fixed;inset:0 0 auto;z-index:2147483647;background:#783400;color:white;text-align:center;padding:12px;font:600 15px system-ui;pointer-events:none';
    banner.textContent = 'Connection lost. Open Rex on your phone, then return here.';
    banner.hidden = true;
    document.body.append(banner);
    let source;
    let timeout;
    function watch() {
        source?.close();
        source = new EventSource('/__phone/live');
        source.onmessage = () => {
            banner.hidden = true;
            clearTimeout(timeout);
            timeout = setTimeout(() => {
                banner.hidden = false;
                watch();
            }, 12000);
        };
        source.onerror = () => { banner.hidden = false; };
    }
    window.addEventListener('pageshow', watch);
    window.addEventListener('pagehide', () => {
        clearTimeout(timeout);
        source?.close();
    });
})();
