'use strict';
/**
 * Task 25: the "Real viewers" quest line — steps at 10, 100, 1,000 and 10,000 real people, counted from Media's
 * views.milestone events. The person is payload.ref.creator (the item's creator), never the service actor; a replay
 * of an event changes nothing, and another person's milestone moves only their own quest log.
 */
const assert = require('assert');
const { ids } = require('openvibe-contracts');
const { signDeliveryHeaders } = require('openvibe-sdk/events');
const { boot, check, done } = require('./helpers/boot');
const catalog = require('../server/quests/catalog');
const { TOPICS } = require('../server/events-consumer');

const SECRET = 'quest-events-secret-0123456789abcdef';

function milestoneEvent(creator, milestone, item = '7') {
    return {
        event_id: ids.newId('event'), event_type: 'views.milestone', version: 1, source: 'media',
        actor: { type: 'service', id: 'media' }, timestamp: new Date().toISOString(),
        subject: { type: 'clip', id: item },
        payload: {
            ref: { service: 'media', kind: 'clip', id: item, site: 'media', creator },
            people: milestone, milestone, occurred_at: new Date().toISOString(),
        },
    };
}
function deliver(t, event) {
    const raw = JSON.stringify({ event, seq: 1 });
    return t.get('/internal/events', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...signDeliveryHeaders(raw, SECRET) } });
}
const progressOf = async (t, subject) => (await t.ctx.s.db.many(
    'SELECT step, count FROM quest_progress WHERE subject = $1 AND quest_id = $2 ORDER BY step',
    [subject, 'real-viewers'])).map((r) => [Number(r.step), Number(r.count)]);
const completions = async (t, subject) => t.ctx.s.db.many('SELECT * FROM quest_completions WHERE subject = $1 AND quest_id = $2', [subject, 'real-viewers']);
const badges = async (t, subject) => t.ctx.s.db.many('SELECT * FROM quest_badges WHERE subject = $1', [subject]);

(async () => {
    await check('the catalog has Real viewers with the four plain steps and subscribes to views.milestone', async () => {
        const q = catalog.byId('real-viewers');
        assert.ok(q, 'real-viewers is in the catalog');
        assert.strictEqual(q.title, 'Real viewers');
        assert.deepStrictEqual(q.steps.map((s) => s.match.milestone), [10, 100, 1000, 10000]);
        assert.ok(q.steps.every((s) => s.event_type === 'views.milestone' && s.count === 1));
        assert.deepStrictEqual(q.steps.map((s) => s.label), [
            '10 people watched something you made',
            '100 people watched something you made',
            '1,000 people watched something you made',
            '10,000 people watched something you made',
        ]);
        assert.ok(catalog.EVENT_TYPES.includes('views.milestone'), 'catalog EVENT_TYPES counts views.milestone');
        assert.ok(TOPICS.includes('views.milestone'), 'Quest subscribes to views.milestone');
    });

    const t = await boot({ env: { QUEST_EVENTS_SECRET: SECRET } });
    const liv = t.network.addUser('liv');
    const sam = t.network.addUser('sam');
    try {
        await check('a stranger\'s milestone moves only their own log, never yours', async () => {
            const event = milestoneEvent(sam.subject, 10);
            const r = await deliver(t, event);
            assert.strictEqual(r.status, 200);
            assert.strictEqual(r.json().outcome, 'progress');
            assert.deepStrictEqual(await progressOf(t, sam.subject), [[0, 1]]);
            assert.deepStrictEqual(await progressOf(t, liv.subject), [], 'liv has nothing from sam\'s event');
            assert.strictEqual((await completions(t, liv.subject)).length, 0);
        });

        await check('each milestone completes its step once; a replay does nothing', async () => {
            const first = milestoneEvent(liv.subject, 10);
            const r1 = await deliver(t, first);
            assert.strictEqual(r1.status, 200);
            assert.strictEqual(r1.json().outcome, 'progress');
            assert.deepStrictEqual(await progressOf(t, liv.subject), [[0, 1]]);
            const replay = await deliver(t, first);
            assert.strictEqual(replay.status, 200);
            assert.strictEqual(replay.json().duplicate, true);
            assert.strictEqual(replay.json().outcome, null);
            assert.deepStrictEqual(await progressOf(t, liv.subject), [[0, 1]], 'the step stays complete once');

            // A different event for the same milestone is capped at the step target too.
            const again = await deliver(t, milestoneEvent(liv.subject, 10, '8'));
            assert.strictEqual(again.status, 200);
            assert.deepStrictEqual(await progressOf(t, liv.subject), [[0, 1]]);

            for (const milestone of [100, 1000]) {
                const r = await deliver(t, milestoneEvent(liv.subject, milestone));
                assert.strictEqual(r.json().outcome, 'progress');
            }
            assert.deepStrictEqual(await progressOf(t, liv.subject), [[0, 1], [1, 1], [2, 1]]);
            const last = milestoneEvent(liv.subject, 10000);
            const doneEvent = await deliver(t, last);
            assert.strictEqual(doneEvent.status, 200);
            assert.strictEqual(doneEvent.json().outcome, 'completed');
            assert.strictEqual(doneEvent.json().completed.length, 1);
            assert.deepStrictEqual(await progressOf(t, liv.subject), [[0, 1], [1, 1], [2, 1], [3, 1]]);
            assert.strictEqual((await completions(t, liv.subject)).length, 1);
            assert.strictEqual((await badges(t, liv.subject)).length, 1);
            assert.strictEqual((await badges(t, liv.subject))[0].badge_id, 'real-viewers');

            const lastReplay = await deliver(t, last);
            assert.strictEqual(lastReplay.json().duplicate, true);
            assert.strictEqual((await completions(t, liv.subject)).length, 1, 'replaying the last milestone pays once');
            assert.strictEqual((await badges(t, liv.subject)).length, 1);
        });

        await check('a milestone event with no creator subject is ignored', async () => {
            const e = milestoneEvent(liv.subject, 100);
            e.payload.ref.creator = 'svc:media';
            const r = await deliver(t, e);
            assert.strictEqual(r.status, 200);
            assert.strictEqual(r.json().outcome, 'ignored:subject');
        });
    } finally { await t.close(); }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
