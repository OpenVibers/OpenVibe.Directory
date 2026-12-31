'use strict';
// The home rail's folded cards (server/views.js rail(), public/home.js) when the tallest card is one of the folded: the
// rail is as tall as its tallest card, so folded it is shorter than open. In real Chrome at 390 (touch): the block is
// folded at the load, and opened before any of the rail is on the screen, so the rail on the screen is always as tall as
// unfolded and the section below it never moves where the reader sees it, at a reading pace and in a hard swipe. A link
// to a folded card's text (#:~:text=, which location.hash does not show) reaches it as on the unfolded page.
//   node test/home-rail-open-chrome.test.js
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const shared = require('openvibe-shared/serve');
const h = require('openvibe-shared/browser-harness');
const views = require('../server/views');
const { kinds } = require('../server/sources');

const SITES = ['live', 'chat', 'tools', 'wiki', 'quest', 'trade', 'blog', 'news', 'rent', 'games', 'help', 'space', 'actor', 'codes', 'media', 'cam'];
const TALL = 5;   // a folded card: two lines of text and the agent badges; every other card one short line and none
const entries = SITES.map((id, i) => ({
    kind: 'sites', id, slug: id, name: `${id[0].toUpperCase()}${id.slice(1)}rail`, group: 'make',
    description: i === TALL ? `What ${id} does, and a longer line that wraps on a phone and wraps again` : 'Short',
    last_checked: `2026-12-30T10:${String(59 - i).padStart(2, '0')}:00.000Z`, sources: [{ url: `https://openvibe.${id}/`, checked_at: '2026-12-30T10:00:00.000Z' }],
    ...(i === TALL ? { agent: { checked_at: '2026-12-30T10:00:00.000Z', mcp: { present: true }, llms: { present: true }, twin: { present: true } } } : {}),
}));
const counts = Object.fromEntries(Object.keys(kinds).map((k) => [k, k === 'sites' ? entries.length : 0]));

const STATE = `(() => { const rail = document.querySelector('.dir-rail'), more = rail.querySelector('.dir-rail-more');
    return { folding: document.documentElement.hasAttribute('data-ov-folding'), open: !document.documentElement.hasAttribute('data-ov-folding') || more.hasAttribute('data-ov-open'),
        styled: [...more.children].filter((c) => getComputedStyle(c).display !== 'none').length, railTop: Math.round(rail.getBoundingClientRect().top),
        railHeight: Math.round(rail.getBoundingClientRect().height), y: Math.round(scrollY), x: Math.round(rail.scrollLeft), vh: innerHeight }; })()`;
// Every frame: the rail while any of it is on the screen (folded or not, its height), and the section below it while on the screen.
const SAMPLE = `(() => { window.__frames = []; window.__sampling = true;
    const tick = () => { if (!window.__sampling) return;
        const rail = document.querySelector('.dir-rail'), more = rail.querySelector('.dir-rail-more'), r = rail.getBoundingClientRect(), c = document.querySelector('.dir-claim').getBoundingClientRect();
        window.__frames.push({ rail: r.top < innerHeight && r.bottom > 0, folded: document.documentElement.hasAttribute('data-ov-folding') && !more.hasAttribute('data-ov-open'),
            h: Math.round(r.height), claim: c.top < innerHeight && c.bottom > 0 ? Math.round(c.top + scrollY) : null });
        requestAnimationFrame(tick); };
    requestAnimationFrame(tick); })()`;
const STOP = '(() => { window.__sampling = false; return window.__frames; })()';
const frame = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))';

