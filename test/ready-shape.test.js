'use strict';
// Readiness in openvibe-shared/ready's shape (12-05): the status page read Directory's ad-hoc {status:'ok'} as degraded.
// Now /api/ready carries ready and named checks, and the sources check passes.
const assert = require('assert');
const http = require('http');
process.env.NODE_ENV = 'test';
const { createApp } = require('../server/app');
(async () => {
    const app = createApp({ auth: null });
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/ready`);
        const body = await res.json();
        assert.strictEqual(res.status, 200, JSON.stringify(body));
        assert.strictEqual(body.ready, true, JSON.stringify(body));
        assert.strictEqual(body.checks.sources.status, 'ok', 'the sources check really passed');
        console.log('directory ready shape: ready, named checks, sources ok: passed');
    } finally { server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
