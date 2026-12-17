'use strict';
/**
 * Agent-ready checks for Directory entries (plan-seo-agents §6): does a listed site or tool really serve
 * MCP discovery (/.well-known/mcp.json), llms.txt, and a Markdown twin (Accept: text/markdown or /index.md)?
 *
 * A probe answers true only when the expected content is really served and valid, false when the host clearly does
 * not serve it (404/410/other 4xx, a 3xx redirect we refuse to follow, or a 200 HTML/invalid fallback), and null
 * when the check could not be made (network error, timeout, 5xx, or an address refused by the egress guard).
 * Missing evidence is not a "no": null stays unknown and is never shown as a missing badge.
 *
 * Every request is guarded: https only, public host names/addresses only through openvibe-shared/egress's
 * safeLookup (checked after DNS, pinned for the connection), redirects never followed, and a byte cap on every body.
 */
const https = require('node:https');
const net = require('node:net');
const { safeLookup, isPublicAddress, isInternalName } = require('openvibe-shared/egress');

const TTL = 6 * 60 * 60 * 1000;
const TIMEOUT_MS = 2500;
const MAX_BYTES = 256 * 1024;
const CHECKS = Object.freeze([
    { key: 'mcp', label: 'MCP discovery', short: 'MCP', accept: 'application/json' },
    { key: 'llms', label: 'llms.txt', short: 'llms.txt', accept: 'text/plain' },
    { key: 'twin', label: 'Markdown twin', short: 'Markdown twin', accept: 'text/markdown' },
]);

const httpsOrigin = (value) => {
    try {
        const u = new URL(String(value || ''));
        return u.protocol === 'https:' ? u.origin : null;
    } catch { return null; }
};

function urlFor(kind, base) {
    const u = new URL(base);
    if (kind === 'mcp') return `${u.origin}/.well-known/mcp.json`;
    if (kind === 'llms') return `${u.origin}/llms.txt`;
    return u.pathname === '/' ? `${u.origin}/` : u.href;
}

function twinFallback(url) {
    const u = new URL(url);
    return u.pathname === '/' ? `${u.origin}/index.md` : `${u.origin}${u.pathname.replace(/\/$/, '')}.md`;
}

/** A probe URL we are allowed to ask: https, no credentials, not a private/loopback literal or internal name. */
function validProbeUrl(value) {
    let u;
    try { u = new URL(String(value || '')); } catch { return false; }
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return false;
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (isInternalName(host)) return false;
    if (net.isIP(host) && !isPublicAddress(host)) return false;
    return true;
}

function responseLike(status, headers, body, truncated = false) {
    const text = body.toString('utf8');
    const get = (name) => {
        const v = headers && headers[String(name).toLowerCase()];
        return Array.isArray(v) ? v.join(', ') : v == null ? null : String(v);
    };
    return {
        ok: status >= 200 && status < 300 && !truncated,
        status,
        headers: { get },
        truncated,
        text: async () => text,
        json: async () => JSON.parse(text),
    };
}

/**
 * The production transport: an https GET to a checked public address, with openvibe-shared/egress's safeLookup
 * pinned for the socket, redirects never followed, and the body read only up to maxBytes (then the socket is
 * destroyed and the answer is marked truncated, so an oversized file can never earn a badge).
 *
 * One absolute deadline (timeoutMs) covers DNS, connect and the whole body read, not just idle time between
 * chunks, and an external AbortSignal is honoured. The request/response are destroyed as soon as it fires.
 */
