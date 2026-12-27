'use strict';
const assert = require('assert');
const { ids, validate } = require('openvibe-contracts');
const { signDeliveryHeaders } = require('openvibe-sdk/events');
const { boot, check, done } = require('./helpers/boot');
const SECRET = 'achievement-test-events-secret-0123456789';
(async () => {
    const t = await boot({ env: { QUEST_EVENTS_SECRET: SECRET, QUEST_ACHIEVEMENT_CARDS: 'on' } });
    try {
        const user = t.network.addUser('quester');
        const at = new Date().toISOString();
        const event = { event_id: ids.newId('event'), event_type: 'live.stream.started', version: 1, source: 'live',
            actor: { type: 'user', id: user.subject }, timestamp: at, subject: { type: 'stream', id: '7' },
            payload: { stream_id: 7, channel: { username: 'quester', display_name: 'Quester', url: 'https://openvibe.live/@quester', subject: { type: 'user', id: user.subject } },
                title: 'A stream', category: null, protocol: 'webrtc', is_nsfw: false, started_at: at } };
        const raw = JSON.stringify({ event, seq: 1 });
        const deliver = () => t.get('/internal/events', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...signDeliveryHeaders(raw, SECRET) } });
        let outgoing;
        await check('completion commits one public named achievement with its rewards and replay adds nothing', async () => {
            assert.strictEqual((await deliver()).status, 200);
            assert.strictEqual((await deliver()).status, 200);
            const all = (await t.ctx.s.db.many('SELECT envelope FROM event_outbox')).map((r) => r.envelope).filter((e) => e.event_type === 'quest.completed');
            assert.strictEqual(all.length, 1);
            outgoing = all[0];
            assert.strictEqual(outgoing.visibility, 'public');
            assert.strictEqual(validate('quest.completed', outgoing.payload).valid, true);
            assert.strictEqual(outgoing.payload.person, user.subject);
            assert.ok(outgoing.payload.achievement.rewards.includes('25 XP'));
            assert.match(outgoing.payload.achievement.url, /\/quests\/go-live\?achievement=/);
        });
        await check('the public group and quest page carry the same stable discussion reference', async () => {
            const group = outgoing.payload.group_id;
            const response = await t.get(`/api/v1/achievements/${encodeURIComponent(group)}`);
            assert.strictEqual(response.status, 200, response.text);
            assert.strictEqual(response.json().item.id, `f:quest:achievement:${group}`);
            assert.strictEqual(response.json().item.achievements.length, 1);
            const page = await t.get(`/quests/go-live?achievement=${encodeURIComponent(group)}`);
            assert.strictEqual(page.status, 200);
            assert.ok(page.text.includes('data-ov-achievement-card'));
            assert.ok(page.text.includes(group));
            const no = await t.get(`/api/v1/achievements/${user.subject}~9999999999`);
            assert.strictEqual(no.status, 404);
        });
        await check('an outbox failure rolls back a new completion and its badge', async () => {
            const { apply } = require('../server/quests/apply');
            const other = ids.newId('user');
            const changed = { ...event, actor: { type: 'user', id: other }, payload: { ...event.payload, channel: { ...event.payload.channel, subject: { type: 'user', id: other } } } };
            await assert.rejects(t.ctx.s.db.tx((db) => apply(db, changed, { at, newId: () => `qcp_${ids.ulid()}`, outbox: { emitIn: async () => { throw new Error('outbox unavailable'); } } })), /outbox unavailable/);
            assert.strictEqual((await t.ctx.s.db.many('SELECT id FROM quest_completions WHERE subject = $1', [other])).length, 0);
        });
    } finally { await t.close(); }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
