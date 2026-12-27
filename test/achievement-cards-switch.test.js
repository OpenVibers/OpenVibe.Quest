'use strict';
/**
 * Public achievement cards stay off until QUEST_ACHIEVEMENT_CARDS=on: Events must accept quest.completed (a refusal
 * is permanent in the SDK outbox) and Shared, Community and Network must render the card first. Off: a completion
 * queues no quest.completed, the group is 404 and a quest page shows no card. On: the privacy text says a public
 * event goes out for every completion, and an account deletion drops the person's quest.completed events from the
 * outbox (sent or not) and their group pages stop answering.
 */
const assert = require('assert');
const http = require('http');
const { ids } = require('openvibe-contracts');
const { signDeliveryHeaders } = require('openvibe-sdk/events');
const { createNetworkSender } = require('openvibe-sdk/account-data');
const { boot, check, done } = require('./helpers/boot');
const achievements = require('../server/quests/achievements');

const SECRET = 'achievement-switch-events-secret-0123456789';

function streamStarted(subject, at) {
    return { event_id: ids.newId('event'), event_type: 'live.stream.started', version: 1, source: 'live',
        actor: { type: 'user', id: subject }, timestamp: at, subject: { type: 'stream', id: '7' },
        payload: { stream_id: 7, channel: { username: 'quester', display_name: 'Quester', url: 'https://openvibe.live/@quester', subject: { type: 'user', id: subject } },
            title: 'A stream', category: null, protocol: 'webrtc', is_nsfw: false, started_at: at } };
}
const deliver = (t, event) => {
    const raw = JSON.stringify({ event, seq: 1 });
    return t.get('/internal/events', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...signDeliveryHeaders(raw, SECRET) } });
};
const cardEvents = async (t) => (await t.ctx.s.db.many('SELECT id, envelope FROM event_outbox')).filter((r) => r.envelope.event_type === 'quest.completed');

/** Network's internal routes for the deletion confirmation, and its token endpoint. */
async function startNetworkStub() {
    const calls = [];
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
            if (req.url === '/oauth/token') return json(200, { access_token: 'tok_quest', token_type: 'Bearer', expires_in: 300, scope: 'openvibe.network' });
            calls.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString() || 'null') });
            return json(201, {});
        });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => server.close(r)) };
}

