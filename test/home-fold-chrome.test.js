'use strict';
// The home's rail of recently checked cards draws the cards off to the side only when the reader reaches for them
// (server/views.js rail(), public/home.js, openvibe-shared docs/fold.md). The served HTML is whole: the first two cards
// are in the rail as they were, the other fourteen in one block of the shared fold, and nothing else on the home is one.
// In real Chrome at 390 (touch), 768 and 1280: on a phone the block is folded and unstyled at the load while the rail is
// as wide and as tall as unfolded; a touch on the rail opens it before anything moves; a hard swipe along the rail or down
// the page shows a folded card in two frames at most; at 768 and 1280 the rail is on the first screen and open; the page
// never scrolls sideways, shifts no more than unfolded, keeps the block's place for the next visit, and is not folded on
// a reload or an #anchor.
//   node test/home-fold-chrome.test.js
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const shared = require('openvibe-shared/serve');
const h = require('openvibe-shared/browser-harness');
const views = require('../server/views');
const { kinds } = require('../server/sources');

const SITES = ['live', 'chat', 'tools', 'wiki', 'quest', 'trade', 'blog', 'news', 'rent', 'games', 'help', 'space', 'actor', 'codes', 'media', 'cam'];
const entries = SITES.map((id, i) => ({
    kind: 'sites', id, slug: id, name: id[0].toUpperCase() + id.slice(1), group: i % 3 ? 'make' : 'watch',
    description: i % 4 ? `What ${id} does` : `What ${id} does, and a longer line that wraps on a phone`,
    last_checked: `2026-12-30T10:${String(59 - i).padStart(2, '0')}:00.000Z`, sources: [{ url: `https://openvibe.${id}/`, checked_at: '2026-12-30T10:00:00.000Z' }],
    agent: { checked_at: '2026-12-30T10:00:00.000Z', mcp: { present: i % 2 === 0 }, llms: { present: true }, twin: { present: true } },
}));
const counts = Object.fromEntries(Object.keys(kinds).map((k) => [k, k === 'sites' ? entries.length : 0]));

// In the page: the rail, the block in it, and what of it a reader could see.
const STATE = `(() => {
    const rail = document.querySelector('.dir-rail'), more = rail.querySelector('[data-ov-fold]'), r = rail.getBoundingClientRect(), m = more.getBoundingClientRect(), footer = document.getElementById('ov-footer');
    return { folding: document.documentElement.hasAttribute('data-ov-folding'), open: !document.documentElement.hasAttribute('data-ov-folding') || more.hasAttribute('data-ov-open'),
        styled: [...more.children].filter((c) => getComputedStyle(c).display !== 'none').length, cards: more.children.length,
        railTop: r.top, railHeight: Math.round(r.height), railWide: rail.scrollWidth, moreHeight: Math.round(m.height), vh: innerHeight,
        // The page down to the shared footer: the footer is a block of its own (Shared's, guessed 1060 px at 390 and 856 here),
        // folded or not by where the fonts put it, so the whole page's height is Shared's guess, not this rail's.
        doc: Math.round(footer.getBoundingClientRect().top + scrollY), footerFolded: document.documentElement.hasAttribute('data-ov-folding') && !footer.hasAttribute('data-ov-open'),
        cls: Math.round(window.__cls * 1000) / 1000, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        kept: (() => { try { return JSON.parse(localStorage.getItem('ov_fold') || '{}')['/'] || null; } catch { return null; } })() };
})()`;
const WATCH = `(() => { window.__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); })()`;
// Every frame: a folded block a reader could see (on the screen, and for the rail's block inside the rail's own box).
const SAMPLE = `(() => { window.__seen = []; window.__frames = 0; window.__sampling = true;
    const tick = () => { if (!window.__sampling) return; window.__frames++;
        for (const b of document.querySelectorAll('[data-ov-fold]:not([data-ov-open])')) {
            let r = b.getBoundingClientRect(), left = Math.max(0, r.left), right = Math.min(innerWidth, r.right);
            const clip = b.parentElement.closest('.dir-rail');
            if (clip) { const c = clip.getBoundingClientRect(); left = Math.max(left, c.left); right = Math.min(right, c.right); }
            if (r.height && r.top < innerHeight && r.bottom > 0 && right > left) window.__seen.push(b.dataset.ovFold + '@' + window.__frames); }
        requestAnimationFrame(tick); };
    requestAnimationFrame(tick); })()`;
const framesWith = (seen) => new Set(seen.map((x) => x.split('@')[1])).size;
const frame = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))';
// How far the rail's middle is from the screen's.
const MIDDLE = "(() => { const r = document.querySelector('.dir-rail').getBoundingClientRect(); return Math.round(r.top + r.height / 2 - innerHeight / 2); })()";

