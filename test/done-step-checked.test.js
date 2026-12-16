'use strict';
// A finished step's box is checked, so it agrees with "Completed" and 1/1 (12-16, Codex's UI note #1268: on the Set up
// your channel series at 390 px, Create your stream slot and Choose how you stream showed an empty box beside a task
// marked Completed and 1/1). An unfinished step keeps its empty box.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const quests = require('../server/render/quests');
const quest = { id: 'q.demo', title: 'Make a demo', why: 'A demo.', site: 'openvibe.live', steps: [{ label: 'Do the thing', event_type: 'live.go', site: 'openvibe.live', count: 1 }, { label: 'Do it twice', event_type: 'live.go', site: 'openvibe.live', count: 2 }], reward: { badge: { name: 'Demo' }, coins: 0 } };
const done = String(quests.card(quest, { seen: new Map([[0, 1], [1, 2]]), completedAt: '2026-12-10T00:00:00Z' }));
assert.strictEqual((done.match(/<li class="is-done">/g) || []).length, 2, 'both steps of a completed quest are checked');
const half = String(quests.card(quest, { seen: new Map([[0, 1], [1, 1]]) }));
assert.strictEqual((half.match(/<li class="is-done">/g) || []).length, 1, 'only the step that reached its count');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
assert.match(css, /\.quest-steps li\.is-done::before \{ background: var\(--success, #22c55e\);/);
assert.match(css, /\.quest-steps li\.is-done::after \{ content: '';/);
console.log('done-step-checked: a finished step is checked');