function createGuardedFetch({ requestImpl = https.request, lookup = safeLookup } = {}) {
    return function guarded(rawUrl, { headers = {}, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, signal } = {}) {
        return new Promise((resolve, reject) => {
            if (!validProbeUrl(rawUrl)) return reject(Object.assign(new Error('egress refused'), { code: 'EGRESS_DENIED' }));
            if (signal && signal.aborted) return reject(signal.reason || Object.assign(new Error('probe aborted'), { code: 'ABORT_ERR' }));
            const u = new URL(rawUrl);
            let done = false, req = null, res = null, timer = null, onAbort = null;
            const cleanup = () => {
                if (timer) { clearTimeout(timer); timer = null; }
                if (signal && onAbort) { signal.removeEventListener('abort', onAbort); onAbort = null; }
            };
            const finish = (fn, value) => { if (done) return; done = true; cleanup(); fn(value); };
            const fail = (err) => {
                if (done) return;
                try { if (res && typeof res.destroy === 'function') res.destroy(); } catch { /* already gone */ }
                try { if (req && typeof req.destroy === 'function') req.destroy(); } catch { /* already gone */ }
                finish(reject, err);
            };
            const deadline = Object.assign(new Error('probe deadline exceeded'), { code: 'ETIMEDOUT' });
            // Keep the deadline timer referenced until settlement (cleanup clears it), so a hanging DNS lookup or
            // socket cannot let Node exit before the probe promise settles.
            timer = setTimeout(() => fail(deadline), Math.max(1, timeoutMs));
            if (signal) {
                onAbort = () => fail(signal.reason || Object.assign(new Error('probe aborted'), { code: 'ABORT_ERR' }));
                signal.addEventListener('abort', onAbort, { once: true });
            }
            const started = Date.now();
            const boundedLookup = (hostname, options, callback) => {
                let answered = false;
                const left = Math.max(1, timeoutMs - (Date.now() - started));
                const dnsTimer = setTimeout(() => {
                    if (answered) return;
                    answered = true;
                    callback(Object.assign(new Error('dns deadline exceeded'), { code: 'ETIMEDOUT' }));
                }, left);
                try {
                    lookup(hostname, options, (err, address, family) => {
                        if (answered) return;
                        answered = true;
                        clearTimeout(dnsTimer);
                        callback(err, address, family);
                    });
                } catch (err) {
                    if (!answered) { answered = true; clearTimeout(dnsTimer); callback(err); }
                }
            };
            try {
                req = requestImpl({
                    hostname: u.hostname,
                    port: u.port || 443,
                    path: `${u.pathname}${u.search}`,
                    method: 'GET',
                    headers,
                    agent: false,
                    lookup: boundedLookup,
                    servername: net.isIP(u.hostname) ? undefined : u.hostname,
                }, (incoming) => {
                    res = incoming;
                    const chunks = [];
                    let size = 0;
                    if (Number(incoming.headers && incoming.headers['content-length']) > maxBytes) {
                        incoming.destroy();
                        finish(resolve, responseLike(incoming.statusCode || 0, incoming.headers, Buffer.alloc(0), true));
                        return;
                    }
                    incoming.on('data', (chunk) => {
                        if (done) return;
                        size += chunk.length;
                        if (size > maxBytes) {
                            incoming.destroy();
                            finish(resolve, responseLike(incoming.statusCode || 0, incoming.headers, Buffer.alloc(0), true));
                            return;
                        }
                        chunks.push(chunk);
                    });
                    incoming.on('end', () => finish(resolve, responseLike(incoming.statusCode || 0, incoming.headers, Buffer.concat(chunks))));
                    incoming.on('error', (err) => finish(reject, err));
                });
            } catch (err) {
                return fail(err);
            }
            req.on('error', (err) => finish(reject, err));
            req.end();
        });
    };
}
const guardedFetch = createGuardedFetch();

/** Read a fetch-like response with the same byte cap; a streamed body is cancelled as soon as it passes the cap. */
async function readCapped(res, maxBytes = MAX_BYTES) {
    if (res && res.truncated) return { text: '', truncated: true };
    if (res && res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let size = 0;
        try {
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                if (!value) continue;
                const buf = Buffer.from(value);
                size += buf.length;
                if (size > maxBytes) { await reader.cancel().catch(() => {}); return { text: '', truncated: true }; }
                chunks.push(buf);
            }
            return { text: Buffer.concat(chunks).toString('utf8'), truncated: false };
        } catch { return { text: '', truncated: false, failed: true }; }
    }
    if (res && typeof res.text === 'function') {
        const text = String(await res.text());
        return Buffer.byteLength(text) > maxBytes ? { text: '', truncated: true } : { text, truncated: false };
    }
    if (res && typeof res.json === 'function') {
        const text = JSON.stringify(await res.json());
        return { text, truncated: Buffer.byteLength(text) > maxBytes };
    }
    return { text: '', truncated: false };
}

