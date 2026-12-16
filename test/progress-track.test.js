'use strict';
// A progress bar is drawn in the site's colours (12-16, Codex's UI note #1321: in dark the browser's own empty track was a
// bright white line the width of the box, much like a full bar, on 0/3 and 0/1 quests). The native look is off; the track
// is muted, the fill is the accent, and a value of 0 draws no fill.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
const rule = /\nprogress \{([^}]*)\}/.exec(css);
assert.ok(rule, 'progress has a rule of its own');
assert.match(rule[1], /appearance: none/, 'the browser\'s own bar is off');
assert.match(rule[1], /background: color-mix\(in srgb, var\(--text-muted[^)]*\) 26%, transparent\)/, 'the track is muted');
assert.match(css, /progress::-webkit-progress-bar \{ background: transparent; \}/, 'Chrome and Safari draw no light track under it');
assert.match(css, /progress::-webkit-progress-value \{ background: var\(--accent/, 'the fill is the accent');
assert.match(css, /progress::-moz-progress-bar \{ background: var\(--accent/, 'in Firefox too');
console.log('progress-track: a progress bar is a muted track with an accent fill, nothing at 0');
