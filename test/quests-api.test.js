'use strict';
/**
 * /api/v1/quests, /api/v1/quests/:id, /api/v1/me/quests and /api/v1/profiles/:subject/badges, plus the pages that
 * carry them:
 *
 *   - the public catalog needs no token and is grouped by site, with each reward;
 *   - /me/quests is a person's own log: it requires sign-in, shows only their rows, and nobody else's;
 *   - the public badge endpoint shows an id, a name and a date and nothing else about the person;
 *   - every page is server-rendered and complete without JavaScript;
 *   - a hostile title is escaped everywhere it is rendered.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');
const catalog = require('../server/quests/catalog');
const renderQuests = require('../server/render/quests');
const { render } = require('../server/render/html');

(async () => {
    const t = await boot();
    const kim = t.network.addUser('kim');
    const ana = t.network.addUser('ana');

    try {
        await check('GET /api/v1/quests: public, grouped by site, every quest with its reward and its steps', async () => {
            const r = await t.get('/api/v1/quests');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('cache-control') || '', /no-store/);
            const body = r.json();
            assert.strictEqual(body.quests.length, catalog.all().length);
            assert.ok(body.quests.length >= 8 && body.quests.length <= 48, `${body.quests.length} quests`);
            const setup = body.quests.filter((q) => q.series === 'live-setup');
            assert.strictEqual(setup.length, 18, 'the Live setup series: a quest per task but go-live, and the whole setup');
            assert.deepStrictEqual(body.quests.find((q) => q.id === 'live-setup-emote').steps, [{ event_type: 'live.setup.task_completed', count: 1, label: 'Upload a custom emote on OpenVibe.Live', match: { task: 'emote' } }]);
            assert.deepStrictEqual(body.sites.map((s) => s.site), catalog.SITE_ORDER, 'grouped in catalog order');
            assert.strictEqual(body.sites.reduce((n, s) => n + s.quests.length, 0), catalog.all().length, 'every quest is in exactly one group');
            const live = body.sites.find((s) => s.site === 'openvibe.live');
            assert.strictEqual(live.name, 'OpenVibe.Live');
            const goLive = body.quests.find((q) => q.id === 'go-live');
            assert.strictEqual(goLive.title, 'Go live once');
            assert.deepStrictEqual(goLive.steps, [{ event_type: 'live.stream.started', count: 1, label: 'Start a stream' }]);
            assert.deepStrictEqual(goLive.reward, { badge: { id: 'first-broadcast', name: 'First Broadcast' }, coins: 10, item: { issuer: 'service:live', alias: 'hat_basic_cap', name: 'Basic Cap', kind: 'Hat' } });
            assert.strictEqual(goLive.repeatable, false);
            assert.strictEqual(body.coins.enabled, false, 'OpenCoins are off by default');
            assert.strictEqual(body.coins.daily_cap, 50);
        });

        await check('every quest counts only events the catalog documents, and no quest pays Vibes', () => {
            for (const q of catalog.all()) {
                for (const step of q.steps) assert.ok(catalog.EVENT_TYPES.includes(step.event_type), `${q.id} counts ${step.event_type}`);
                assert.ok(Number.isInteger(q.reward.coins) && q.reward.coins >= 0, `${q.id} coins`);
                assert.ok(typeof q.reward.badge.name === 'string' && /^[A-Za-z ]+$/.test(q.reward.badge.name), `${q.id} badge label is plain text`);
                assert.strictEqual(q.repeatable, false);
                assert.ok(catalog.SITES[q.site], `${q.id} has a real site`);
            }
        });

        await check('GET /api/v1/quests/:id answers one quest, and a problem+json 404 for an unknown one', async () => {
            const ok = await t.get('/api/v1/quests/improve-a-wiki-page');
            assert.strictEqual(ok.status, 200);
            assert.strictEqual(ok.json().site, 'openvibe.wiki');
            assert.strictEqual(ok.json().url, '/quests/improve-a-wiki-page');
            const missing = await t.get('/api/v1/quests/not-a-quest');
            assert.strictEqual(missing.status, 404);
            assert.match(missing.headers.get('content-type'), /application\/problem\+json/);
            assert.strictEqual(missing.json().code, 'quest.not_found');
        });

        await check('GET /api/v1/me/quests requires sign-in and shows only the caller\'s own log', async () => {
            const anon = await t.get('/api/v1/me/quests');
            assert.strictEqual(anon.status, 401);
            assert.match(anon.headers.get('content-type'), /application\/problem\+json/);
            assert.strictEqual(anon.json().code, 'token.required');

            await t.ctx.s.db.query('INSERT INTO quest_progress (subject, quest_id, step, count, updated_at) VALUES ($1, $2, 0, 2, $3)', [kim.subject, 'stream-three-times', new Date().toISOString()]);
            await t.ctx.s.db.query('INSERT INTO quest_completions (id, subject, quest_id, completed_at, coins, coins_state) VALUES ($1, $2, $3, $4, 5, $5)', ['qcp_kim', kim.subject, 'follow-someone', new Date().toISOString(), 'skipped']);

            const mine = await t.get('/api/v1/me/quests', { as: kim });
            assert.strictEqual(mine.status, 200);
            assert.strictEqual(mine.json().subject, kim.subject);
            assert.strictEqual(mine.json().quests.length, catalog.all().length);
            const started = mine.json().quests.find((q) => q.id === 'stream-three-times');
            assert.strictEqual(started.state, 'in_progress');
            assert.deepStrictEqual(started.progress.map((p) => p.count), [2]);
            assert.strictEqual(mine.json().quests.find((q) => q.id === 'follow-someone').state, 'completed');
            assert.deepStrictEqual(mine.json().completions.map((c) => c.id), ['qcp_kim']);
            assert.strictEqual(mine.json().coins.enabled, false);

            const hers = await t.get('/api/v1/me/quests', { as: ana });
            assert.strictEqual(hers.json().subject, ana.subject);
            assert.deepStrictEqual(hers.json().completions, [], 'ana sees nothing of kim');
            assert.deepStrictEqual(hers.json().badges, []);
            assert.ok(!hers.text.includes('qcp_kim'), 'kim\'s completion id is not in ana\'s answer');
        });

        await check('GET /api/v1/profiles/:subject/badges: public, and only ids, names and dates', async () => {
            await t.ctx.s.db.query('INSERT INTO quest_badges (subject, badge_id, quest_id, awarded_at) VALUES ($1, $2, $3, $4)', [kim.subject, 'first-broadcast', 'go-live', '2026-10-01T10:00:00.000Z']);

            const anon = await t.get(`/api/v1/profiles/${kim.subject}/badges`);
            assert.strictEqual(anon.status, 200, 'no token needed');
            const body = anon.json();
            assert.strictEqual(body.subject, kim.subject);
            assert.deepStrictEqual(body.badges, [{ id: 'first-broadcast', name: 'First Broadcast', site: 'openvibe.live', icon: 'live', awarded_at: '2026-10-01T10:00:00.000Z' }]);
            // The site and the icon are the badge's (the site whose quest awards it, what it is for), not the person's.
            for (const b of body.badges) assert.deepStrictEqual(Object.keys(b).sort(), ['awarded_at', 'icon', 'id', 'name', 'site'], 'nothing else about the person');
            // Every catalog badge has a picture, and every picture is a glyph Shared can draw.
            const { NAMES } = require('openvibe-shared/glyphs');
            const catalog = require('../server/quests/catalog');
            for (const q of catalog.QUESTS) {
                const icon = catalog.BADGE_ICONS[q.reward.badge.id];
                assert.ok(icon && NAMES.includes(icon), `${q.reward.badge.id} has a glyph (${icon})`);
            }
            assert.ok(!anon.text.includes('qcp_'), 'no completion');
            assert.ok(!anon.text.includes(kim.username), 'no username');
            assert.ok(!anon.text.includes('coins'), 'no coins');

            const nobody = await t.get('/api/v1/profiles/usr_01JZZZZZZZZZZZZZZZZZZZZZZZ/badges');
            assert.strictEqual(nobody.status, 200);
            assert.deepStrictEqual(nobody.json().badges, []);
            const hostile = await t.get('/api/v1/profiles/%3Cscript%3Ealert(1)%3C%2Fscript%3E/badges');
            assert.strictEqual(hostile.status, 404);
            assert.strictEqual(hostile.json().code, 'quest.profile.not_found');
        });

        await check('every page is server-rendered, complete without JavaScript, and answers 200', async () => {
            for (const p of ['/', '/quests', '/quests?site=chat', '/how-it-works', '/quests/go-live', '/updates']) {
                const r = await t.get(p);
                assert.strictEqual(r.status, 200, p);
                assert.match(r.headers.get('content-type'), /^text\/html/, p);
                assert.ok(r.text.includes('<main id="main"'), `${p}: no main`);
                assert.ok(/<noscript>/.test(r.text), `${p}: no noscript fallback`);
            }
            const quest = await t.get('/quests/go-live');
            assert.ok(quest.text.includes('Go live once'), 'the title');
            assert.ok(quest.text.includes('live.stream.started'), 'the event it counts');
            assert.ok(quest.text.includes('First Broadcast'), 'its badge');
            assert.ok(quest.text.includes('OpenCoins rewards start soon'), 'coins are honestly off');
            const home = await t.get('/');
            // The home is a taste and a door: the quests as rails of the shared kit's cards (each with its badge's
            // picture), See all → the index, the sites as quick filters, and the parts read once as folds.
            assert.ok(home.text.includes('class="ovk-rail') && home.text.includes('class="ovk-card'), 'the quests as a rail of cards');
            // openvibe-shared 4.553.0 (#1253) wraps a rail's See all label in a <span> so its chevron stays centred.
            assert.ok(home.text.includes(`<a class="ovk-rail-more" href="/quests"><span>See all ${catalog.all().length}</span>`), 'See all opens the index');
            assert.ok(home.text.includes('src="/quests/go-live/badge.svg"'), 'a card shows the badge it pays');
            assert.ok(home.text.includes('href="/quests?site=chat"') && home.text.includes('href="/quests?site=live"'), 'the sites as quick filters');
            assert.ok(/\/shared\/kit\.css/.test(home.text) && /\/shared\/room\.css/.test(home.text) && !/\/shared\/kit-web\.js/.test(home.text), 'the kit\'s look (kit.css, room.css), no kit-web.js');
            assert.ok(!home.text.includes('class="quest-steps"'), 'no full quest cards on the home: they are the index\'s');
            for (const id of ['how-progress-works', 'rewards', 'sites-followed']) assert.ok(home.text.includes(`<details class="ovk-fold" id="${id}">`), `${id} is a fold`);
            assert.ok(home.text.includes('OpenVibe.Live') && home.text.includes('chat.room.message.created'), 'the sites Quest follows and their events, in a fold');
            // The live parts are counts, never people: kim's completion shows as a number and nothing about her.
            assert.ok(home.text.includes('Badges people earn most'), 'the most-earned badges');
            assert.ok(/<dt>quest finished<\/dt><dd>1<\/dd>/.test(home.text) && home.text.includes('class="ovk-stats"'), 'the figures under the hero, as one strip');
            assert.ok(home.text.includes('<span>1 earned</span>'), 'a card says how many hold its badge');
            assert.ok(home.text.includes('Nobody has these badges yet'), 'the quests nobody has finished');
            assert.ok(home.text.includes('"@type":"FAQPage"') && home.text.includes('Can other people see my progress?'), 'the FAQ and its JSON-LD');
            assert.ok(home.text.includes('"@type":"ItemList"'), 'the quests as an ItemList');
            assert.ok(!home.text.includes(kim.subject) && !home.text.includes(kim.username), 'nobody is named');
            // The index: every quest outside a series and each series as one card, grouped by site, one site per tab.
            const index = await t.get('/quests');
            for (const q of catalog.all().filter((x) => !x.series)) assert.ok(index.text.includes(`href="/quests/${q.id}"`), `the index lists ${q.id}`);
            assert.ok(index.text.includes('href="/series/live-setup"'), 'and the series');
            assert.ok(index.text.includes('Say hello in chat') && index.text.includes('Earned by 1 person'), 'each card with how many hold its badge');
            assert.ok(index.text.includes('aria-current="page"><span>All</span>'), 'the All tab is open');
            assert.ok(!index.text.includes(kim.subject) && !index.text.includes(kim.username), 'nobody is named on the index');
            const chat = await t.get('/quests?site=chat');
            assert.ok(chat.text.includes('Say hello in chat') && !chat.text.includes('href="/quests/go-live"'), 'a site tab shows that site\'s quests only');
            assert.ok(chat.text.includes('<link rel="canonical" href="https://openvibe.quest/quests">'), 'one canonical for every tab');
            const twin = await t.get('/quests.md');
            assert.strictEqual(twin.status, 200);
            assert.match(twin.headers.get('content-type'), /^text\/markdown/);
            assert.ok(twin.text.includes('(/quests/go-live)'), 'the index has a Markdown twin like the other public pages');
            // A badge's picture: an SVG for a quest, a series and nothing else.
            const svg = await t.get('/quests/go-live/badge.svg');
            assert.strictEqual(svg.status, 200);
            assert.match(svg.headers.get('content-type'), /^image\/svg\+xml/);
            assert.match(svg.headers.get('cache-control') || '', /^public, max-age=86400/);
            assert.ok(svg.text.startsWith('<svg') && svg.text.includes(require('openvibe-shared/glyphs').path('live')) && svg.text.includes('First Broadcast'), 'the glyph medal and the badge name');
            assert.strictEqual((await t.get('/series/live-setup/badge.svg')).status, 200);
            assert.strictEqual((await t.get('/quests/no-such-quest/badge.svg')).status, 404);
            const how = await t.get('/how-it-works');
            assert.ok(how.text.includes('never money'), 'the rules say what rewards are');
            assert.ok(how.text.includes('Vibes'), 'and that they are never Vibes');
            assert.ok(how.text.includes('QUEST_COINS') || how.text.includes('OpenCoins rewards start soon'), 'the coins state');
        });

        await check('/me without a session asks for sign-in; with one it shows the person\'s own log', async () => {
            const anon = await t.get('/me');
            assert.strictEqual(anon.status, 200);
            assert.ok(anon.text.includes('Sign in with OpenVibe'), 'a sign-in prompt');
            assert.ok(!anon.text.includes(kim.username), 'nothing about anyone');
            assert.match(anon.headers.get('cache-control') || '', /no-store|private/);

            const mine = await t.get('/me', { as: kim });
            assert.strictEqual(mine.status, 200);
            assert.ok(mine.text.includes('role="progressbar"') && mine.text.includes('aria-valuenow="2"') && mine.text.includes('aria-valuemax="3"'), 'a real progress bar with its ARIA values');
            assert.ok(mine.text.includes('2/3 streams'), 'the fraction with its unit');
            assert.ok(mine.text.includes('<span class="quest-state quest-state--active">Active</span>'), 'the started quest says Active');
            assert.ok(mine.text.includes('First Broadcast'), 'the badge');
            assert.ok(mine.text.includes('Completed'), 'the completion');
            assert.ok(mine.text.includes(`/api/v1/profiles/${kim.subject}/badges`), 'it says what is public');
            assert.ok(!mine.text.includes(ana.subject), 'nothing about anyone else');
            // Your stuff across OpenVibe (openvibe-shared profile-panel), once the pinned openvibe-shared serves it.
            const panel = require('openvibe-shared/files').isBrowserFile('profile-panel.js');
            assert.strictEqual(mine.text.includes(`data-ov-profile="${kim.username}"`), panel, panel ? 'the person\'s stuff panel, for them' : 'no panel before openvibe-shared serves it');
            assert.ok(!anon.text.includes('data-ov-profile'), 'signed out: no panel');
        });

        await check('crawl artifacts cover the quest pages and keep the private ones out', async () => {
            const sitemap = await t.get('/sitemap.xml');
            for (const q of catalog.all()) assert.ok(sitemap.text.includes(`<loc>https://openvibe.quest/quests/${q.id}</loc>`), `sitemap misses ${q.id}`);
            assert.ok(sitemap.text.includes('<loc>https://openvibe.quest/how-it-works</loc>'));
            assert.ok(sitemap.text.includes('<loc>https://openvibe.quest/quests</loc>'), 'the index the home\'s See all opens');
            const robots = await t.get('/robots.txt');
            assert.ok(robots.text.includes('Disallow: /me'), 'the private log is not crawled');
            const llms = await t.get('/llms.txt');
            assert.ok(llms.text.includes('(https://openvibe.quest/quests/go-live.md)'), 'llms.txt lists the quests at the Markdown twin');
            const full = await t.get('/llms-full.txt');
            assert.ok(full.text.includes('https://openvibe.quest/quests/go-live'), 'llms-full.txt has every quest page');
        });

        await check('a hostile title is escaped in the renderer and on the page', async () => {
            const hostile = {
                id: 'x', title: '<script>alert(1)</script>', why: '<img src=x onerror=alert(2)>',
                steps: [{ event_type: 'live.stream.started', count: 1, label: '<b>go</b>' }],
                reward: { badge: { id: 'b', name: '<i>Badge</i>' }, coins: 5 }, repeatable: false,
            };
            const cardHtml = render(renderQuests.card(hostile, { coinsEnabled: true }));
            assert.ok(!cardHtml.includes('<script>') && !cardHtml.includes('<img') && !cardHtml.includes('<b>go</b>'), 'no raw markup from data');
            assert.ok(cardHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'escaped, not stripped');
            assert.ok(cardHtml.includes('&lt;i&gt;Badge&lt;/i&gt;'), 'the badge label is escaped too');
            const kitHtml = renderQuests.kitCard(hostile, { coinsEnabled: true, earned: 2 });
            assert.ok(!kitHtml.includes('<script>') && kitHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'the home\'s card escapes it');
            const art = renderQuests.badgeSvg(hostile);
            assert.ok(!art.includes('<i>') && art.includes('&lt;i&gt;Badge&lt;/i&gt;'), 'so does the badge\'s picture');

            const page = await t.get('/quests/%3Cscript%3Ealert(1)%3C%2Fscript%3E');
            assert.strictEqual(page.status, 404);
            assert.ok(!page.text.includes('<script>alert(1)'), 'the requested path is never echoed as markup');
        });
    } finally { await t.close(); }

    // The home's OpenCoins wording follows QUEST_COINS: "once they are switched on" only while they are off.
    const on = await boot({ env: { QUEST_COINS: 'on' } });
    try {
        await check('with QUEST_COINS=on the home says quests pay OpenCoins, not that they will', async () => {
            const home = await on.get('/');
            assert.strictEqual(home.status, 200);
            assert.ok(!home.text.includes('once they are switched on'), 'no promise of something already on');
            assert.ok(home.text.includes('earns a badge and OpenCoins'));
            assert.ok(home.text.includes('OpenCoins into your OpenVibe.Network wallet'));
        });
    } finally { await on.close(); }
    const off = await boot();
    try {
        await check('with QUEST_COINS off the home still says they come later', async () => {
            const offHome = (await off.get('/')).text;
            assert.ok(offHome.includes('once they are switched on'));
            assert.ok(offHome.includes('to earn badges in one quest log'), 'the headline does not promise OpenCoins while they are off');
            assert.ok(!offHome.includes('badges and OpenCoins in one quest log'), 'no coin promise in the headline');
        });
    } finally { await off.close(); }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
