'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { createApp } = require('../server/app');

test('public discovery describes only served Directory endpoints', async () => {
    const checked = '2026-12-16T00:00:00.000Z';
    const entry = { kind: 'sites', id: 'fixture', slug: 'fixture', name: 'Fixture page', description: 'A synthetic directory listing',
        website: null, sources: [{ url: 'https://example.test/', checked_at: checked }], last_checked: checked };
    const store = { state: { refreshed_at: checked, status: {} },
        list: kind => !kind || kind === 'sites' ? [entry] : [], start() {} };
    const server = createApp({ auth: null, store }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const get = (path, init) => fetch(new URL(path, origin), { redirect: 'manual', ...init });
    try {
        const discovery = await get('/.well-known/agent.json');
        assert.equal(discovery.status, 200);
        assert.match(discovery.headers.get('content-type'), /^application\/json\b/);
        const manifest = await discovery.json();
        assert.equal(manifest.home, 'https://openvibe.directory');
        assert.equal(manifest.id, 'directory');
        assert.match(manifest.purpose, /source-linked/);
        assert.deepEqual(manifest.policy.auth, ['none']);
        assert.deepEqual(manifest.mcp, { transport: 'streamable-http', url: 'https://openvibe.services/mcp' });
        const mcp = await get('/.well-known/mcp.json');
        assert.equal(mcp.status, 200);
        const mcpCard = await mcp.json();
        assert.equal(mcpCard.site, 'openvibe.directory');
        assert.ok(mcpCard.servers.some((s) => s.url === 'https://openvibe.services/mcp' && s.transport === 'streamable-http'));
        const docsUrl = new URL(manifest.docs);
        const specUrl = new URL(manifest.openapi);
        assert.equal(docsUrl.origin, manifest.home);
        assert.equal(specUrl.origin, manifest.home);
        const docs = await get(docsUrl.pathname);
        assert.equal(docs.status, 200);
        assert.match(docs.headers.get('content-type'), /^text\/html/);
        assert.match(await docs.text(), /Directory API[\s\S]*href="\/openapi\.json"/);
        const specResponse = await get(specUrl.pathname);
        assert.equal(specResponse.status, 200);
        const spec = await specResponse.json();
        assert.equal(spec.openapi, '3.1.0');
        assert.equal(spec.servers[0].url, manifest.home);
        assert.deepEqual(Object.keys(spec.paths), ['/api/v1/kinds', '/api/v1/entries', '/api/v1/entries/{kind}/{slug}']);
        assert.ok(Object.values(spec.paths).every(methods => Object.keys(methods).join() === 'get'));
        const head = await get('/.well-known/agent.json', { method: 'HEAD' });
        assert.equal(head.status, 200);
        assert.equal(await head.text(), '');

        const api = new URL(manifest.api);
        assert.equal(api.origin, manifest.home);
        const entries = await get(api.pathname);
        assert.equal(entries.status, 200);
        assert.deepEqual(await entries.json(), { count: 1, page: 1, entries: [entry] });
        const kinds = await get('/api/v1/kinds');
        assert.equal(kinds.status, 200);
        assert.ok((await kinds.json()).kinds.some(k => k.id === 'sites' && k.count === 1));
        const filtered = await get(api.pathname + '?kind=sites&q=synthetic&page=2');
        assert.deepEqual(await filtered.json(), { count: 1, page: 2, entries: [] });
        const detail = await get('/api/v1/entries/sites/fixture');
        assert.deepEqual(await detail.json(), entry);
        const badKind = await get(api.pathname + '?kind=unknown');
        assert.equal(badKind.status, 400);
        assert.deepEqual(await badKind.json(), { error: 'invalid_kind' });
        const missingEntry = await get('/api/v1/entries/sites/missing');
        assert.equal(missingEntry.status, 404);
        assert.deepEqual(await missingEntry.json(), { error: 'entry.not_found' });
        for (const key of ['llms', 'llmsFull', 'sitemap']) {
            const link = new URL(manifest[key]);
            assert.equal(link.origin, manifest.home);
            const response = await get(link.pathname);
            assert.equal(response.status, 200);
            assert.ok(await response.text());
        }
        const llms = await (await get('/llms.txt')).text();
        assert.ok(llms.includes(manifest.home + '/.well-known/agent.json'));
        for (const p of ['/index.md', '/kinds/sites.md', '/entries/sites/fixture.md']) {
            const twin = await get(p);
            assert.equal(twin.status, 200, p);
            assert.match(twin.headers.get('content-type'), /^text\/markdown/);
            assert.ok((await twin.text()).length > 20, p);
        }
        const kindNeg = await get('/kinds/sites', { headers: { accept: 'text/markdown' } });
        assert.equal(kindNeg.status, 200);
        assert.match(kindNeg.headers.get('content-type'), /^text\/markdown/);
        const homeNeg = await get('/', { headers: { accept: 'text/markdown' } });
        assert.equal(homeNeg.status, 200);
        assert.match(homeNeg.headers.get('content-type'), /^text\/markdown/);
        assert.equal((await get('/.well-known/agent.json', { method: 'POST' })).status, 404);
    } finally {
        server.close();
        await once(server, 'close');
    }
});
