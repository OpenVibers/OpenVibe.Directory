'use strict';
// A card's count reads in every hue on a light theme (12-13, UI note #922, Bright: the OpenVibe tools count was green at
// 2.90:1; at hsl(h 70% 38%), 34 of 72 hues were under 4.5:1 on the light card, yellow 2.43:1). Where relative colour works
// the count keeps its hue with OKLCH lightness at most .5, measured 5:1 or better on every hue in Chrome.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'directory.css'), 'utf8');
assert.ok(css.includes('html[data-theme-mode=light] .dir-count { color: hsl(var(--h, 217) 70% 38%); }'), 'the light count keeps its plain fallback');
assert.ok(/@supports \(color: oklch\(from red l c h\)\) \{ html\[data-theme-mode=light\] \.dir-count \{ color: oklch\(from hsl\(var\(--h, 217\) 70% 38%\) min\(l, \.5\) c h\); \} \}/.test(css),
    'and, with relative colour, no more than OKLCH lightness .5');
assert.ok(css.indexOf('@supports (color: oklch(from red l c h)) { html[data-theme-mode=light] .dir-count') > css.indexOf('html[data-theme-mode=light] .dir-count { color: hsl('), 'the capped rule comes after the fallback');
console.log('count ink: a card count reads in every hue on a light theme');