(async () => {
    const html = views.page('Directories', views.home(kinds, counts, entries), '/', []);
    const line = (html.match(/<script src="\/shared\/ov-fold-first\.js[^"]*"><\/script>/) || [])[0];
    assert.ok(line, 'the page has the fold\'s head line');
    assert.ok(html.indexOf(`<b>${entries[TALL].name}</b>`) > html.indexOf('data-ov-fold="recent-more"'), 'the tall card is one of the folded');
    if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('home-rail-open-chrome requires Chrome');
        console.log('home-rail-open-chrome: browser part skipped (no Chrome)');
        return;
    }
    const serve = async (page) => {
        const app = express();
        app.get('/', (_req, res) => res.type('html').send(page));
        app.use('/shared', shared.handler());
        app.use(express.static(path.join(__dirname, '..', 'public')));
        return new Promise((resolve, reject) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); s.once('error', reject); });
    };
    const folded = await serve(html), unfolded = await serve(html.replace(line, ''));
    const url = (s) => `http://127.0.0.1:${s.address().port}/`;
    const b = await h.launch({ tmpDir: process.env.TMPDIR });
    const tab = async () => h.openPage(b, await b.newContext(), { width: 390, height: 844, block: ['https://*'] });
    const load = async (p, to) => { await p.goto(to, { maxMs: 20000 }); await p.evaluate(frame); return p.evaluate(STATE); };
    // While the rail is on the screen it is open and as tall as unfolded; the section below, while on the screen, stays put.
    // A hard swipe moves the page off the main thread: like test/home-fold-chrome.test.js, two such frames at most.
    const steady = (frames, plain, how, allow = 0) => {
        const seen = frames.filter((f) => f.rail);
        assert.ok(seen.length >= 3, `${how}: the rail came on the screen (${seen.length} frames)`);
        const bad = seen.filter((f) => f.folded || f.h !== plain.railHeight);
        assert.ok(bad.length <= allow, `${how}: the rail on the screen is open and ${plain.railHeight} px tall in every frame but ${allow} (${bad.length} of ${seen.length} are not): ${JSON.stringify(bad.slice(0, 3))}`);
        const at = [...new Set(frames.map((f) => f.claim).filter((v) => v !== null))];
        assert.ok(at.length <= 1 + allow, `${how}: the section below the rail does not move on the screen (${at})`);
    };
    try {
        const q = await tab(), plain = await load(q, url(unfolded));
        await q.close();

        // At a reading pace, until the whole rail and the section below are on the screen, and on past the peek.
        const p = await tab();
        const s = await load(p, url(folded));
        assert.deepEqual([s.folding, s.open, s.styled], [true, false, 0], 'the load is folded and the fourteen are not styled');
        assert.ok(s.railTop > s.vh && s.railHeight < plain.railHeight, `folded at the load the rail is shorter (${s.railHeight} < ${plain.railHeight}), below the screen (${s.railTop})`);
        await p.evaluate(SAMPLE);
        await p.evaluate(`new Promise((ok) => { const rail = document.querySelector('.dir-rail');
            const step = () => { const d = rail.getBoundingClientRect().top - innerHeight * 0.3;
                if (Math.abs(d) < 2) return ok(); scrollBy(0, Math.sign(d) * Math.min(12, Math.abs(d))); setTimeout(step, 40); };
            step(); })`, 30000);
        // The shared peek runs 700 ms after most of the rail is on the screen and scrolls it: a script's scroll, no input.
        await h.eventually(async () => assert.ok((await p.evaluate("document.querySelector('.dir-rail').scrollLeft")) > 4), { timeout: 8000 }).catch(() => {});
        await p.evaluate(frame);
        steady(await p.evaluate(STOP), plain, 'at a reading pace');
        assert.equal((await p.evaluate(STATE)).styled, 14, 'the fourteen are drawn');
        await p.close();

        // A hard swipe down the page from the load.
        const w = await tab();
        assert.equal((await load(w, url(folded))).open, false, 'folded before the swipe');
        await w.evaluate(SAMPLE);
        // To where the rail is in the middle of the screen, so it comes on the screen during the swipe and stays.
        await w.send('Input.synthesizeScrollGesture', { x: 195, y: 700, yDistance: -(s.railTop - s.vh / 2), speed: 6000 }, 30000);
        await w.evaluate(frame);
        steady(await w.evaluate(STOP), plain, 'in a hard swipe', 2);
        await w.close();

        // A link to a folded card's text reaches it, as on the unfolded page.
        const fragment = `#:~:text=${entries[13].name}`, at = {};
        for (const [name, srv] of [['folded', folded], ['unfolded', unfolded]]) {
            const t = await tab();
            await t.goto(url(srv) + fragment, { maxMs: 20000 });
            await h.eventually(async () => assert.ok((await t.evaluate(STATE)).x > 0), { timeout: 8000 }).catch(() => {});
            at[name] = await t.evaluate(STATE);
            await t.close();
        }
        assert.ok(at.unfolded.x > 0 && at.unfolded.y > 0, `the unfolded page goes to the text (${at.unfolded.x}, ${at.unfolded.y})`);
        assert.deepEqual([at.folded.open, at.folded.x, at.folded.y], [true, at.unfolded.x, at.unfolded.y], 'a link to a folded card\'s text opens the rail and goes to it');
        console.log(`home-rail-open-chrome 390px: ok (folded ${s.railHeight} px at the load, ${plain.railHeight} px on the screen; text link at ${at.folded.x}, ${at.folded.y})`);
    } finally {
        await b.close();
        folded.close(); unfolded.close();
    }
    console.log('home-rail-open-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
