'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createStore, URLS } = require('../server/sources');
const { createApp } = require('../server/app');
const { probe } = require('../server/agent-ready');

const res = (status, type, body) => ({
    ok: status >= 200 && status < 300, status,
    headers: { get: (name) => name.toLowerCase() === 'content-type' ? type : null },
    json: async () => JSON.parse(body), text: async () => body,
});
const stub = async (url, init = {}) => {
    const u = new URL(url);
    if (url === URLS.sites) return res(200, 'application/json', JSON.stringify({ nav: [
        { id: 'good', name: 'Good site', url: 'https://good.test/', group: 'Tools' },
        { id: 'empty', name: 'Empty site', url: 'https://empty.test/' },
        { id: 'html', name: 'HTML fallback', url: 'https://html.test/' },
        { id: 'down', name: 'Down site', url: 'https://down.test/' },
    ] }));
    if (url === URLS.tools) return res(200, 'application/json', JSON.stringify({ updated_at: '2026-12-17T00:00:00.000Z', tools: [
        { id: 'yaml', name: 'YAML', summary: 'Format YAML', docs: 'https://good.test/tool/yaml', family: 'dev' },
    ] }));
    if (url === URLS.models) return res(200, 'application/json', JSON.stringify({ generated_at: '2026-12-17T00:00:00.000Z', models: [{ slug: 'm/one', name: 'One', maker: 'M' }] }));
    if (url === URLS.projects) return res(200, 'application/json', JSON.stringify({ items: [{ full_name: 'OpenVibers/Test', name: 'Test', html_url: 'https://github.com/OpenVibers/Test' }] }));
    if (url === URLS.businesses) return res(200, 'application/xml', '<osm><node id="1"><tag k="name" v="Books"/><tag k="shop" v="books"/></node></osm>');
    if (u.hostname === 'good.test') {
        if (u.pathname === '/.well-known/mcp.json') return res(200, 'application/json; charset=utf-8', '{"mcpServers":[{"name":"openvibe"}]}');
        if (u.pathname === '/llms.txt') return res(200, 'text/plain; charset=utf-8', '# Good site\n\nAgent docs.\n');
        if (u.pathname === '/tool/yaml' || u.pathname === '/tool/yaml.md' || u.pathname === '/') {
            const accept = String((init.headers && (init.headers.Accept || init.headers.accept)) || '');
            if (/text\/markdown/i.test(accept) || u.pathname.endsWith('.md')) return res(200, 'text/markdown; charset=utf-8', '# Good site\n\nMarkdown twin.\n');
            return res(200, 'text/html; charset=utf-8', '<!doctype html><html><body>Good</body></html>');
        }
        return res(404, 'text/plain', 'missing');
    }
    if (u.hostname === 'empty.test') return res(404, 'text/plain', 'missing');
    if (u.hostname === 'html.test') return res(200, 'text/html; charset=utf-8', '<!doctype html><html><body>Not an agent file</body></html>');
    if (u.hostname === 'down.test') throw new Error('offline');
    return res(404, 'text/plain', 'missing');
};

test('probes distinguish found, absent, HTML fallback and unknown', async () => {
    const now = () => new Date('2026-12-17T09:00:00.000Z');
    const check = (url, kind) => probe(stub, url, kind, { now });
    assert.equal((await check('https://good.test/.well-known/mcp.json', 'mcp')).present, true);
    assert.equal((await check('https://good.test/llms.txt', 'llms')).present, true);
    assert.equal((await check('https://good.test/', 'twin')).present, true);
    assert.equal((await check('https://empty.test/llms.txt', 'llms')).present, false);
    assert.equal((await check('https://html.test/.well-known/mcp.json', 'mcp')).present, false);
    assert.equal((await check('https://html.test/llms.txt', 'llms')).present, false);
    assert.equal((await check('https://html.test/', 'twin')).present, false);
    assert.equal((await check('https://down.test/llms.txt', 'llms')).present, null);
    const temporary = (status) => async () => res(status, 'text/plain', 'later');
    assert.equal((await probe(temporary(503), 'https://x.test/llms.txt', 'llms', { now })).present, null);
    assert.equal((await probe(temporary(403), 'https://x.test/llms.txt', 'llms', { now })).present, false);
});

