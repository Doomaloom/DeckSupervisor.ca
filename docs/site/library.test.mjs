import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const home = readFileSync(new URL('index.html', dist), 'utf8');

test('all featured and indexed pages are present in the static build', () => {
    const entries = [...home.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
    assert.ok(entries.length > 190);
    for (const href of entries) assert.ok(existsSync(new URL(href, dist)), href);
});

test('source links open the repository and Markdown links stay in the reader', () => {
    const guide = readFileSync(new URL('workflow-code-guide.md.html', dist), 'utf8');
    assert.match(guide, /href="https:\/\/github.com\/Doomaloom\/DeckSupervisor.ca\/blob\/optimize\/frontend\/src\/[^"]+#L\d+"/);
    assert.match(guide, /href="workflow-performance.md.html"/);
    assert.match(guide, /id="import-a-csv-and-sync-a-roster"/);
    assert.ok(existsSync(new URL('workflow-performance.html', dist)));
});

test('the static site excludes local package files and server code', () => {
    for (const file of ['node_modules', 'package.json', 'package-lock.json', 'site/server.mjs']) {
        assert.equal(existsSync(new URL(file, dist)), false);
    }
});