(async () => {
    await check('off by default: a completion queues no quest.completed, the group is 404 and the quest page shows no card', async () => {
        const t = await boot({ env: { QUEST_EVENTS_SECRET: SECRET } });
        try {
            assert.strictEqual(t.config.achievementCards, false);
            const user = t.network.addUser('quester');
            assert.strictEqual((await deliver(t, streamStarted(user.subject, new Date().toISOString()))).status, 200);
            const finished = await t.ctx.s.db.maybe('SELECT completed_at FROM quest_completions WHERE subject = $1 AND quest_id = $2', [user.subject, 'go-live']);
            assert.ok(finished, 'the quest still completes');
            assert.deepStrictEqual(await cardEvents(t), [], 'nothing for Events to refuse');
            const group = achievements.groupId(user.subject, finished.completed_at);
            assert.strictEqual((await t.get(`/api/v1/achievements/${encodeURIComponent(group)}`)).status, 404);
            assert.strictEqual((await t.get(`/achievements/${encodeURIComponent(group)}`)).status, 404);
            const page = await t.get(`/quests/go-live?achievement=${encodeURIComponent(group)}`);
            assert.strictEqual(page.status, 200);
            assert.ok(!page.text.includes('data-ov-achievement-card'), 'no card without its discussion');
            assert.ok(!/ov-home(\.[0-9a-f]+)?\.js/.test(page.text), 'ov-home.js is not loaded for a card');
            const mine = await t.get('/quests/go-live', { as: user });
            assert.ok(!mine.text.includes('data-ov-achievement-card'));
            const how = await t.get('/how-it-works');
            assert.ok(how.text.includes('The only thing anyone else can read about you is that badge list'));
            assert.ok(!how.text.includes('quest.completed'));
        } finally { await t.close(); }
    });

    await check('on: the privacy text says a public event goes out for every completion', async () => {
        const t = await boot({ env: { QUEST_EVENTS_SECRET: SECRET, QUEST_ACHIEVEMENT_CARDS: 'on' } });
        try {
            const how = await t.get('/how-it-works');
            assert.strictEqual(how.status, 200);
            assert.match(how.text, /Each time you complete a first-party quest, Quest also sends a public event \(<code>quest\.completed<\/code>\)/);
            assert.ok(how.text.includes('OpenVibe.Network shows it as an\nachievement card'));
            assert.ok(!how.text.includes('The only thing anyone else can read about you'), 'no longer claims the badge list is all that is public');
            const user = t.network.addUser('quester');
            const me = await t.get('/me', { as: user });
            assert.ok(me.text.includes('shared as a public achievement card'), me.status);
        } finally { await t.close(); }
    });

    await check('on: an account deletion drops the person\'s quest.completed events, sent or not, keeps others\', and 404s their group', async () => {
        const stub = await startNetworkStub();
        const sender = createNetworkSender({ networkInternalUrl: stub.url, clientId: 'quest', clientSecret: 'quest-secret' });
        const t = await boot({ env: { QUEST_EVENTS_SECRET: SECRET, QUEST_ACHIEVEMENT_CARDS: 'on' }, accountSend: sender });
        try {
            const a = t.network.addUser('leaver');
            const b = t.network.addUser('stayer');
            const at = new Date().toISOString();
            assert.strictEqual((await deliver(t, streamStarted(a.subject, at))).status, 200);
            assert.strictEqual((await deliver(t, streamStarted(b.subject, at))).status, 200);
            // A's second card is still waiting for the relay; mark the first as already sent.
            const [first] = await cardEvents(t);
            await t.ctx.s.db.exec('UPDATE event_outbox SET sent_at = $1 WHERE id = $2', [Date.now(), first.id]);
            await t.ctx.s.db.exec(`INSERT INTO event_outbox (event_id, envelope, created_at) VALUES ($1, $2, $3)`,
                [ids.newId('event'), JSON.stringify({ event_type: 'quest.completed', source: 'quest', payload: { person: a.subject } }), Date.now()]);
            assert.strictEqual((await cardEvents(t)).filter((r) => r.envelope.payload.person === a.subject).length, 2);
            const group = (await cardEvents(t)).find((r) => r.envelope.payload.person === a.subject).envelope.payload.group_id;
            assert.strictEqual((await t.get(`/api/v1/achievements/${encodeURIComponent(group)}`)).status, 200);

            const del = { event_id: 'evt_01JZ0000000000000000000D77', event_type: 'network.account.deleted', source: 'network',
                payload: { deletion_id: 'del_01JZ0000000000000000000D77', subject: a.subject } };
            const res = await deliver(t, del);
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.json().outcome, 'erased');
            const left = await cardEvents(t);
            assert.strictEqual(left.filter((r) => r.envelope.payload.person === a.subject).length, 0, 'no card of the deleted person is left to send');
            assert.strictEqual(left.filter((r) => r.envelope.payload.person === b.subject).length, 1, 'someone else\'s card stays');
            assert.strictEqual((await t.get(`/api/v1/achievements/${encodeURIComponent(group)}`)).status, 404);
            assert.strictEqual((await t.get(`/achievements/${encodeURIComponent(group)}`)).status, 404);
            const confirmation = stub.calls.find((c) => c.url === '/internal/account-deletions/del_01JZ0000000000000000000D77/confirmations');
            assert.ok(confirmation, 'the confirmation was sent');
            assert.strictEqual(confirmation.body.erased.achievement_events, 2);
        } finally { await t.close(); await stub.close(); }
    });

    done();
})().catch((e) => { console.error(e); process.exit(1); });