test('store refresh attaches dated agent-ready checks and pages show them honestly', async () => {
    const store = createStore({ fetchImpl: stub, now: () => new Date('2026-12-17T09:00:00.000Z') });
    // A second refresh inside TTL must reuse the probe observations.
    let probeCalls = 0;
    const counting = (url, init) => { if (/good\.test/.test(url)) probeCalls++; return stub(url, init); };
    const cached = createStore({ fetchImpl: counting, now: () => new Date('2026-12-17T09:00:00.000Z') });
    await cached.refresh();
    await cached.agentReady();
    const firstCalls = probeCalls;
    assert.ok(firstCalls >= 3, 'probes ran');
    await cached.refresh();
    await cached.agentReady();
    assert.equal(probeCalls, firstCalls, 'checks are cached inside their TTL');

    await store.refresh();
    await store.agentReady();
    const good = store.list('sites').find((e) => e.id === 'good');
    assert.equal(good.agent.mcp.present, true);
    assert.equal(good.agent.llms.present, true);
    assert.equal(good.agent.twin.present, true);
    assert.equal(good.agent.mcp.checked_at, '2026-12-17T09:00:00.000Z');
    assert.equal(good.agent.mcp.url, 'https://good.test/.well-known/mcp.json');
    const yaml = store.list('tools').find((e) => e.id === 'yaml');
    assert.equal(yaml.agent.mcp.present, true, 'tool shares site MCP discovery');
    assert.equal(yaml.agent.twin.present, true, 'tool page has a Markdown twin');
    const html = store.list('sites').find((e) => e.id === 'html');
    assert.equal(html.agent.mcp.present, false);
    assert.equal(html.agent.llms.present, false);
    assert.equal(html.agent.twin.present, false);
    const down = store.list('sites').find((e) => e.id === 'down');
    assert.equal(down.agent.mcp.present, null);
    assert.equal(down.agent.llms.present, null);
    assert.equal(down.agent.twin.present, null);

    store.start = () => {};
    const server = createApp({ store }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const api = await (await fetch(`${base}/api/v1/entries/sites/good`)).json();
        assert.equal(api.agent.twin.present, true);
        assert.equal(api.agent.llms.checked_at, '2026-12-17T09:00:00.000Z');

        const cards = await (await fetch(`${base}/kinds/sites`)).text();
        assert.match(cards, /class="dir-badge is-on" data-agent="mcp">MCP</);
        assert.match(cards, /class="dir-badge is-on" data-agent="llms">llms\.txt</);
        assert.match(cards, /class="dir-badge is-on" data-agent="twin">Markdown twin</);
        assert.match(cards, /Good site[\s\S]*data-agent="mcp"/);
        assert.ok(!/Empty site[\s\S]{0,500}data-agent=/.test(cards), 'a site without checks gets no positive badges');

        const detail = await (await fetch(`${base}/entries/sites/good`)).text();
        assert.match(detail, /Agent-ready/);
        assert.match(detail, /data-agent="mcp">MCP discovery<\/span><\/a><span class="dir-agent-state">found<\/span>/);
        assert.match(detail, /href="https:\/\/good\.test\/\.well-known\/mcp\.json"/);

        const missing = await (await fetch(`${base}/entries/sites/html`)).text();
        assert.match(missing, /data-agent="mcp"[^>]*>MCP discovery<\/span><\/a><span class="dir-agent-state">not found<\/span>/);
        assert.match(missing, /data-agent="llms"[^>]*>llms\.txt<\/span><\/a><span class="dir-agent-state">not found<\/span>/);

        const unknown = await (await fetch(`${base}/entries/sites/down`)).text();
        assert.match(unknown, /data-agent="mcp"[^>]*>MCP discovery<\/span><\/a><span class="dir-agent-state">not verified<\/span>/);
        assert.ok(!/not found/.test(unknown), 'failed probes are never shown as a no');

        const md = await (await fetch(`${base}/entries/sites/good`, { headers: { accept: 'text/markdown' } })).text();
        assert.match(md, /Agent-ready:/);
        assert.match(md, /MCP discovery: found \(https:\/\/good\.test\/\.well-known\/mcp\.json\)/);
        const mdMissing = await (await fetch(`${base}/entries/sites/html.md`)).text();
        assert.match(mdMissing, /MCP discovery: not found/);
    } finally {
        server.close();
        await once(server, 'close');
    }
});
