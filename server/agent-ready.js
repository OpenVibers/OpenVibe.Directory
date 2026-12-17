'use strict';
/**
 * Agent-ready checks for Directory entries (plan-seo-agents §6): does a listed site or tool really serve
 * MCP discovery (/.well-known/mcp.json), llms.txt, and a Markdown twin (Accept: text/markdown or /index.md)?
 *
 * A probe answers true only when the expected content is really served, false when the host clearly does not
 * serve it (404/410/other 4xx, or a 200 HTML fallback), and null when the check could not be made (network error,
 * timeout, 5xx). Missing evidence is not a "no": null stays unknown and is never shown as a missing badge.
 */
const TTL = 6 * 60 * 60 * 1000;
const TIMEOUT_MS = 2500;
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

async function probe(fetchImpl, url, kind, { timeoutMs = TIMEOUT_MS, now = () => new Date() } = {}) {
    const checked_at = now().toISOString();
    const accept = (CHECKS.find((c) => c.key === kind) || {}).accept || '*/*';
    try {
        const res = await fetchImpl(url, {
            method: 'GET',
            redirect: 'follow',
            headers: { Accept: kind === 'twin' ? `${accept}, */*;q=0.5` : `${accept}, */*;q=0.1`, 'User-Agent': 'OpenVibe.Directory/0.2 (+https://openvibe.directory)' },
            signal: AbortSignal.timeout(timeoutMs),
        });
        const status = Number(res && res.status) || (res && res.ok ? 200 : 0);
        if (status === 404 || status === 410) return { present: false, checked_at, url, status };
        if (!res || !res.ok) return { present: (status >= 500 || status === 0 || status === 408 || status === 425 || status === 429) ? null : false, checked_at, url, status };
        const type = String((res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '') || '').toLowerCase();
        if (kind === 'mcp') {
            if (!/\bjson\b/.test(type)) return { present: false, checked_at, url, status };
            let body;
            try { body = typeof res.json === 'function' ? await res.json() : JSON.parse(await res.text()); } catch { return { present: false, checked_at, url, status }; }
            return { present: Boolean(body && typeof body === 'object'), checked_at, url, status };
        }
        const text = typeof res.text === 'function' ? String(await res.text()) : '';
        if (kind === 'llms') {
            if (/\bhtml\b/.test(type) || /^\s*(?:<!doctype\s+html|<html\b)/i.test(text)) return { present: false, checked_at, url, status };
            return { present: text.trim().length >= 10, checked_at, url, status };
        }
        if (/\bhtml\b/.test(type) || !/^text\/markdown\b/i.test(type) || !text.trim()) return { present: false, checked_at, url, status };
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
async function probeSite(website, { fetchImpl = fetch, cache = new Map(), ttl = TTL, timeoutMs = TIMEOUT_MS, now = () => new Date() } = {}) {
    const base = httpsOrigin(website);
    if (!base) return null;
    const atMs = now().getTime();
    const get = async (kind, url) => {
        const key = `${kind}|${url}`;
        const hit = cache.get(key);
        if (hit && atMs - hit.at < ttl) return hit.value;
        const value = await probe(fetchImpl, url, kind, { timeoutMs, now });
        cache.set(key, { at: atMs, value });
        return value;
    };
    const result = {};
    await Promise.all(CHECKS.map(async (c) => {
        const url = urlFor(c.key, website);
        let value = await get(c.key, url);
        if (c.key === 'twin' && value.present === false) {
            const alt = twinFallback(url);
            if (alt !== url) {
                const second = await get(c.key, alt);
                if (second.present === true) value = second;
            }
        }
        result[c.key] = value;
    }));
    const times = CHECKS.map((c) => result[c.key] && result[c.key].checked_at).filter(Boolean).sort();
    result.checked_at = times[times.length - 1] || (atMs && new Date(atMs).toISOString());
    return result;
}

/** Attach the checks to every sites/tools entry in place; other kinds are left untouched. */
async function attachAgentReady(entries, { fetchImpl = fetch, cache = new Map(), ttl = TTL, timeoutMs = TIMEOUT_MS, now = () => new Date(), concurrency = 12 } = {}) {
    const targets = entries.filter((e) => e && (e.kind === 'sites' || e.kind === 'tools') && httpsOrigin(e.website));
    await mapLimit(targets, concurrency, async (entry) => {
        const agent = await probeSite(entry.website, { fetchImpl, cache, ttl, timeoutMs, now });
        if (agent) entry.agent = agent;
    });
    return entries;
}

module.exports = { TTL, TIMEOUT_MS, CHECKS, httpsOrigin, urlFor, twinFallback, probe, probeSite, attachAgentReady };
