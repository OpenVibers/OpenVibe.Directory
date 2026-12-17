'use strict';
// Task AO: Directory's llms.txt carries a Command line section with working curl | jq recipes.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { createApp } = require('../server/app');

test('llms.txt Command line recipes and their API/twin endpoints answer', async () => {
    const checked = '2026-12-17T00:00:00.000Z';
    const entry = { kind: 'sites', id: 'fixture', slug: 'fixture', name: 'Fixture site', description: 'A site', website: 'https://example.test/', last_checked: checked, sources: [{ url: 'https://example.test/', checked_at: checked }] };
    const store = { state: { refreshed_at: checked, status: {} }, list: (kind) => !kind || kind === 'sites' ? [entry] : [], start() {} };
    const server = createApp({ auth: null, store }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const llms = await (await fetch(base + '/llms.txt')).text();
        assert.ok(llms.includes('## Command line'), 'Command line section');
        for (const recipe of [
            'curl -fsS "https://openvibe.directory/api/v1/kinds" | jq ".kinds"',
            'curl -fsS "https://openvibe.directory/api/v1/entries?kind=sites&page=1" | jq ".entries[0] | {name, website, last_checked}"',
            'curl -fsS -H "Accept: text/markdown" "https://openvibe.directory/kinds/sites" | head -20',
        ]) assert.ok(llms.includes(recipe), `missing recipe: ${recipe}`);
        assert.equal((await fetch(base + '/api/v1/kinds')).status, 200);
        assert.equal((await fetch(base + '/api/v1/entries?kind=sites&page=1')).status, 200);
        const twin = await fetch(base + '/kinds/sites', { headers: { accept: 'text/markdown' } });
        assert.equal(twin.status, 200);
        assert.match(twin.headers.get('content-type') || '', /^text\/markdown/);
    } finally {
        server.close();
        await once(server, 'close');
    }
});
