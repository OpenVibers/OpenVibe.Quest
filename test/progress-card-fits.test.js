'use strict';
// The quest log's progress cards fit a 320 px screen (12-16, Codex's UI note #1435: "Settle in across the network"
// ran to 333 px, cutting its Active badge). Two causes: the list's grid column was auto (it grew to a card's minimum
// width), and the site chip's "OpenVibe.Network" could not break. The column is minmax(0, 1fr), and a site name may
// break after its dot.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'quest-visual.css'), 'utf8');
assert.match(css, /\.q-progress-list \{[^}]*grid-template-columns: minmax\(0, 1fr\)/, 'the list column may shrink below a card\'s minimum');
const pages = fs.readFileSync(path.join(__dirname, '..', 'server', 'http', 'pages.js'), 'utf8');
assert.ok(pages.includes('${wrappableName(siteName(q.site))}'), 'the progress card\'s site chip may break after a dot');
const { html, raw } = require('../server/render/html');
const wrappableName = (name) => String(name).split('.').flatMap((part, i) => (i ? [raw('.<wbr>'), part] : [part]));
assert.strictEqual(String(html`<span>${wrappableName('OpenVibe.Network')}</span>`), '<span>OpenVibe.<wbr>Network</span>');
assert.strictEqual(String(html`<span>${wrappableName('a<b>.c')}</span>`), '<span>a&lt;b&gt;.<wbr>c</span>', 'each part is still escaped');
assert.ok(pages.includes("const wrappableName = (name) => String(name).split('.').flatMap((part, i) => (i ? [raw('.<wbr>'), part] : [part]));"), 'the same helper as tested here');
assert.ok(pages.includes('${wrappableName(e.event_type)}'), 'the event table lets an identifier break after a dot too');
console.log('progress-card-fits: the quest log fits 320 px');
