'use strict';
// The .pick-row chips wrap instead of scrolling off a phone's edge (Codex's UI note #134, 12-08: the site filters were
// clipped after "Communi…" with nothing to say there were more). The row is hidden on a desktop and shown on a phone.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
const rules = [...css.matchAll(/\.pick-row \{([^}]*)\}/g)].map((m) => m[1]);
assert.ok(rules.length >= 2, 'the row has its desktop and phone rules');
assert.ok(rules.some((r) => /display:\s*flex/.test(r) && /flex-wrap:\s*wrap/.test(r)), 'on a phone the chips wrap');
assert.ok(!rules.some((r) => /overflow-x:\s*auto/.test(r)), 'nothing scrolls sideways out of sight');
console.log('chips-wrap: .pick-row wraps on a phone; every site filter is in sight');
