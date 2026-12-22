'use strict';
/**
 * Analytics P1 collector wiring (server/analytics.js, plan-analytics-1219 module 1):
 * - with ANALYTICS_INGEST_URL + ANALYTICS_VISITOR_KEY configured, a finished request becomes one bounded
 *   event posted to Network's ingest with Directory's service token scoped network.analytics.ingest; the
 *   visitor is a daily-rotating salted hash, no account is named, and no raw address enters the batch;
 * - unset ingest URL: off (null), nothing mounted or sent;
 * - half-configured or drill mode: off with one warning, never a boot failure.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createStore } = require('../server/sources');
const { createApp } = require('../server/app');
const { createAnalyticsCollector, createTokenClient, SITE, INGEST_SCOPE } = require('../server/analytics');

const INGEST = 'https://network.test/api/v1/analytics/ingest';
const VISITOR_KEY = Buffer.alloc(32, 23).toString('base64url');
const silent = { warn() {}, log() {}, error() {} };
const baseEnv = {
    NODE_ENV: 'test',
    BASE_URL: 'https://openvibe.directory',
    OV_NETWORK_INTERNAL_URL: 'http://network.test',
    OV_OAUTH_CLIENT_ID: 'directory',
    OV_OAUTH_CLIENT_SECRET: 'directory-secret',
};

function fakeFetch(calls) {
    return async (url, init = {}) => {
        const u = String(url);
        if (u.includes('/oauth/token')) {
            calls.tokens.push({ url: u, body: String(init.body || '') });
            return new Response(JSON.stringify({ access_token: 'svc-token-1', expires_in: 300 }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        }
        if (u.includes('/api/v1/analytics/ingest')) {
            calls.ingest.push({
                url: u,
                auth: new Headers(init.headers).get('authorization'),
                body: JSON.parse(String(init.body || '{}')),
            });
            return new Response(null, { status: 202 });
        }
        throw new Error('unexpected fetch ' + u);
    };
}

test('analytics collector is off when unset, half-configured or in a restore drill', () => {
    assert.strictEqual(createAnalyticsCollector({ env: {}, fetchImpl: fakeFetch({ tokens: [], ingest: [] }), log: silent }), null,
        'no ingest URL: no collector');
    const warnings = [];
    const logged = { warn: (m) => warnings.push(String(m)), log() {}, error() {} };
    assert.strictEqual(createAnalyticsCollector({
        env: { ...baseEnv, ANALYTICS_INGEST_URL: INGEST },
        fetchImpl: fakeFetch({ tokens: [], ingest: [] }), log: logged,
    }), null, 'ingest without a visitor key: no collector');
    assert.match(warnings.join('\n'), /ANALYTICS_VISITOR_KEY/, 'the missing visitor key is warned');
    warnings.length = 0;
    assert.strictEqual(createAnalyticsCollector({
        env: { ...baseEnv, ANALYTICS_INGEST_URL: INGEST, ANALYTICS_VISITOR_KEY: VISITOR_KEY, OV_OAUTH_CLIENT_SECRET: '' },
        fetchImpl: fakeFetch({ tokens: [], ingest: [] }), log: logged,
    }), null, 'ingest without a service token: no collector');
    assert.match(warnings.join('\n'), /OAuth client/, 'the missing client credentials are warned');
    assert.strictEqual(createAnalyticsCollector({
        env: { ...baseEnv, ANALYTICS_INGEST_URL: INGEST, ANALYTICS_VISITOR_KEY: VISITOR_KEY, DIRECTORY_DRILL: '1' },
        fetchImpl: fakeFetch({ tokens: [], ingest: [] }), log: logged,
    }), null, 'restore drill: no outbound collector');
});

test('configured collector posts one hashed, token-scoped event and the app mounts and stops it', async () => {
    const store = createStore({ fetchImpl: async () => ({ ok: false, status: 503 }) });
    store.start = () => {};
    const calls = { tokens: [], ingest: [] };
    const env = { ...baseEnv, ANALYTICS_INGEST_URL: INGEST + '/', ANALYTICS_VISITOR_KEY: VISITOR_KEY };
    const app = createApp({ store, auth: null, env, fetchImpl: fakeFetch(calls), log: silent });
    assert.ok(typeof app.locals.analytics === 'function', 'createApp mounts the collector when env is configured');
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/health`, { headers: { 'X-Forwarded-For': '203.0.113.7' } });
        assert.strictEqual(res.status, 200);
        await res.text();
        await app.locals.analytics.flush();
        const events = calls.ingest.flatMap((entry) => (entry.body && entry.body.events) || []);
        assert.ok(events.length >= 1, 'a request reaches the ingest endpoint');
        const hit = events.find((e) => e.route === '/api/health' && e.site === 'openvibe.directory');
        assert.ok(hit, `health event captured: ${JSON.stringify(events.slice(0, 3))}`);
        assert.strictEqual(hit.site, SITE);
        assert.strictEqual(hit.site, 'openvibe.directory');
        assert.strictEqual(hit.method, 'GET');
        assert.strictEqual(hit.status, 200);
        assert.match(hit.visitor, /^[0-9a-f]{64}$/, 'visitor is a salted hash');
        assert.strictEqual(hit.account, null, 'no account named by the collector alone');
        assert.strictEqual(calls.tokens.length, 1, 'one service token fetched');
        assert.match(calls.tokens[0].url, /\/oauth\/token$/);
        assert.ok(calls.tokens[0].body.includes(INGEST_SCOPE), `token scoped to ingest: ${calls.tokens[0].body}`);
        assert.strictEqual(calls.ingest[0].url, INGEST, 'trailing slash trimmed');
        assert.strictEqual(calls.ingest[0].auth, 'Bearer svc-token-1', 'service token presented');
        assert.deepStrictEqual([app.locals.analytics.stats().captured, app.locals.analytics.stats().delivered], [1, 1], 'the health request was captured and delivered');
        const wire = JSON.stringify(calls.ingest);
        assert.ok(!wire.includes('127.0.0.1'), 'no raw loopback address in the batch');
        assert.ok(!wire.includes('203.0.113.7'), 'no raw forwarded address in the batch');
    } finally {
        await app.locals.analytics.stop();
        await new Promise((resolve) => server.close(resolve));
    }
    const index = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
    assert.match(index, /app\.locals\.analytics\?\.stop\(\)/, 'close stops the collector');
});

test('an ingest 401 invalidates the cached service token and the next batch fetches a fresh one', async () => {
    const store = createStore({ fetchImpl: async () => ({ ok: false, status: 503 }) });
    store.start = () => {};
    const calls = { tokens: [], ingest: [] };
    const tokensIssued = ['svc-token-1', 'svc-token-2'];
    const fetchImpl = async (url, init = {}) => {
        const u = String(url);
        if (u.includes('/oauth/token')) {
            calls.tokens.push({ url: u, body: String(init.body || '') });
            return new Response(JSON.stringify({ access_token: tokensIssued.shift(), expires_in: 300 }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        }
        if (u.includes('/api/v1/analytics/ingest')) {
            const auth = new Headers(init.headers).get('authorization');
            calls.ingest.push({ url: u, auth, body: JSON.parse(String(init.body || '{}')) });
            return new Response(null, { status: auth === 'Bearer svc-token-1' ? 401 : 202 });
        }
        throw new Error('unexpected fetch ' + u);
    };
    const env = { ...baseEnv, ANALYTICS_INGEST_URL: INGEST, ANALYTICS_VISITOR_KEY: VISITOR_KEY };
    const app = createApp({ store, auth: null, env, fetchImpl, log: silent });
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    try {
        const hit = async () => {
            const res = await fetch(`http://127.0.0.1:${server.address().port}/api/health`, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
            assert.strictEqual(res.status, 200);
            await res.text();
            await app.locals.analytics.flush();
        };
        await hit();
        assert.strictEqual(calls.tokens.length, 1, 'first batch used the cached token');
        assert.strictEqual(calls.ingest[0].auth, 'Bearer svc-token-1');
        await hit();
        assert.strictEqual(calls.tokens.length, 2, 'the 401 invalidated the token cache and refreshed it');
        assert.strictEqual(calls.ingest.at(-1).auth, 'Bearer svc-token-2', 'the next batch presents the fresh token');
        assert.ok(app.locals.analytics.stats().delivered >= 1, 'the retry with the fresh token is delivered');
    } finally {
        await app.locals.analytics.stop();
        await new Promise((resolve) => server.close(resolve));
    }
    const directCalls = [];
    const direct = createTokenClient({
        tokenUrl: 'http://network.test/oauth/token', clientId: 'directory', clientSecret: 'secret', audience: 'openvibe.network', scope: INGEST_SCOPE,
        fetchImpl: async () => {
            directCalls.push(1);
            return new Response(JSON.stringify({ access_token: `t${directCalls.length}`, expires_in: 300 }), { status: 200 });
        },
    });
    assert.strictEqual(await direct.getToken(), 't1');
    assert.strictEqual(await direct.getToken(), 't1', 'cached inside the window');
    direct.invalidate();
    assert.strictEqual(await direct.getToken(), 't2', 'invalidate forces a fresh token');
    assert.strictEqual(directCalls.length, 2);
});