(async () => {
    // A screen between the page and the shared footer puts the footer more than a screen below the first screen at 390, as
    // the hosted runner's fonts did (12-30: its page was 38 px taller, and the footer stayed folded at its guess), so the
    // footer's own fold is in play on every machine and the measures below do not depend on the fonts.
    const html = views.page('Directories', views.home(kinds, counts, entries), '/', []).replace('<footer id="ov-footer"', '<div style="height: 900px"></div><footer id="ov-footer"');

    // The served HTML: the first two cards in the rail, the other fourteen in one block that spans their columns, every
    // card there, and nothing else on the home folded by this site.
    const rail = html.slice(html.indexOf('<div class="dir-rail"'), html.indexOf('<section class="dir-sec dir-claim">'));
    const block = rail.match(/<div class="dir-rail-more" data-ov-fold-root data-ov-fold="recent-more" style="grid-column: span 14">/);
    assert.ok(block, 'the cards off to the side are one block of the fold, spanning their 14 columns');
    assert.equal((rail.slice(0, block.index).match(/class="dir-card"/g) || []).length, 2, 'the two cards a phone shows are not in the block');
    assert.equal((rail.slice(block.index).match(/class="dir-card"/g) || []).length, 14, 'the other fourteen are');
    for (const e of entries) assert.ok(html.includes(`href="/entries/sites/${e.slug}"`) && html.includes(`<b>${e.name}</b>`), `${e.name} is in the HTML`);
    assert.equal((html.match(/data-ov-fold="/g) || []).length - (html.match(/data-ov-fold="ov-footer"/g) || []).length, 1, 'the rail\'s block is the home\'s only block besides the shared footer');
    assert.ok(html.includes('<script src="/home.js" defer></script>'), 'the home loads the rail\'s opener');
    const few = views.home(kinds, counts, entries.slice(0, 2));
    assert.ok(!few.includes('data-ov-fold') && !few.includes('/home.js'), 'a rail of two cards has no block and no opener');
    const line = (html.match(/<script src="\/shared\/ov-fold-first\.js[^"]*"><\/script>/) || [])[0];
    assert.ok(line && html.indexOf(line) > html.indexOf('/directory.css') && html.indexOf(line) < html.indexOf('</head>'), 'shell.page puts the head line in <head> after the stylesheets');
    if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('home-fold-chrome requires Chrome');
        console.log('home-fold-chrome: browser part skipped (no Chrome)');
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
    try {
        for (const width of [390, 768, 1280]) {
            const where = `${width}px`, height = width < 700 ? 844 : 900, phone = width < 700;
            const tab = async () => {
                const t = await h.openPage(b, await b.newContext(), { width, height, block: ['https://*'] });
                await t.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
                return t;
            };
            const load = async (p, to) => { await p.goto(to, { maxMs: 20000 }); await p.evaluate(frame); return p.evaluate(STATE); };
            const p = await tab(), q = await tab();
            try {
                const s = await load(p, url(folded)), plain = await load(q, url(unfolded));
                assert.equal(s.folding, true, `${where}: a fresh visit folds`);
                assert.equal(plain.folding, false, `${where}: the copy without the head line does not`);
                assert.equal(s.wide, false, `${where}: no sideways scroll`);
                assert.deepEqual([s.railWide, s.railHeight, s.doc], [plain.railWide, plain.railHeight, plain.doc], `${where}: the rail and the page above the shared footer are as wide and as tall folded as unfolded`);
                assert.ok(s.cls <= plain.cls + 0.005, `${where}: layout shift at the load ${s.cls} folded, ${plain.cls} unfolded`);
                if (s.railTop < s.vh) assert.ok(s.open && s.styled === 14, `${where}: the rail is on the first screen, so its block is open`);
                if (!phone) { console.log(`home-fold-chrome ${where}: ok (rail on the first screen, open)`); continue; }

                // On a phone the rail starts below the first screen and shows two cards: the other fourteen are not styled.
                assert.ok(s.railTop > s.vh, `${where}: the rail starts below the first screen (${Math.round(s.railTop)})`);
                assert.equal(s.footerFolded, true, `${where}: the shared footer, more than a screen below, is folded too`);
                assert.deepEqual([s.open, s.styled, s.cards], [false, 0, 14], `${where}: the fourteen cards off to the side are folded and unstyled`);

                // Brought on the screen at a reading pace (by small steps: a synthesized swipe comes in bursts that Shared's
                // look-ahead rightly takes for a fast scroll), its top 50 px showing, the rail stays folded: its block is near,
                // but off to the side inside the rail. (Less than 60 % of it shows, so Shared's peek waits.) A touch on the
                // rail opens it at once, before the finger moves it, at the same size.
                const toRail = (show) => p.evaluate(`new Promise((ok) => { const rail = document.querySelector('.dir-rail');
                    const step = () => { const r = rail.getBoundingClientRect(), d = r.top - innerHeight + ${show};
                        if (Math.abs(d) < 2) return ok({ x: Math.round(r.left + r.width / 2), y: Math.round(innerHeight - ${show} / 2) });
                        scrollBy(0, Math.sign(d) * Math.min(12, Math.abs(d))); setTimeout(step, 40); };
                    step(); })`, 30000);
                const at = await toRail(50), near = await p.evaluate(STATE);
                assert.ok(Math.abs(near.vh - near.railTop - 50) < 2, `${where}: the rail's top is on the screen (${Math.round(near.railTop)})`);
                assert.deepEqual([near.open, near.styled], [false, 0], `${where}: on the screen, the cards off to the side are still folded`);
                await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
                const touched = await p.evaluate(STATE);
                await p.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
                assert.deepEqual([touched.open, touched.styled], [true, 14], `${where}: a touch on the rail opens its block`);
                assert.deepEqual([touched.railWide, touched.railHeight, touched.doc], [s.railWide, s.railHeight, s.doc], `${where}: the rail and the page keep their size as it opens`);
                assert.equal(touched.cls, near.cls, `${where}: nothing shifts as it opens`);

                // The next visit keeps the block's place at this width and is folded again, as tall.
                const next = await load(p, url(folded)), kept = (next.kept || {})[`w${width}`] || Object.values(next.kept || {})[0] || {};
                assert.deepEqual([next.open, next.railHeight, next.moreHeight], [false, s.railHeight, touched.moreHeight], `${where}: folded again on the next visit, as tall`);
                assert.equal((kept['recent-more'] || [])[0], touched.moreHeight, `${where}: the block's open height is kept (${JSON.stringify(next.kept)})`);

                // A hard swipe down the page shows no folded card, and nothing jumps.
                await p.evaluate(SAMPLE);
                await p.send('Input.synthesizeScrollGesture', { x: Math.round(width / 2), y: Math.round(height * 0.7), yDistance: -s.doc, speed: 6000 }, 30000);
                await p.evaluate(frame);
                const down = await p.evaluate('(() => { window.__sampling = false; return { seen: window.__seen, frames: window.__frames, y: scrollY }; })()');
                assert.ok(down.frames >= 5 && down.y > 800, `${where}: the swipe down ran (${down.frames} frames, at ${down.y})`);
                assert.ok(framesWith(down.seen) <= 2, `${where}: a hard swipe down never shows a folded card: ${down.seen}`);
                assert.equal((await p.evaluate(STATE)).railHeight, s.railHeight, `${where}: the rail is as tall after the swipe`);

                // A hard swipe along the folded rail shows a folded card in two frames at most.
                await load(p, url(folded));
                const at2 = await toRail(50);
                assert.equal((await p.evaluate(STATE)).open, false, `${where}: folded before the swipe along the rail`);
                await p.evaluate(SAMPLE);
                await p.send('Input.synthesizeScrollGesture', { x: at2.x, y: at2.y, xDistance: -3000, speed: 6000 }, 30000);
                await p.evaluate(frame);
                const along = await p.evaluate("(() => { window.__sampling = false; return { seen: window.__seen, frames: window.__frames, x: document.querySelector('.dir-rail').scrollLeft }; })()");
                assert.ok(along.frames >= 3 && along.x > 600, `${where}: the swipe along the rail ran (${along.frames} frames, at ${along.x})`);
                assert.ok(framesWith(along.seen) <= 2, `${where}: a hard swipe along the rail never shows a folded card: ${along.seen}`);
                const after = await p.evaluate(STATE);
                assert.deepEqual([after.styled, after.railHeight, after.wide], [14, s.railHeight, false], `${where}: the cards are drawn once reached, the rail as tall, no sideways scroll of the page`);

                // Tab opens it (Shared); a reload or a visit to an #anchor is never folded.
                await load(p, url(folded));
                await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
                await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
                assert.equal((await p.evaluate(STATE)).styled, 14, `${where}: Tab opens the block`);
                await p.send('Page.reload');
                await h.eventually(async () => assert.equal(await p.evaluate('document.readyState'), 'complete'), { timeout: 15000 });
                const again = await p.evaluate(STATE);
                assert.ok(!again.folding && again.styled === 14, `${where}: a reload is not folded`);
                const anchored = await load(q, `${url(folded)}#dir-recent`);
                assert.ok(!anchored.folding && anchored.styled === 14, `${where}: an address with a #section is not folded`);
                console.log(`home-fold-chrome ${where}: ok (folded at the load and on the screen, unstyled; folded frames: swipe down ${framesWith(down.seen)} of ${down.frames}, along the rail ${framesWith(along.seen)} of ${along.frames}; shift ${s.cls} vs ${plain.cls})`);
            } finally { await p.close(); await q.close(); }
        }
    } finally {
        await b.close();
        folded.close(); unfolded.close();
    }
    console.log('home-fold-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
