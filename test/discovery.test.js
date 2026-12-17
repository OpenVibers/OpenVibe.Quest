'use strict';
/**
 * The public crawl artifacts (plan T11), fetched from the booted app: /robots.txt, /sitemap.xml,
 * /llms.txt, /llms-full.txt and the home page's JSON-LD. Each is served with the right status and
 * content type, carries at least one real entry, lists public pages only, and takes lastmod from the
 * site's own data (STATUS.json) — never from the clock.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { boot, check, done } = require('./helpers/boot');

const jq = (selector, body) => JSON.parse(execFileSync('jq', ['-c', selector], { input: body, encoding: 'utf8' }).trim());

const STATUS_UPDATED = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'STATUS.json'), 'utf8')).updated;
// llms.txt names the public machine endpoints on purpose, so only sign-in and the API are private there.
const PRIVATE = ['/auth/', '/api/'];

(async () => {
    const t = await boot();
    try {
        await check('robots.txt: 200 text/plain, sign-in and the API disallowed, the public pages crawlable, sitemap named', async () => {
            const r = await t.get('/robots.txt');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type'), /^text\/plain/);
            assert.match(r.headers.get('cache-control') || '', /public, max-age=\d+/);
            for (const d of ['/auth/', '/api/']) assert.ok(r.text.includes(`Disallow: ${d}`), `missing Disallow: ${d}`);
            for (const d of ['/updates']) assert.ok(!r.text.includes(`Disallow: ${d}`), `${d} must stay crawlable`);
            assert.ok(r.text.includes('Sitemap: https://openvibe.quest/sitemap.xml'), 'sitemap not named');
            assert.ok(/^User-agent: \*$/m.test(r.text), 'no User-agent: * group');
        });

        await check('sitemap.xml: 200 application/xml, real entries, lastmod from the data', async () => {
            const r = await t.get('/sitemap.xml');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type'), /^application\/xml/);
            assert.match(r.headers.get('cache-control') || '', /public, max-age=\d+/);
            for (const p of ['/', '/updates']) assert.ok(r.text.includes(`<loc>https://openvibe.quest${p}</loc>`), `no ${p} entry`);
            for (const p of ['/auth/login', '/api/v1/ping']) assert.ok(!r.text.includes(`<loc>https://openvibe.quest${p}</loc>`), `${p} is not a public page`);
            const lastmods = [...r.text.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1]);
            assert.ok(lastmods.length > 0, 'no lastmod anywhere');
            assert.ok(lastmods.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)), `bad lastmod: ${lastmods.slice(0, 3)}`);
            assert.ok(lastmods.every((d) => d === STATUS_UPDATED), `lastmod must come from STATUS.json (${STATUS_UPDATED}), got ${[...new Set(lastmods)].join(', ')}`);
            for (const p of PRIVATE) assert.ok(!r.text.includes(`https://openvibe.quest${p}`), `private path in sitemap: ${p}`);
        });

        await check('agent descriptor and MCP card expose the network MCP server', async () => {
            const agent = await t.get('/.well-known/agent.json');
            assert.strictEqual(agent.status, 200);
            assert.match(agent.headers.get('content-type') || '', /^application\/json/);
            const card = agent.json();
            assert.strictEqual(card.id, 'quest');
            assert.strictEqual(card.mcp.url, 'https://openvibe.services/mcp');
            assert.strictEqual(card.mcp.transport, 'streamable-http');
            assert.strictEqual(card.llms, 'https://openvibe.quest/llms.txt');
            const mcp = await t.get('/.well-known/mcp.json');
            assert.strictEqual(mcp.status, 200);
            assert.match(mcp.headers.get('content-type') || '', /^application\/json/);
            assert.strictEqual(mcp.headers.get('access-control-allow-origin'), '*');
            const body = mcp.json();
            assert.strictEqual(body.site, 'openvibe.quest');
            assert.ok(body.servers.some((s) => s.url === 'https://openvibe.services/mcp' && s.transport === 'streamable-http'), 'network MCP server listed');
            assert.strictEqual(body.agentCard, 'https://openvibe.quest/.well-known/agent.json');
            const head = await t.get('/.well-known/mcp.json', { method: 'HEAD' });
            assert.strictEqual(head.status, 200);
        });

        await check('llms.txt: 200 text/plain, real links, command line and agent links, nothing private', async () => {
            const r = await t.get('/llms.txt');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type'), /^text\/plain/);
            assert.match(r.headers.get('cache-control') || '', /public, max-age=\d+/);
            assert.ok(r.text.startsWith('# OpenVibe.Quest'), 'no title');
            assert.ok(r.text.includes('(https://openvibe.quest/index.md)'), 'home link points at its Markdown twin');
            assert.ok(r.text.includes('(https://openvibe.quest/updates.md)'), 'no updates link');
            assert.ok(r.text.includes('(https://openvibe.services)'), 'no pointer to the developer platform');
            assert.ok(r.text.includes('https://openvibe.quest/sitemap.xml'), 'sitemap not listed');
            assert.ok(r.text.includes('(https://openvibe.quest/llms-full.txt)'), 'llms-full.txt not listed');
            assert.ok(r.text.includes('\n## Optional\n'), 'llms.txt has an Optional section');
            assert.strictEqual((r.text.match(/## Command line/g) || []).length, 1, 'one Command line section');
            assert.ok(r.text.includes('curl -fsS "https://openvibe.quest/api/v1/quests" | jq \'.quests | length\''), 'catalog recipe');
            assert.ok(r.text.includes('curl -fsS "https://openvibe.quest/api/v1/quests/go-live" | jq'), 'quest recipe');
            assert.ok(r.text.includes('curl -fsS "https://openvibe.quest/api/v1/daily" | jq'), 'daily recipe');
            assert.ok(r.text.includes('-H "Accept: text/markdown" "https://openvibe.quest/how-it-works"'), 'markdown recipe');
            assert.ok(r.text.includes('https://openvibe.quest/.well-known/agent.json'), 'agent descriptor linked');
            assert.ok(r.text.includes('https://openvibe.quest/.well-known/mcp.json'), 'MCP card linked');
            assert.ok(r.text.includes('https://openvibe.quest/openapi.json'), 'OpenAPI linked');
            assert.ok(r.text.includes('https://openvibe.network/agents'), 'network agent front door linked');
            for (const p of ['/auth/']) assert.ok(!r.text.includes(`https://openvibe.quest${p}`), `private path in llms.txt: ${p}`);
        });

        await check('documented CLI recipes run on catalog, go-live and daily fixtures and return Markdown for how-it-works', async () => {
            const catalogRes = await t.get('/api/v1/quests');
            assert.strictEqual(catalogRes.status, 200);
            const catalog = require('../server/quests/catalog');
            assert.strictEqual(jq('.quests | length', catalogRes.text), catalog.all().length, 'catalog recipe selector returns the quest count');

            const goLive = await t.get('/api/v1/quests/go-live');
            assert.strictEqual(goLive.status, 200);
            assert.deepStrictEqual(jq('{title, event: .steps[0].event_type, reward: .reward.badge.name}', goLive.text), {
                title: 'Go live once', event: 'live.stream.started', reward: 'First Broadcast',
            }, 'go-live recipe selector extracts the expected fields');

            const daily = await t.get('/api/v1/daily');
            assert.strictEqual(daily.status, 200);
            const pickedDay = jq('{date, title}', daily.text);
            assert.match(pickedDay.date, /^\d{4}-\d{2}-\d{2}$/);
            assert.ok(typeof pickedDay.title === 'string' && pickedDay.title.length > 0, 'daily recipe selector extracts date and title');

            const md = await t.get('/how-it-works', { headers: { accept: 'text/markdown' } });
            assert.strictEqual(md.status, 200);
            assert.match(md.headers.get('content-type') || '', /^text\/markdown/);
            assert.match(md.text, /^---\ntitle: /);
            assert.ok(md.text.includes('# How quests work'), 'how-it-works returns its Markdown twin with the documented request');
        });

        await check('the home Markdown twin has no empty links and leads with the daily-task action', async () => {
            const r = await t.get('/index.md');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type') || '', /^text\/markdown/);
            assert.ok(!/\[\]\(/.test(r.text), 'no unlabeled []() links from decorative orbit art');
            assert.ok(r.text.includes('[Live](https://openvibe.live/)'), 'named site links remain');
            assert.match(r.text, /Complete daily tasks across OpenVibe to earn badges in one quest log\./);
        });

        await check('llms-full.txt: 200 text/plain, the site title, and every page the sitemap lists', async () => {
            const r = await t.get('/llms-full.txt');
            assert.strictEqual(r.status, 200);
            assert.match(r.headers.get('content-type'), /^text\/plain/);
            assert.match(r.headers.get('cache-control') || '', /public, max-age=\d+/);
            assert.ok(r.text.startsWith('# OpenVibe.Quest'), 'no title');
            const sitemap = await t.get('/sitemap.xml');
            const locs = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
            assert.ok(locs.length >= 2, `sitemap too small: ${locs.length}`);
            for (const loc of locs) assert.ok(r.text.includes(loc), `llms-full.txt is missing ${loc}`);
            assert.ok(r.text.includes('URL: https://openvibe.quest/updates\n'), 'no /updates entry');
            assert.ok(r.text.includes('Command line') && r.text.includes('curl -fsS "https://openvibe.quest/api/v1/quests" | jq'), 'llms-full has the command-line recipes');
            for (const p of ['/auth/', '/me', '/internal']) assert.ok(!r.text.includes(`https://openvibe.quest${p}`), `private path in llms-full.txt: ${p}`);
            assert.ok(!r.text.includes('/api/v1/me/'), 'private personal API stays out of llms-full');
        });

        await check('home page: WebSite + the site\'s primary type, the same for every crawler', async () => {
            const r = await t.get('/');
            assert.strictEqual(r.status, 200);
            const blocks = [...r.text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
            const types = blocks.map((b) => b['@type']);
            assert.ok(types.includes('WebSite'), `no WebSite node: ${types}`);
            assert.ok(types.includes('WebApplication'), `no primary-type node: ${types}`);
            const site = blocks.find((b) => b['@type'] === 'WebSite');
            assert.strictEqual(site.url, 'https://openvibe.quest');
            assert.strictEqual(site.name, 'OpenVibe.Quest');
            const page = blocks.find((b) => b['@type'] === 'WebPage');
            assert.strictEqual(page.url, 'https://openvibe.quest/');
        });
    } finally { await t.close(); }
    done();
})();
