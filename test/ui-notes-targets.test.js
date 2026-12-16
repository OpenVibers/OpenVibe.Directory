'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'directory.css'), 'utf8');
assert.match(css, /\.dir-search button \{ background: var\(--accent-strong, var\(--accent, #3b82f6\)\); color: var\(--on-accent-strong, #fff\); \}/);
assert.match(css, /\.dir-sources a \{ display: inline-flex; align-items: center; min-height: 44px; \}/);
console.log('Directory: Search uses accent foreground and source links have a 44 px hit height');
