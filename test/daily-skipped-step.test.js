'use strict';
/**
 * A cached daily quest whose step can no longer be counted (12-23, plan 205): today's quest is made once a day and kept.
 * When a step's event stops reaching Quest after that (QUEST_MEME_EVENTS_ENABLED turned off and the service restarted),
 * the step used to stay "to do" all day on the Home card, the catalog and /me/daily, and nobody could finish the day.
 * Now that step is marked skipped and said so, a step already done stays done, the day completes on the steps that can
 * still be done, and the reward is paid once.
 */
const assert = require('assert');
const { ids } = require('openvibe-contracts');
const { signDeliveryHeaders } = require('openvibe-sdk/events');
const { boot, check, done } = require('./helpers/boot');

const SECRET = 'quest-events-secret-0123456789abcdef';

const card = (text) => (text.match(/<section class="q-daily"[\s\S]*?<\/section>/) || [''])[0];
const row = (text, sentence) => (card(text).match(new RegExp(`<li[^>]*><a [^>]*>(?:(?!</li>)[\\s\\S])*?<b>${sentence}</b>[\\s\\S]*?</li>`)) || [''])[0];

(async () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    const t = await boot({ now: () => now, env: { QUEST_MEME_EVENTS_ENABLED: 'on', QUEST_EVENTS_SECRET: SECRET }, aiGenerate: async () => ({
        steps: ['meme', 'chat', 'go-live'], title: 'Laugh, talk, go live', story: 'Three places today.',
    }) });
    const sam = t.network.addUser('skip-sam');
    const ada = t.network.addUser('skip-ada');
    const record = (id, event_type, payload, at = '2026-12-23T10:00:00Z') => t.ctx.daily.recordEvent(t.ctx.s.db,
        { event_id: id, event_type, payload, timestamp: at });
    // A Meme caption as OpenVibe.Events delivers it, signed at this test's clock.
    const caption = (subject) => {
        const id = ids.newId('event');
        const raw = JSON.stringify({ seq: 1, event: { event_id: id, event_type: 'meme.caption.created', version: 1, source: 'meme',
            actor: { type: 'user', id: subject }, timestamp: new Date(now).toISOString(), subject: { type: 'caption', id },
            payload: { caption_id: id, owner: { type: 'user', id: subject }, created_at: new Date(now).toISOString() } } });
        return t.get('/internal/events', { method: 'POST', body: raw,
            headers: { 'content-type': 'application/json', ...signDeliveryHeaders(raw, SECRET, { now }) } });
    };
    try {
        await check('a step still offered while its event arrives is a normal step', async () => {
            const quest = await t.ctx.daily.ensure();
            assert.deepStrictEqual(quest.steps.map((x) => x.id), ['meme', 'chat', 'go-live']);
            assert.ok((await t.get('/api/v1/daily')).json().steps.every((x) => x.available !== false));
        });
        await t.ctx.daily.setZone(sam.subject, 'UTC');
        await t.ctx.daily.setZone(ada.subject, 'UTC');
        await record('evt_skip_chat', 'chat.room.message.created', { user_subject: sam.subject });
        // Ada captioned a meme while Meme events still reached Quest: that step is done and must stay done.
        await record('evt_skip_meme', 'meme.caption.created', { owner: { type: 'user', id: ada.subject } });
        // The switch is turned off after the day's quest was made (a restart reads the new config; the row is cached).
        t.config.events.memeEnabled = false;

        await check('the step Quest can no longer count is skipped, and a done step stays done', async () => {
            const mine = (await t.get('/api/v1/me/daily', { as: sam })).json();
            const meme = mine.steps.find((x) => x.id === 'meme');
            assert.strictEqual(meme.available, false);
            assert.strictEqual(meme.done, false);
            assert.strictEqual(mine.steps.find((x) => x.id === 'chat').done, true);
            assert.ok(mine.steps.filter((x) => x.id !== 'meme').every((x) => x.available !== false));
            assert.deepStrictEqual([mine.progress, mine.needed, mine.skipped, mine.completed], [1, 2, 1, false]);
            const adas = (await t.get('/api/v1/me/daily', { as: ada })).json();
            const adaMeme = adas.steps.find((x) => x.id === 'meme');
            assert.deepStrictEqual([adaMeme.done, adaMeme.available], [true, undefined], 'done before the switch: still done, not skipped');
            assert.deepStrictEqual([adas.progress, adas.needed, adas.skipped], [1, 3, 0]);
            assert.strictEqual((await t.get('/api/v1/daily')).json().steps.find((x) => x.id === 'meme').available, false, 'guests see it too');
        });

        await check('the Home card says so in words, for a guest and for a signed-in person', async () => {
            const home = await t.get('/', { as: sam });
            assert.strictEqual(home.status, 200);
            const meme = row(home.text, 'Caption a meme');
            assert.match(meme, /^<li class="is-skipped">/);
            assert.match(meme, /<small>Skipped: not counted today · openvibe\.meme<\/small>/);
            assert.match(meme, /data-glyph="skip"/);
            assert.match(row(home.text, 'Send a public chat message'), /^<li class="is-done">/);
            assert.match(card(home.text), /<b>1 of 2 done<\/b> today · 1 skipped/);
            assert.match(card(home.text), /aria-valuemax="2" aria-valuenow="1" style="--n:2">(<i[^>]*><\/i>){2}<\/span>/);
            const guest = await t.get('/');
            assert.match(row(guest.text, 'Caption a meme'), /Skipped: not counted today/);
            const log = await t.get('/me', { as: sam });
            assert.match(log.text, /<strong>1<small>\/2<\/small><\/strong><span>today's quest<\/span>/);
        });

        await check('a Meme event still delivered after the switch is off is not counted for the day: the words stay true', async () => {
            // Turning the switch off does not remove the subscription Events already has, so captions keep arriving.
            const r = await caption(sam.subject);
            assert.strictEqual(r.status, 200, r.text);
            const meme = (await t.get('/api/v1/me/daily', { as: sam })).json().steps.find((x) => x.id === 'meme');
            assert.deepStrictEqual([meme.done, meme.available], [false, false], 'shown as not counted today, and not counted');
            assert.strictEqual(Number(await t.ctx.s.db.value("SELECT count(*) FROM daily_events WHERE subject=$1 AND event_type='meme.caption.created'", [sam.subject])), 0);
            assert.match(row((await t.get('/', { as: sam })).text, 'Caption a meme'), /^<li class="is-skipped">/);
        });

        await check('the day completes on the steps left, and pays once even when asked twice at once', async () => {
            await record('evt_skip_live', 'live.stream.started', { channel: { subject: { type: 'user', id: sam.subject } } });
            const [a, b] = await Promise.all([t.get('/api/v1/me/daily', { as: sam }), t.get('/api/v1/me/daily', { as: sam })]);
            for (const r of [a, b]) assert.deepStrictEqual([r.json().completed, r.json().progress, r.json().needed], [true, 2, 2]);
            const again = (await t.get('/api/v1/me/daily', { as: sam })).json();
            assert.strictEqual(again.completed, true);
            // The catalog's own Caption a meme quest still counts the delivery above; the daily completion is the one row.
            const rows = await t.ctx.s.db.many("SELECT quest_id FROM quest_completions WHERE subject=$1 AND quest_id LIKE 'daily-%'", [sam.subject]);
            assert.deepStrictEqual(rows.map((x) => x.quest_id), ['daily-2026-12-23']);
            assert.strictEqual(Number(await t.ctx.s.db.value('SELECT count(*) FROM daily_completions WHERE subject=$1', [sam.subject])), 1);
            assert.match(card((await t.get('/', { as: sam })).text), /<b>All 2 done<\/b> · come back tomorrow · 1 skipped/);
        });

        await check('a completed day stays done everywhere when the switch is turned on again later that day', async () => {
            t.config.events.memeEnabled = true;
            try {
                const mine = (await t.get('/api/v1/me/daily', { as: sam })).json();
                assert.deepStrictEqual([mine.completed, mine.progress, mine.needed, mine.skipped], [true, 2, 2, 1]);
                assert.strictEqual(mine.steps.find((x) => x.id === 'meme').available, false);
                assert.match(card((await t.get('/', { as: sam })).text), /<b>All 2 done<\/b> · come back tomorrow · 1 skipped/);
                assert.match((await t.get('/me', { as: sam })).text, /--progress:3"><strong>2<small>\/2<\/small><\/strong>/);
                // Done now that it counts again: shown done, and still one completion.
                assert.strictEqual((await caption(sam.subject)).status, 200);
                const after = (await t.get('/api/v1/me/daily', { as: sam })).json();
                assert.deepStrictEqual([after.completed, after.progress, after.needed, after.skipped], [true, 3, 3, 0]);
                assert.strictEqual(Number(await t.ctx.s.db.value('SELECT count(*) FROM daily_completions WHERE subject=$1', [sam.subject])), 1);
            } finally {
                t.config.events.memeEnabled = false;
            }
        });

        await check('skipped steps alone never complete a day', async () => {
            const lone = t.network.addUser('skip-lone');
            await t.ctx.daily.setZone(lone.subject, 'UTC');
            const quest = { date: '2026-12-23', title: 'Only memes', story: '', source: 'rotation',
                steps: [{ id: 'meme', event_type: 'meme.caption.created', site: 'openvibe.meme', sentence: 'Caption a meme', href: 'https://openvibe.meme/make', count: 1 }] };
            const p = await t.ctx.daily.progress(lone.subject, '2026-12-23', quest);
            assert.deepStrictEqual([p.needed, p.skipped, p.completed], [0, 1, false]);
            assert.strictEqual(Number(await t.ctx.s.db.value('SELECT count(*) FROM daily_completions WHERE subject=$1', [lone.subject])), 0);
        });
    } finally {
        await t.close();
    }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
