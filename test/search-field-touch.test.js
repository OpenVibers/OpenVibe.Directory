'use strict';
// The search pill's field and the breadcrumbs are a finger's target (12-09, Codex's 360 px walk: UI note #410, the
// field hit only 183 x 20 inside a 328 x 58 pill; UI note #411, the breadcrumb back to OpenVibe sites hit at 97 x 17).
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'directory.css'), 'utf8');
assert.match(css, /\.dir-search > svg \{[^}]*pointer-events: none;/, 'a tap on the icon goes to the field');
assert.match(css, /\.dir-search input \{ align-self: stretch; min-height: 44px; margin-left: -46px; padding-left: 46px; border-radius: 999px 0 0 999px; \}/, 'the field takes the pill\'s height and reaches its left edge, under the icon (UI note #447)');
assert.match(css, /@media \(max-width: 420px\) \{ \.dir-search input \{ margin-left: -40px; padding-left: 40px; \} \}/, 'with the narrower padding and gap on a phone');
assert.match(css, /@media \(pointer: coarse\) \{ \.dir-crumbs a \{[^}]*min-height: 44px; \} \}/, 'the breadcrumbs are 44 px on a touch screen');
assert.match(css, /\.dir-fine a \{[^}]*min-height: 44px; min-width: 44px;[^}]*\}/, 'entry JSON/Markdown controls are 44 px touch targets');
console.log('search-field-touch: the search field fills its pill, the breadcrumbs and entry format controls are 44 px: passed');
