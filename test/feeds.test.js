'use strict';
/**
 * RSS and Atom feeds on OpenVibe.Quest: active production app quests and the public quest catalog, through
 * openvibe-shared/seo.feedXml. Sandbox and retired app quests stay out; feeds carry cache headers,
 * ETag/304 revalidation, head links on home and /quests, and a Feeds line in llms.txt.
 */
const assert = require('assert');
const { boot, check, done } = require('./helpers/boot');

(async () => {
    const t = await boot();
    try {
        const db = t.ctx.s.db;
        const add = async (id, env, status, title, updated, slug) => {
            await db.query(
                `INSERT INTO app_quests (id, project_id, project_key, app, env, slug, title, why, steps, badge_name, url, status, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $13)`,
                [id, `prj_${slug}_proj`, `p${slug}`, `app:app_${slug}`, env, slug, title, `Why ${title}`,
                    JSON.stringify([{ event_type: `app.p${slug}.x`, count: 1, label: 'Do it' }]), `${title} Badge`, null, status, updated],
            );
        };
        await add('app.pprod1.gems', 'production', 'active', 'Gem Collector', '2026-12-17T10:00:00.000Z', 'prod1');
        await add('app.pprod2.older', 'production', 'active', 'Older App Quest', '2026-12-16T10:00:00.000Z', 'prod2');
        await add('app.psand.box', 'sandbox', 'active', 'Sandbox Secret', '2026-12-17T11:00:00.000Z', 'sand');
        await add('app.pret.old', 'production', 'retired', 'Retired Quest', '2026-12-17T12:00:00.000Z', 'ret');

        await check('RSS and Atom feeds list only public active quests with validators, head links and llms line', async () => {
            const rss = await t.get('/feed.xml');
            assert.strictEqual(rss.status, 200, rss.text);
            assert.match(rss.headers.get('content-type'), /^application\/rss\+xml/);
            assert.strictEqual(rss.headers.get('cache-control'), 'public, max-age=300');
            assert.ok(rss.headers.get('etag'), 'RSS has an ETag');
            assert.match(rss.text, /<rss version="2\.0"/);
            assert.ok(rss.text.includes('<title>Gem Collector</title>'));
            assert.ok(rss.text.includes('<link>https://openvibe.quest/apps/quests/app.pprod1.gems</link>'));
            assert.ok(rss.text.includes('<guid isPermaLink="false">urn:openvibe.quest:app.pprod1.gems</guid>'));
            assert.ok(rss.text.includes('Why Gem Collector'));
            assert.ok(rss.text.indexOf('Gem Collector') < rss.text.indexOf('Older App Quest'), 'newest first');
            assert.ok(rss.text.includes('<title>Real viewers</title>') && rss.text.includes('https://openvibe.quest/quests/real-viewers'), 'catalog quests included');
            assert.ok(!rss.text.includes('Sandbox Secret') && !rss.text.includes('Retired Quest'), 'sandbox and retired quests stay out');

            const atom = await t.get('/feed.atom');
            assert.strictEqual(atom.status, 200, atom.text);
            assert.match(atom.headers.get('content-type'), /^application\/atom\+xml/);
            assert.strictEqual(atom.headers.get('cache-control'), 'public, max-age=300');
            assert.ok(atom.headers.get('etag'), 'Atom has an ETag');
            assert.match(atom.text, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/);
            assert.match(atom.text, /<title>Gem Collector<\/title><link href="https:\/\/openvibe\.quest\/apps\/quests\/app\.pprod1\.gems"\/>/);
            assert.ok(!atom.text.includes('Sandbox Secret') && !atom.text.includes('Retired Quest'));
            const cached = await t.get('/feed.atom', { headers: { 'if-none-match': atom.headers.get('etag') } });
            assert.strictEqual(cached.status, 304, 'If-None-Match revalidates with 304');

            for (const p of ['/', '/quests']) {
                const page = (await t.get(p)).text;
                assert.ok(page.includes('<link rel="alternate" type="application/rss+xml" title="OpenVibe.Quest: new public quests" href="/feed.xml">'), `${p}: RSS head link`);
                assert.ok(page.includes('<link rel="alternate" type="application/atom+xml" title="OpenVibe.Quest: new public quests" href="/feed.atom">'), `${p}: Atom head link`);
            }
            const llms = (await t.get('/llms.txt')).text;
            assert.ok(llms.includes('- [Feeds](https://openvibe.quest/feed.xml): RSS and Atom (https://openvibe.quest/feed.atom) for new public quests'), llms);
        });
    } finally { await t.close(); }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
