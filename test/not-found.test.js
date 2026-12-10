'use strict';
// A browser that asks for something not here gets a page, not a bare "Not found" (12-09: the error-page walk found
// plain text with no bar, no footer and a 980 px layout on a phone). The network's not-found card in the site's frame,
// the search under it, status 404, never indexed. Other clients keep the short text.
//   node --test test/not-found.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../server/sources');
const { createApp } = require('../server/app');

test('a missing page, directory and listing answer 404 with the not-found card in the site frame', async () => {
  const store = createStore({ fetchImpl: async () => ({ ok: false, status: 503 }) }); store.start = () => {};
  store.state.entries.set('sites', [{ kind: 'sites', id: 'x', slug: 'x', name: 'X', description: 'Test', website: 'https://example.com/', last_checked: '2026-11-10T00:00:00.000Z', sources: [] }]);
  const server = createApp({ store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const html = { headers: { accept: 'text/html,application/xhtml+xml' } };
    for (const [path, title] of [['/this-page-does-not-exist-1209', 'Page not found'], ['/kinds/nope', 'No directory by that name'], ['/entries/sites/nope', 'Listing not found']]) {
      const r = await fetch(base + path, html);
      const body = await r.text();
      assert.equal(r.status, 404, path);
      assert.match(body, /<meta name="viewport"/, `${path}: a phone layout`);
      assert.match(body, /id="navbar-mount"/, `${path}: the network bar`);
      assert.match(body, new RegExp(`<section class="ovk-gone"[^]*<h1 id="ovk-gone-h" class="ovk-gone-title">${title}</h1>`), `${path}: the not-found card`);
      assert.match(body, /href="\/"[^>]*>All directories<|>All directories</, `${path}: a way on`);
      assert.match(body, /class="dir-search"/, `${path}: the search`);
      assert.match(body, /noindex/, `${path}: never indexed`);
    }
    const plain = await fetch(base + '/this-page-does-not-exist-1209', { headers: { accept: '*/*' } });
    assert.equal(plain.status, 404);
    assert.equal(await plain.text(), 'Not found', 'a client that is not a browser keeps the short text');
  } finally { server.close(); }
});
