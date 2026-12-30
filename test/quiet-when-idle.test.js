'use strict';
/**
 * A quiet site costs next to nothing (2026-12-30: 11 % of a core with few people on it). Locally, idle, Quest asked the
 * database 103 times a minute: 60 were the outbox relay looking for unsent rows every second, the rest retry timers
 * re-sending the same failing rows on a fixed clock. This file holds the repairs:
 *   - the retry timer waits twice as long after each pass that settles nothing, and comes back soon after a fresh failure;
 *   - the search/achievement outbox relay checks once a minute (every row queued is kicked);
 *   - experience is awarded right after a completion, not by a 30 s timer;
 *   - an event that names nobody Quest may credit costs no transaction and no receipt.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const { signDeliveryHeaders } = require('openvibe-sdk/events');
const { ids } = require('openvibe-contracts');
const { startRetryTimer } = require('../server/quests/retry-timer');

const SECRET = 'quest-events-secret-0123456789abcdef';

/** A clock and a timer the test turns by hand. */
function fakeTimers() {
    let t = 0; const armed = [];
    return {
        now: () => t,
        setTimer: (fn, ms) => { const h = { fn, at: t + ms, ms, live: true }; armed.push(h); return h; },
        clearTimer: (h) => { if (h) h.live = false; },
        pending: () => armed.filter((h) => h.live),
        async fire() { const h = armed.filter((x) => x.live).sort((a, b) => a.at - b.at)[0]; h.live = false; t = h.at; await h.fn(); },
        advance: (ms) => { t += ms; },
    };
}

