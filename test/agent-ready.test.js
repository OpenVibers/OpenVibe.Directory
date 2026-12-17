'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createStore, URLS } = require('../server/sources');
const { createApp } = require('../server/app');
const { probe, probeSite, validProbeUrl, MAX_BYTES, readCapped, validMcp, validLlms, createGuardedFetch } = require('../server/agent-ready');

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
        { id: 'junk', name: 'Junk MCP', url: 'https://junk.test/' },
        { id: 'prose', name: 'Not llms', url: 'https://prose.test/' },
        { id: 'redirect', name: 'Redirecting', url: 'https://redirect.test/' },
    ] }));
    if (url === URLS.tools) return res(200, 'application/json', JSON.stringify({ updated_at: '2026-12-17T00:00:00.000Z', tools: [
        { id: 'yaml', name: 'YAML', summary: 'Format YAML', docs: 'https://good.test/tool/yaml', family: 'dev' },
    ] }));
    if (url === URLS.models) return res(200, 'application/json', JSON.stringify({ generated_at: '2026-12-17T00:00:00.000Z', models: [{ slug: 'm/one', name: 'One', maker: 'M' }] }));
    if (url === URLS.projects) return res(200, 'application/json', JSON.stringify({ items: [{ full_name: 'OpenVibers/Test', name: 'Test', html_url: 'https://github.com/OpenVibers/Test' }] }));
    if (url === URLS.businesses) return res(200, 'application/xml', '<osm><node id="1"><tag k="name" v="Books"/><tag k="shop" v="books"/></node></osm>');
    if (u.hostname === 'good.test') {
        if (u.pathname === '/.well-known/mcp.json') return res(200, 'application/json; charset=utf-8', '{"servers":[{"name":"openvibe-network","title":"The network","url":"https://openvibe.services/mcp","transport":"streamable-http"}]}');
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
    if (u.hostname === 'junk.test') {
        if (u.pathname === '/.well-known/mcp.json') return res(200, 'application/json', '{"servers":[]}');
        if (u.pathname === '/llms.txt') return res(200, 'text/plain', 'just some words, not a heading');
        return res(404, 'text/plain', 'missing');
    }
    if (u.hostname === 'prose.test') {
        if (u.pathname === '/llms.txt') return res(200, 'text/plain', 'lots of prose without an H1');
        return res(404, 'text/plain', 'missing');
    }
    if (u.hostname === 'redirect.test') return res(302, 'text/plain', '');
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

test('guards egress, refuses redirects, caps bytes and validates MCP and llms.txt content', async () => {
    const now = () => new Date('2026-12-17T09:00:00.000Z');
    let called = 0;
    const counted = async (url, init) => { called++; assert.equal(init.redirect, 'manual'); return stub(url, init); };
    assert.equal(validProbeUrl('https://good.test/llms.txt'), true);
    assert.equal(validProbeUrl('http://good.test/llms.txt'), false);
    assert.equal(validProbeUrl('https://127.0.0.1/llms.txt'), false);
    assert.equal(validProbeUrl('https://10.0.0.5/llms.txt'), false);
    assert.equal(validProbeUrl('https://[::1]/llms.txt'), false);
    assert.equal(validProbeUrl('https://localhost/llms.txt'), false);
    assert.equal(validProbeUrl('https://user:pass@good.test/llms.txt'), false);
    assert.equal((await probe(counted, 'https://127.0.0.1/llms.txt', 'llms', { now })).present, null);
    assert.equal((await probe(counted, 'https://localhost/llms.txt', 'mcp', { now })).present, null);
    assert.equal(called, 0, 'blocked URLs are never fetched');

    assert.equal((await probe(counted, 'https://junk.test/.well-known/mcp.json', 'mcp', { now })).present, false, 'empty MCP servers is not a badge');
    assert.equal((await probe(counted, 'https://junk.test/llms.txt', 'llms', { now })).present, false, 'plain words are not llms.txt');
    assert.equal((await probe(counted, 'https://prose.test/llms.txt', 'llms', { now })).present, false, 'llms.txt needs an H1 heading');
    assert.equal((await probe(counted, 'https://redirect.test/llms.txt', 'llms', { now })).present, false, 'a redirect is never followed or awarded');
    assert.equal(validMcp('{"servers":[{"name":"x","url":"https://x.test/mcp"}]}'), true);
    assert.equal(validMcp('{"mcpServers":{"openvibe":{"url":"https://openvibe.services/mcp"}}}'), true);
    assert.equal(validMcp('{"mcpServers":{"x":{"url":"http://insecure.test/mcp"}}}'), false);
    assert.equal(validMcp('{"hello":"world"}'), false);
    assert.equal(validLlms('# Good site\n\n> A summary.\n'), true);
    assert.equal(validLlms('<html>no</html>'), false);

    const big = async () => ({ ok: true, status: 200, headers: { get: () => 'text/plain' }, text: async () => '# Big\n\n' + 'x'.repeat(MAX_BYTES + 1) });
    const oversized = await probe(big, 'https://big.test/llms.txt', 'llms', { now });
    assert.equal(oversized.present, false);
    assert.equal(oversized.reason, 'too_large');
    assert.equal((await readCapped({ ok: true, status: 200, headers: { get: () => 'text/plain' }, body: new ReadableStream({ start(c) { c.enqueue(Buffer.alloc(MAX_BYTES + 10)); c.close(); } }) })).truncated, true);
});

test('Markdown fallback that cannot be checked stays not verified; deadlines cover DNS and body reads', async () => {
    const now = () => new Date('2026-12-17T09:00:00.000Z');
    const fallbackTimeout = async (url) => {
        if (url === 'https://twintimeout.test/') return res(200, 'text/html; charset=utf-8', '<!doctype html><html><body>No markdown</body></html>');
        if (url === 'https://twintimeout.test/index.md') throw new Error('timed out');
        if (url === 'https://twintimeout.test/.well-known/mcp.json' || url === 'https://twintimeout.test/llms.txt') return res(404, 'text/plain', 'missing');
        return res(404, 'text/plain', 'missing');
    };
    const undecided = await probeSite('https://twintimeout.test/', { fetchImpl: fallbackTimeout, now, cache: new Map() });
    assert.equal(undecided.twin.present, null, 'negative Accept plus timed-out .md fallback is not verified, not a no');
    const fallbackNo = async (url) => url === 'https://twintimeout.test/' ? res(200, 'text/html', '<html></html>') : res(404, 'text/plain', 'missing');
    const absent = await probeSite('https://twintimeout.test/', { fetchImpl: fallbackNo, now, cache: new Map() });
    assert.equal(absent.twin.present, false, 'both attempts confirmed absent is not found');

    let destroyed = 0;
    const hanging = createGuardedFetch({
        requestImpl: () => ({ on() { return this; }, end() {}, destroy() { destroyed++; } }),
        lookup: () => { /* never answers: the overall deadline still ends it */ },
    });
    const t0 = Date.now();
    await assert.rejects(() => hanging('https://slow.test/llms.txt', { timeoutMs: 80 }), (e) => e.code === 'ETIMEDOUT' || /deadline|timed out/i.test(e.message));
    assert.ok(Date.now() - t0 < 1500, 'absolute deadline covers DNS');
    assert.ok(destroyed >= 1, 'request is destroyed at the deadline');

    let bodyDestroyed = 0;
    const dripping = createGuardedFetch({
        requestImpl: (opts, cb) => {
            const handlers = {};
            const incoming = { statusCode: 200, headers: {}, on(name, fn) { handlers[name] = fn; return incoming; }, destroy() { bodyDestroyed++; } };
            const req = { on() { return req; }, end() { setTimeout(() => { cb(incoming); handlers.data?.(Buffer.from('x')); }, 5); }, destroy() {} };
            return req;
        },
        lookup: () => {},
    });
    const t1 = Date.now();
    await assert.rejects(() => dripping('https://body.test/llms.txt', { timeoutMs: 80 }), (e) => e.code === 'ETIMEDOUT' || /deadline|timed out/i.test(e.message));
    assert.ok(Date.now() - t1 < 1500, 'absolute deadline covers a slow body');
    assert.ok(bodyDestroyed >= 1, 'response is destroyed at the deadline');

    const controller = new AbortController();
    const stopped = createGuardedFetch({ requestImpl: () => ({ on() { return this; }, end() {}, destroy() { destroyed++; } }), lookup: () => {} });
    const started = Date.now();
    setTimeout(() => controller.abort(new Error('cancelled')), 20);
    await assert.rejects(() => stopped('https://slow.test/llms.txt', { timeoutMs: 5000, signal: controller.signal }), /cancelled|aborted|abort/i);
    assert.ok(Date.now() - started < 1000, 'external abort signal stops the request');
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
    const junk = store.list('sites').find((e) => e.id === 'junk');
    assert.equal(junk.agent.mcp.present, false);
    assert.equal(junk.agent.llms.present, false);
    const redirected = store.list('sites').find((e) => e.id === 'redirect');
    assert.equal(redirected.agent.mcp.present, false, 'redirects are not awarded badges');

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
