'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { createApp } = require('../server/app');

test('public discovery describes only served Directory endpoints', async () => {
    const store = { state: { refreshed_at: null, status: {} }, list: () => [], start() {} };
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
        for (const key of ['docs', 'openapi', 'mcp']) assert.ok(!(key in manifest));
        const head = await get('/.well-known/agent.json', { method: 'HEAD' });
        assert.equal(head.status, 200);
        assert.equal(await head.text(), '');

        const api = new URL(manifest.api);
        assert.equal(api.origin, manifest.home);
        const entries = await get(api.pathname);
        assert.equal(entries.status, 200);
        assert.deepEqual(await entries.json(), { count: 0, page: 1, entries: [] });
        for (const key of ['llms', 'llmsFull', 'sitemap']) {
            const link = new URL(manifest[key]);
            assert.equal(link.origin, manifest.home);
            const response = await get(link.pathname);
            assert.equal(response.status, 200);
            assert.ok(await response.text());
        }
        const llms = await (await get('/llms.txt')).text();
        assert.ok(llms.includes(manifest.home + '/.well-known/agent.json'));
        assert.equal((await get('/.well-known/agent.json', { method: 'POST' })).status, 404);
    } finally {
        server.close();
        await once(server, 'close');
    }
});
