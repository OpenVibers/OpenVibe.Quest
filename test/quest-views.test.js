'use strict';
/**
 * Views on every public quest (the owner, 12-25: "add the views feature to everything else"), through openvibe-shared
 * ov-views and Media's one view store, never a counter of Quest's own:
 *
 *   - every card of a public quest, series or live app quest (the home's rails, /quests, a series' page) carries
 *     data-ov-view="quest:badge:<badge id>" (a series: quest:series:<id>) and, in its meta line, the count place;
 *   - every such page says it was opened (data-ov-view-open on <main>) with the same ref as its cards, and has the
 *     count place for its own item;
 *   - a retired or sandbox app quest, a private page (/me) and a 404 carry neither;
 *   - the empty place adds nothing to the line before the number is known.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { boot, check, done } = require('./helpers/boot');
const catalog = require('../server/quests/catalog');

const APP = 'app.p01jq8z6k6m0v8y2q3r4s5t6v7w';
const at = '2026-12-20T10:00:00.000Z';

(async () => {
    const t = await boot();
    const sam = t.network.addUser('sam');
    const addApp = (slug, { env = 'production', status = 'active' } = {}) => t.ctx.s.db.query(
        `INSERT INTO app_quests (id, project_id, project_key, app, env, slug, title, why, steps, badge_name, url, status, created_at, updated_at)
         VALUES ($1,'prj_01JQ8Z6K6M0V8Y2Q3R4S5T6V7W','p01jq8z6k6m0v8y2q3r4s5t6v7w','app:app_01JQ8Z6K6M0V8Y2Q3R4S5T6V7W',$2,$3,$4,'Find gems.',$5,'Gem Badge',null,$6,$7,$7)`,
        [`${APP}.${slug}`, env, slug, `Quest ${slug}`, JSON.stringify([{ event_type: `${APP}.gem.found`, count: 1, label: 'Find a gem' }]), status, at]);
    await addApp('live-one');
    await addApp('retired-one', { status: 'retired' });
    await addApp('sandbox-one', { env: 'sandbox' });

    // Where a card points → the one ref that item has everywhere.
    const refOfHref = (href) => {
        let m = /^\/quests\/([^/?#]+)$/.exec(href);
        if (m) return `quest:badge:${catalog.byId(m[1]).reward.badge.id}`;
        m = /^\/series\/([^/?#]+)$/.exec(href);
        if (m) return `quest:series:${m[1]}`;
        m = /^\/apps\/quests\/([^/?#]+)$/.exec(href);
        if (m) return `quest:badge:${decodeURIComponent(m[1])}`;
        return null;
    };
    const kitCards = (text) => (text.match(/<article\b[^>]*class="ovk-card[\s\S]*?<\/article>/g) || [])
        .map((c) => ({ c, href: (/class="ovk-card-link" href="([^"]+)"/.exec(c) || [])[1] }))
        .filter((x) => refOfHref(x.href || ''));
    // A list card runs from its <li class="quest"> to the next one or the end of its section (it holds lists of its own).
    const listCards = (text) => text.split(/(?=<li class="quest[ "])/).slice(1)
        .map((c) => c.split('</section>')[0])
        .map((c) => ({ c, href: (/class="quest-title" href="([^"]+)"/.exec(c) || [])[1] }));
    const mainOpen = (text) => {
        const tag = (/<main id="main"[^>]*>/.exec(text) || [''])[0];
        return (/ data-ov-view-open="([^"]*)"/.exec(tag) || [])[1] || null;
    };

    try {
        await check('the home: every quest, series and app quest card carries its ref, and its meta line the count place', async () => {
            const home = (await t.get('/')).text;
            const cards = kitCards(home);
            assert.ok(cards.length >= 12, `cards on the home: ${cards.length}`);
            assert.ok(cards.some((x) => x.href === `/apps/quests/${APP}.live-one`), 'the live app quest is on the home');
            for (const { c, href } of cards) {
                assert.ok(c.startsWith(`<article data-ov-view="${refOfHref(href)}" class="ovk-card`), `${href}: ${c.slice(0, 120)}`);
                assert.match(c, /<p class="ovk-card-meta">(?:<span>[^<]*<\/span>)*<span class="q-views" data-ov-view-count><\/span><\/p>/, `${href}: the count place ends the meta line`);
            }
            assert.ok(!home.includes('retired-one') && !home.includes('sandbox-one'), 'a retired or sandbox app quest is not listed');
            assert.strictEqual(mainOpen(home), null, 'the home is not one item');
        });

        await check('/quests and a series: every list card carries its ref and the count place in its title line', async () => {
            const index = (await t.get('/quests')).text;
            const series = Object.keys(catalog.SERIES)[0];
            const seriesPage = (await t.get(`/series/${series}`)).text;
            const folded = catalog.grouped({ fold: true }).reduce((n, g) => n + g.quests.length + (g.series || []).length, 0) + 1;
            for (const [where, text, min] of [['/quests', index, folded], [`/series/${series}`, seriesPage, catalog.seriesById(series).quests.length]]) {
                const cards = listCards(text);
                assert.ok(cards.length >= min, `${where}: ${cards.length} cards`);
                for (const { c, href } of cards) {
                    const ref = refOfHref(href);
                    assert.ok(ref, `${where}: a card to ${href}`);
                    assert.ok(c.includes(` data-ov-view="${ref}"`), `${where} ${href}: the ref`);
                    assert.match(c, /<a class="quest-title" href="[^"]+">[^<]*<\/a>(?: <span class="q-site-chip">[\s\S]*?<\/span>)?(?: <span class="quest-state[^"]*">[^<]*<\/span>)?<span class="q-views" data-ov-view-count><\/span>/, `${where} ${href}: the count place in the title line`);
                }
            }
            assert.ok(listCards(index).some((x) => x.href === `/apps/quests/${APP}.live-one`), 'the live app quest is in the index');
        });

        await check('every public quest, series and live app quest page is opened with the same ref its cards carry', async () => {
            const pages = [
                ...catalog.all().map((q) => [`/quests/${q.id}`, `quest:badge:${q.reward.badge.id}`]),
                ...Object.keys(catalog.SERIES).map((id) => [`/series/${id}`, `quest:series:${id}`]),
                [`/apps/quests/${APP}.live-one`, `quest:badge:${APP}.live-one`],
            ];
            for (const [href, ref] of pages) {
                const r = await t.get(href);
                assert.strictEqual(r.status, 200, href);
                assert.strictEqual(mainOpen(r.text), ref, `${href}: data-ov-view-open on <main>`);
                assert.ok(r.text.includes(`<span class="q-views" data-ov-view-count="${ref}"></span>`), `${href}: the count place`);
                assert.strictEqual(refOfHref(href), ref, `${href}: one ref everywhere`);
            }
        });

        await check('a retired or sandbox app quest, a private page and a 404 carry neither the ref nor the count', async () => {
            const retired = await t.get(`/apps/quests/${APP}.retired-one`);
            assert.strictEqual(retired.status, 200, 'a retired quest keeps its page');
            const sandbox = await t.get(`/apps/quests/${APP}.sandbox-one`);
            assert.strictEqual(sandbox.status, 404);
            const me = await t.get('/me', { as: sam });
            assert.strictEqual(me.status, 200);
            const missing = await t.get('/quests/no-such-quest');
            for (const [name, r] of [['retired', retired], ['sandbox', sandbox], ['/me', me], ['404', missing]]) {
                assert.strictEqual(mainOpen(r.text), null, `${name}: not opened`);
                assert.ok(!/data-ov-view(?:-count)?[=\s>]/.test(r.text), `${name}: no ref and no count place`);
            }
        });

        await check('the empty place is out of the line until it has a number', () => {
            const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
            assert.match(css, /\.q-views:empty\s*\{\s*display:\s*none;?\s*\}/);
        });
    } finally {
        await done(t);
    }
})();