/** A real MCP discovery card: servers[] with https URLs, or an mcpServers map with https URLs. */
function validMcp(text) {
    let data;
    try { data = JSON.parse(text); } catch { return false; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    const goodServer = (s) => s && typeof s === 'object' && typeof s.url === 'string' && /^https:\/\//i.test(s.url)
        && (typeof s.name === 'string' || typeof s.title === 'string');
    if (Array.isArray(data.servers) && data.servers.some(goodServer)) return true;
    const map = data.mcpServers;
    if (map && typeof map === 'object' && !Array.isArray(map)) {
        return Object.values(map).some((s) => s && typeof s === 'object' && typeof s.url === 'string' && /^https:\/\//i.test(s.url));
    }
    return false;
}

/** A real llms.txt: plain text/markdown beginning with a level-1 heading, not HTML, with more than the heading. */
function validLlms(text) {
    const body = String(text || '').replace(/^\uFEFF/, '');
    if (!body || /^\s*(?:<!doctype\s+html|<html\b)/i.test(body)) return false;
    const lines = body.split(/\r?\n/);
    const first = lines.find((line) => line.trim());
    if (!first || !/^#\s+\S/.test(first.trim())) return false;
    return body.trim().length >= 12 && lines.some((line) => line.trim() && !line.trim().startsWith('#'));
}

async function probe(fetchImpl, url, kind, { timeoutMs = TIMEOUT_MS, now = () => new Date(), maxBytes = MAX_BYTES } = {}) {
    const checked_at = now().toISOString();
    if (!validProbeUrl(url)) return { present: null, checked_at, url, reason: 'egress_refused' };
    const accept = (CHECKS.find((c) => c.key === kind) || {}).accept || '*/*';
    try {
        const res = await fetchImpl(url, {
            method: 'GET',
            redirect: 'manual',
            headers: { Accept: kind === 'twin' ? `${accept}, */*;q=0.5` : `${accept}, */*;q=0.1`, 'User-Agent': 'OpenVibe.Directory/0.2 (+https://openvibe.directory)' },
            signal: AbortSignal.timeout(timeoutMs),
            timeoutMs,
            maxBytes,
        });
        const status = Number(res && res.status) || (res && res.ok ? 200 : 0);
        if (status >= 300 && status < 400) return { present: false, checked_at, url, status, reason: 'redirect' };
        if (status === 404 || status === 410) return { present: false, checked_at, url, status };
        if (!res || !res.ok) return { present: (status >= 500 || status === 0 || status === 408 || status === 425 || status === 429) ? null : false, checked_at, url, status };
        if (res.truncated) return { present: false, checked_at, url, status, reason: 'too_large' };
        const body = await readCapped(res, maxBytes);
        if (body.truncated) return { present: false, checked_at, url, status, reason: 'too_large' };
        if (body.failed) return { present: null, checked_at, url, status };
        const type = String((res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '') || '').toLowerCase();
        if (kind === 'mcp') {
            if (!/\bjson\b/.test(type)) return { present: false, checked_at, url, status, reason: 'content_type' };
            return { present: validMcp(body.text), checked_at, url, status };
        }
        if (kind === 'llms') {
            if (/\bhtml\b/.test(type) || !/^text\/(?:plain|markdown)\b/.test(type)) return { present: false, checked_at, url, status, reason: 'content_type' };
            return { present: validLlms(body.text), checked_at, url, status };
        }
        if (/\bhtml\b/.test(type) || !/^text\/markdown\b/.test(type) || !body.text.trim() || /^\s*(?:<!doctype\s+html|<html\b)/i.test(body.text)) {
            return { present: false, checked_at, url, status, reason: 'content_type' };
        }
        return { present: true, checked_at, url, status };
    } catch {
        return { present: null, checked_at, url };
    }
}

async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (i < items.length) {
            const at = i++;
            out[at] = await fn(items[at], at);
        }
    }));
    return out;
}

/**
 * Probe one entry's website. `cache` (a Map) shares per-URL results across entries in a store; old entries are
 * probed again after TTL. Returns { checked_at, mcp, llms, twin }, each check { present, checked_at, url }.
 */
async function probeSite(website, { fetchImpl = guardedFetch, cache = new Map(), ttl = TTL, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, now = () => new Date() } = {}) {
    const base = httpsOrigin(website);
    if (!base || !validProbeUrl(base)) return null;
    const atMs = now().getTime();
    const get = async (kind, url) => {
        const key = `${kind}|${url}`;
        const hit = cache.get(key);
        if (hit && atMs - hit.at < ttl) return hit.value;
        const value = await probe(fetchImpl, url, kind, { timeoutMs, maxBytes, now });
        cache.set(key, { at: atMs, value });
        return value;
    };
    const result = {};
    await Promise.all(CHECKS.map(async (c) => {
        const url = urlFor(c.key, website);
        let value = await get(c.key, url);
        if (c.key === 'twin' && value.present === false && value.reason !== 'too_large') {
            const alt = twinFallback(url);
            if (alt !== url) {
                const second = await get(c.key, alt);
                if (second.present === true) value = second;
                else if (second.present === null) value = { ...second, url: value.url || url, reason: 'fallback_unverified' };
            }
        }
        result[c.key] = value;
    }));
    const times = CHECKS.map((c) => result[c.key] && result[c.key].checked_at).filter(Boolean).sort();
    result.checked_at = times[times.length - 1] || (atMs && new Date(atMs).toISOString());
    return result;
}

/** Attach the checks to every sites/tools entry in place; other kinds are left untouched. */
async function attachAgentReady(entries, { fetchImpl = guardedFetch, cache = new Map(), ttl = TTL, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, now = () => new Date(), concurrency = 12 } = {}) {
    const targets = entries.filter((e) => e && (e.kind === 'sites' || e.kind === 'tools') && httpsOrigin(e.website) && validProbeUrl(e.website));
    await mapLimit(targets, concurrency, async (entry) => {
        const agent = await probeSite(entry.website, { fetchImpl, cache, ttl, timeoutMs, maxBytes, now });
        if (agent) entry.agent = agent;
    });
    return entries;
}

module.exports = { TTL, TIMEOUT_MS, MAX_BYTES, CHECKS, httpsOrigin, urlFor, twinFallback, validProbeUrl, createGuardedFetch, guardedFetch, readCapped, validMcp, validLlms, probe, probeSite, attachAgentReady };
