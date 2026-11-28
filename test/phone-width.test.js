'use strict';
// A phone sees the whole page (11-28, a phone sweep of every site): at 360 px the home and a kind's page were 373 px wide.
// The hero's and the main column's grids sized their one column to their widest child's minimum (the search row, the
// header beside its big tile); they are minmax(0, 1fr) now, the header's words may wrap, and the search row gives.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'directory.css'), 'utf8');
assert.ok(/\.dir-hero \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/.test(css), 'the hero\'s column gives');
assert.ok(/\.dir-main \{ min-width: 0; display: grid; grid-template-columns: minmax\(0, 1fr\);/.test(css), 'the main column gives');
assert.ok(css.includes('.dir-head > div { flex: 1 1 auto; min-width: 0; }'), 'the header\'s words wrap beside the tile');
assert.ok(css.includes('.dir-search select { min-width: 0; max-width: 40%; }'), 'the picker may narrow');
console.log('phone-width: the hero, the main column and the search row fit a 360 px phone');