(async () => {
    await check('a retry pass that settles nothing waits twice as long each time, up to the cap; one that settles resets it', async () => {
        const ft = fakeTimers();
        let settled = 0;
        const timer = startRetryTimer({ run: async () => settled, baseMs: 30_000, maxMs: 240_000, ...ft });
        const waits = [ft.pending()[0].ms];
        for (let i = 0; i < 5; i++) { await ft.fire(); waits.push(ft.pending()[0].ms); }
        assert.deepStrictEqual(waits, [30_000, 60_000, 120_000, 240_000, 240_000, 240_000]);
        settled = 2; await ft.fire();
        assert.strictEqual(ft.pending()[0].ms, 30_000, 'a pass that settled rows keeps the base wait');
        timer.stop();
        assert.strictEqual(ft.pending().length, 0);
    });

    await check('a fresh failure brings a long wait back to the base, never pushing an earlier pass later', async () => {
        const ft = fakeTimers();
        const timer = startRetryTimer({ run: async () => 0, baseMs: 30_000, maxMs: 600_000, ...ft });
        for (let i = 0; i < 4; i++) await ft.fire();
        assert.strictEqual(ft.pending()[0].ms, 480_000);
        ft.advance(1000); timer.reset();
        assert.strictEqual(ft.pending().length, 1);
        assert.strictEqual(ft.pending()[0].at - ft.now(), 30_000, 'the next pass comes 30 s after the failure');
        ft.advance(20_000); timer.reset();
        assert.strictEqual(ft.pending()[0].at - ft.now(), 10_000, 'a second failure does not push the due pass later');
        timer.stop();
    });

    await check('an experience retry pass that skips rows (an app quest, a person Network no longer knows) keeps the base wait', async () => {
        // 60 owed rows Network is never asked about: one pass takes 50 out of pending, the next pass the other 10.
        const pending = new Map();
        for (let i = 0; i < 60; i++) pending.set(`qcp_app${i}`, { id: `qcp_app${i}`, subject: 'usr_01JAB2C3D4E5F6G7H8J9K0MNP1', quest_id: 'app-custom' });
        const db = {
            exec: async (_sql, [id]) => { pending.delete(id); },
            many: async () => [...pending.values()].slice(0, 50),
        };
        const levels = require('../server/quests/levels').createLevels({ config: { networkInternalUrl: 'https://network.example', oauth: { clientId: 'quest', clientSecret: 'test-only' } }, s: { db }, fetchImpl: async () => { throw new Error('no request expected'); } });
        const armed = [];
        const realSetTimeout = globalThis.setTimeout;
        globalThis.setTimeout = (fn, ms) => { const h = { fn, ms, live: true, unref() {} }; armed.push(h); return h; };
        try { levels.start(); } finally { globalThis.setTimeout = realSetTimeout; }
        const fire = async () => { const h = armed[armed.length - 1]; h.live = false; await h.fn(); return armed[armed.length - 1].ms; };
        assert.strictEqual(armed[0].ms, 30_000);
        assert.strictEqual(await fire(), 30_000, '50 rows skipped: the 10 behind them come at the base wait');
        assert.strictEqual(pending.size, 10);
        assert.strictEqual(await fire(), 30_000, '10 more skipped');
        assert.strictEqual(pending.size, 0);
        assert.strictEqual(await fire(), 60_000, 'nothing owed: now it waits longer');
        levels.stop();
    });

    // The service on a temp database, as production runs it: Events and a client secret set, so the outbox relay runs.
    const awarded = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
        if (String(url).endsWith('/internal/levels/award')) {
            awarded.push(JSON.parse(init.body).idempotency_key);
            return new Response(JSON.stringify({ level: 1 }), { status: 201, headers: { 'content-type': 'application/json' } });
        }
        return realFetch(url, init);
    };
    const relayWaits = [];
    const realTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...a) => { if (/openvibe-sdk\/src\/outbox\.js/.test(new Error().stack.split('\n').slice(2, 5).join('\n'))) relayWaits.push(ms); return realTimeout(fn, ms, ...a); };
    const t = await boot({ env: { QUEST_EVENTS_SECRET: SECRET, QUEST_EVENTS_URL: 'http://127.0.0.1:9' } });
    try {
        await check('the outbox relay looks for unsent rows once a minute, not every second', async () => {
            t.ctx.searchIndex.start();
            await new Promise((r) => realTimeout(r, 300));
            t.ctx.searchIndex.stop();
            assert.ok(relayWaits.includes(60_000), `relay waits: ${relayWaits.join(', ')}`);
            assert.ok(!relayWaits.some((ms) => ms > 0 && ms < 60_000), `no shorter poll: ${relayWaits.join(', ')}`);
        });

        const deliver = (event) => {
            const raw = JSON.stringify({ event, seq: 1 });
            return t.get('/internal/events', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...signDeliveryHeaders(raw, SECRET) } });
        };
        const envelope = (eventType, payload, actor) => ({ event_id: ids.newId('event'), event_type: eventType, version: 1, source: 'network', actor, timestamp: new Date().toISOString(), subject: { type: 'thing', id: '1' }, payload });

        await check('a completed quest gets its experience in the same delivery, with no timer', async () => {
            const u = t.network.addUser('ada');
            const r = await deliver(envelope('network.follow.created', { follower: u.subject, target_type: 'channel', target_id: 'usr_' + '0'.repeat(26), revision: 1 }, { type: 'user', id: u.subject }));
            assert.strictEqual(r.status, 200);
            assert.strictEqual(r.json().outcome, 'completed');
            let row;
            for (let i = 0; i < 40; i++) {
                row = await t.ctx.s.db.maybe('SELECT id, experience_state FROM quest_completions WHERE subject = $1', [u.subject]);
                if (row.experience_state === 'awarded') break;
                await new Promise((r) => realTimeout(r, 25));
            }
            assert.strictEqual(row.experience_state, 'awarded', 'within a second, though the retry timer was never started');
            assert.deepStrictEqual(awarded, [row.id]);
        });

        await check('an event that names nobody costs no transaction and leaves no receipt', async () => {
            const before = Number(await t.ctx.s.db.value('SELECT count(*) FROM quest_event_inbox'));
            const stats = t.ctx.s.db.stats().queries;
            const r = await deliver(envelope('chat.room.message.created', { message_id: 1, room: { id: 'r', slug: 'r', name: 'R' }, text: 'hi', created_at: new Date().toISOString(), user_subject: null }, { type: 'service', id: 'chat' }));
            assert.strictEqual(r.status, 200);
            assert.strictEqual(r.json().outcome, 'ignored:subject');
            assert.strictEqual(t.ctx.s.db.stats().queries - stats, 0, 'no statement for it');
            assert.strictEqual(Number(await t.ctx.s.db.value('SELECT count(*) FROM quest_event_inbox')), before);
        });
    } finally {
        globalThis.fetch = realFetch;
        globalThis.setTimeout = realTimeout;
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
