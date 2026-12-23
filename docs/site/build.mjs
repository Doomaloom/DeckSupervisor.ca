import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';

const root = fileURLToPath(new URL('../', import.meta.url));
const renderer = new MarkdownIt({ html: false });
const escape = renderer.utils.escapeHtml;
const repository = 'https://github.com/Doomaloom/DeckSupervisor.ca/blob/optimize/';
const sections = {
    architecture: 'Architecture', design: 'Design', 'ux-lab': 'UX lab',
    'swimming-rebuild': 'Rebuild', qa: 'QA', 'backend-rewrite': 'Backend',
    'frontend-refactor': 'Frontend', pdf: 'Printing',
};
const highlights = [
    ['workflow-code-guide.md.html', 'Follow a workflow', 'From screen to source', 'Where the app loads, checks and saves data.'],
    ['workflow-optimization.html', 'Performance', 'Speed improvements', 'Compare timings, API calls and the code behind them.'],
    ['design/index.html', 'Data model', 'Swimming design', 'Explore the database diagram and feature guides.'],
    ['architecture/index.html', 'Engineering', 'Architecture', 'Trace a request through the browser, API and database.'],
];

function list(dir = '') {
    return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
        if (entry.name.startsWith('.') || ['site', 'node_modules', 'dist'].includes(entry.name)) return [];
        const file = path.posix.join(dir, entry.name);
        if (entry.isDirectory()) return list(file);
        if (!entry.isFile() || ['package.json', 'package-lock.json'].includes(file)) return [];
        return /\.(md|html|css|js|svg|png|webp|woff2|pdf|csv|json|txt|sql|py|sh|in)$/.test(file) ? [file] : [];
    });
}

// Preserve existing interactive guides and their relative asset paths. A Markdown
// page can sit beside a hand-built HTML guide with the same base name.
function resolveLink(file, href, files) {
    if (/^(?:[a-z]+:|\/|#)/i.test(href)) return href;
    const [, target, suffix] = href.match(/^([^?#]*)(.*)$/);
    const location = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
    if (location.startsWith('../')) {
        return repository + path.posix.normalize('docs/' + location) + suffix;
    }
    if (target.endsWith('.md') && files.has(location)) return target + '.html' + suffix;
    return href;
}

function article(file, text, files) {
    const tokens = renderer.parse(text, {});
    const headings = [];
    const counts = new Map();
    for (const [i, token] of tokens.entries()) {
        if (token.type === 'heading_open') {
            const label = tokens[i + 1].content.replace(/[\x60*]/g, '');
            const slug = label.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s+/g, '-');
            const n = counts.get(slug) || 0;
            token.attrSet('id', n ? slug + '-' + n : slug);
            counts.set(slug, n + 1);
            headings.push(label);
        }
        for (const child of token.children ?? []) {
            const attr = child.type === 'image' ? 'src' : 'href';
            const href = child.attrGet(attr);
            if (href) child.attrSet(attr, resolveLink(file, href, files));
        }
    }
    const title = headings[0] || path.basename(file, '.md');
    const html = renderer.renderer.render(tokens, renderer.options, {});
    return { title, headings, html };
}

function page(title, body, prefix = '') {
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)} · DeckSupervisor</title>
<link rel="icon" href="${prefix}architecture/assets/mark.png">
<link rel="stylesheet" href="${prefix}library.css"></head>
<body><header><div class="wrap"><a href="${prefix}index.html" class="brand">
<img width="31" height="31" src="${prefix}architecture/assets/mark.png" alt="">DeckSupervisor <span>Docs</span></a>
<a href="${prefix}index.html#library">Browse all ↘</a></div></header>
<main class="wrap">${body}</main></body></html>`;
}

function home(entries) {
    const groups = [...new Set(entries.map(e => e.section))].sort();
    return page('Documentation', `
<section class="intro"><p class="label">Field guide</p><h1>Documentation</h1>
<label class="search"><span aria-hidden="true">⌕</span><input type="search" id="search" aria-label="Search documentation"
placeholder="Search guides, topics and files" autocomplete="off"><kbd>/</kbd></label></section>
<section id="featured" aria-label="Start here">${highlights.map(([url, tag, title, desc]) =>
    `<a class="card" href="${url}"><span class="label">${tag}<b>↗</b></span><strong>${title}</strong><span>${desc}</span></a>`
).join('')}</section>
<section id="library"><div class="tools"><h2>Library</h2><span id="count" role="status">${entries.length} documents</span>
<select aria-label="Filter by section"><option value="">All sections</option>
${groups.map(g => `<option>${escape(g)}</option>`).join('')}</select></div>
<div id="entries">${entries.map(({ title, url, section, keywords, type }) =>
    `<a href="${escape(url)}" data-section="${escape(section)}" data-search="${escape(keywords)}">
    <span>${escape(section)}</span><strong>${escape(title)}</strong><small>${type} ↗</small></a>`
).join('')}</div><p id="empty" hidden>No matches. Try a shorter search or change the section.</p>
</section><script src="library.js"></script>`);
}

export function build() {
    const files = new Set(list());
    const entries = [];
    const dist = path.join(root, 'dist');
    mkdirSync(dist, { recursive: true });
    for (const name of ['library.css', 'library.js']) cpSync(path.join(root, 'site', name), path.join(dist, name));
    for (const file of files) {
        const source = path.join(root, file);
        const dest = path.join(dist, file);
        mkdirSync(path.dirname(dest), { recursive: true });
        cpSync(source, dest);
        const section = sections[file.split('/')[0]] ?? 'Workflows';
        if (file.endsWith('.md')) {
            const { title, headings, html } = article(file, readFileSync(source, 'utf8'), files);
            const prefix = '../'.repeat(file.split('/').length - 1);
            const content = `<article><p class="label">${escape(section)}</p>${html}
                <footer><a href="${prefix}index.html#library">← Back to library</a>
                <a href="${escape(path.basename(file))}">Markdown source</a></footer></article>`;
            writeFileSync(dest + '.html', page(title, content, prefix));
            entries.push({ title, section, url: file + '.html', keywords: [file, ...headings].join(' '), type: 'Guide' });
        } else if (file.endsWith('.html')) {
            const title = readFileSync(source, 'utf8').match(/<title>(.*?)<\/title>/is)?.[1] || file;
            entries.push({ title: renderer.utils.unescapeAll(title), section, url: file, keywords: file, type: 'HTML' });
        }
    }
    entries.sort((a, b) => a.title.localeCompare(b.title));
    writeFileSync(path.join(dist, 'index.html'), home(entries));
    console.log('Built', entries.length, 'documents in docs/dist');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build();
