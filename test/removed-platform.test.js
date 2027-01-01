'use strict';
/**
 * The removed relay platform is named nowhere in this repository, and the platforms that stay still work:
 *
 *   - the "Mirror to another platform" quest still names Twitch, YouTube, Kick and RTMP, and its step still
 *     counts the restream setup task;
 *   - a signed restream task event still completes that quest end to end (completion row and badge);
 *   - a restream event from an older service that still carries the removed platform's id is accepted (200,
 *     quest completed) and left unnamed: the answer and the quest page never echo it, and nothing errors;
 *   - no file in this repository names the removed platform (any casing, separator or spacing) or uses its
 *     id as a platform value. Past CHANGELOG lines are history and stay out of the sweep.
 *
 * The name and the id are built from pieces here on purpose: this file has to look for them without ever
 * writing them, so it excludes itself from the sweep below.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ids } = require('openvibe-contracts');
const { signDeliveryHeaders } = require('openvibe-sdk/events');
const catalog = require('../server/quests/catalog');
const { boot, check, done } = require('./helpers/boot');

const SECRET = 'quest-events-secret-0123456789abcdef';
const REMOVED_NAME = 'robot' + 'streamer';
const REMOVED_ID = 'r' + 's';
const ROOT = path.join(__dirname, '..');
const BINARY = new Set(['.jpg', '.jpeg', '.png', '.gif', '.ico', '.webp', '.woff', '.woff2', '.ttf', '.pdf', '.zip', '.gz']);

/** Every tracked (or newly added) file in this repository, except binaries, this file and past changelog lines. */
function sweptFiles() {
    let names;
    try {
        names = require('child_process').execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    } catch {
        names = [];
        const walk = (dir) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.isFile()) names.push(path.relative(ROOT, full));
            }
        };
        walk(ROOT);
    }
    return names
        .map((name) => path.join(ROOT, name))
        .filter((full) => path.resolve(full) !== __filename
            && path.relative(ROOT, full) !== 'CHANGELOG.md'
            && !BINARY.has(path.extname(full).toLowerCase())
            && fs.statSync(full, { throwIfNoEntry: false })?.isFile())
        .sort();
}

/** The name with every separator and spacing taken out, so "Robot Streamer", "robot-streamer" and the one-word form all match. */
const squashed = (text) => text.toLowerCase().replace(/[-_.\s]/g, '');

const iso = () => new Date().toISOString();
function envelope(eventType, payload, { actor, subject, source = 'live', id } = {}) {
    return {
        event_id: id || ids.newId('event'), event_type: eventType, version: 1, source,
        actor: actor || { type: 'service', id: source }, timestamp: iso(),
        subject: subject || { type: 'thing', id: '1' }, payload,
    };
}
const setupTask = (subject, extra = {}) => envelope('live.setup.task_completed', {
    task: 'restream', user: { type: 'user', id: subject }, title: 'Mirror to another platform', group: 'Stream',
    completed_at: iso(), done: 3, total: 18, ...extra,
}, { actor: { type: 'user', id: subject }, subject: { type: 'user', id: subject } });
function deliver(t, event) {
    const raw = JSON.stringify({ event, seq: 1 });
    return t.get('/internal/events', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...signDeliveryHeaders(raw, SECRET) } });
}

(async () => {
    await check('the restream quest still names Twitch, YouTube, Kick and RTMP and counts the restream task', async () => {
        const quest = catalog.byId('live-setup-restream');
        assert.ok(quest, 'the Mirror to another platform quest is still in the catalog');
        for (const kept of ['Twitch', 'YouTube', 'Kick', 'RTMP']) assert.ok(quest.why.includes(kept), `${kept} is still named`);
        assert.ok(!squashed(quest.why).includes(REMOVED_NAME), 'the removed platform is not named in the quest text');
        const step = quest.steps[0];
        assert.strictEqual(step.event_type, 'live.setup.task_completed');
        assert.deepStrictEqual(step.match, { task: 'restream' });
        assert.ok(catalog.stepCounts(step, { event_type: 'live.setup.task_completed', payload: { task: 'restream' } }), 'the restream task still counts');
        assert.ok(!catalog.stepCounts(step, { event_type: 'live.setup.task_completed', payload: { task: 'emote' } }), 'another task still does not count for it');
    });

    const t = await boot({ env: { QUEST_EVENTS_SECRET: SECRET } });
    try {
        await check('a signed restream task still completes the quest and awards its badge', async () => {
            const u = t.network.addUser('mirrorer');
            const r = await deliver(t, setupTask(u.subject));
            assert.strictEqual(r.status, 200);
            assert.strictEqual(r.json().outcome, 'completed');
            const completions = await t.ctx.s.db.many('SELECT quest_id FROM quest_completions WHERE subject = $1', [u.subject]);
            assert.deepStrictEqual(completions.map((c) => c.quest_id), ['live-setup-restream']);
            const badges = await t.ctx.s.db.many('SELECT badge_id FROM quest_badges WHERE subject = $1', [u.subject]);
            assert.deepStrictEqual(badges.map((b) => b.badge_id), ['live-setup-restreamer']);
            const page = await t.get('/quests/live-setup-restream');
            assert.strictEqual(page.status, 200);
            for (const kept of ['Twitch', 'YouTube', 'Kick', 'RTMP']) assert.ok(page.text.includes(kept), `${kept} is still shown on the quest page`);
            assert.ok(!squashed(page.text).includes(REMOVED_NAME), 'the quest page does not name the removed platform');
        });

        await check('an older service value for the removed platform is accepted and left unnamed, never an error', async () => {
            const u = t.network.addUser('legacy-mirrorer');
            const r = await deliver(t, setupTask(u.subject, { platform: REMOVED_ID }));
            assert.strictEqual(r.status, 200, 'the delivery is accepted');
            assert.strictEqual(r.json().outcome, 'completed', 'the quest still completes');
            assert.ok(!squashed(r.text).includes(REMOVED_NAME), 'the answer does not name it');
            assert.ok(!r.text.includes(REMOVED_ID), 'the answer does not echo its id');
            const page = await t.get('/quests/live-setup-restream');
            assert.ok(!squashed(page.text).includes(REMOVED_NAME), 'the quest page does not name it');
        });
    } finally { await t.close(); }

    await check('nothing in this repository names the removed platform or uses its id as a platform value', async () => {
        const files = sweptFiles();
        assert.ok(files.length > 50, 'the sweep really walks the repository');
        const named = [];
        const platformValue = new RegExp(`platform\\s*[:=]\\s*['"]?${REMOVED_ID}\\b|'${REMOVED_ID}'|"${REMOVED_ID}"`, 'i');
        for (const file of files) {
            const text = fs.readFileSync(file, 'utf8');
            if (squashed(text).includes(REMOVED_NAME)) named.push(`${path.relative(ROOT, file)}: names it`);
            else if (platformValue.test(text)) named.push(`${path.relative(ROOT, file)}: uses its id`);
        }
        assert.deepStrictEqual(named, [], 'no file names the removed platform');
    });

    done();
})();
