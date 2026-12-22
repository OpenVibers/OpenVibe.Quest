'use strict';
/**
 * Searched titles (M6-1): title-less pages fall back to a searched home title and description (quests
 * and challenges with badges to earn) instead of the bare slogan; the served home keeps its badges
 * title and hero H1; llms-full home title matches the served home title; the llms summary leads with
 * the searched quest/badge words. Per-quest titles come from the catalog and are unchanged.
 */
delete process.env.NODE_USE_ENV_PROXY;
process.env.NO_PROXY = '127.0.0.1,localhost';
const assert = require('assert');
const http = require('http');
const express = require('express');
const { boot } = require('./helpers/boot');
const { renderPage } = require('../server/render/layout');
const { createDiscoveryRoutes, publicPages, DESCRIPTION } = require('../server/http/discovery');

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const titleOf = (html) => decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
const metaOf = (html, name) => decode((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '');

const config = { baseUrl: 'https://openvibe.quest' };
const page = (o) => String(renderPage({ config, index: true, viewer: { kind: 'anonymous' }, path: '/', body: '<p>x</p>', ...o }));

function get(server, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        }).on('error', reject);
    });
}

(async () => {
    let failed = 0;
    const check = async (name, fn) => {
        try { await fn(); console.log(`  ✓ ${name}`); }
        catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message}`); }
    };

    await check('the fallback title and description carry the searched quest and badge words', () => {
        const html = page({});
        assert.strictEqual(titleOf(html), 'OpenVibe.Quest: Quests & Challenges With Badges to Earn');
        assert.ok(titleOf(html).length <= 60, `fallback title too long (${titleOf(html).length})`);
        assert.strictEqual(metaOf(html, 'og:title'), titleOf(html));
        assert.strictEqual(metaOf(html, 'twitter:title'), titleOf(html));
        const desc = metaOf(html, 'description');
        assert.ok(desc.startsWith('Quests and challenges across the OpenVibe network'), desc);
        assert.ok(desc.length <= 160, `fallback description too long (${desc.length})`);
    });

    await check('a short title still carries the site suffix', () => {
        const html = page({ title: 'All quests', path: '/quests' });
        assert.strictEqual(titleOf(html), 'All quests · OpenVibe.Quest');
    });

    await check('the served home keeps its badges title, description and hero H1', async () => {
        const t = await boot();
        try {
            const r = await t.get('/');
            assert.strictEqual(r.status, 200);
            assert.strictEqual(titleOf(r.text), 'Earn badges for what you do on OpenVibe · OpenVibe.Quest');
            assert.strictEqual(metaOf(r.text, 'og:title'), titleOf(r.text));
            assert.strictEqual(metaOf(r.text, 'twitter:title'), titleOf(r.text));
            assert.ok(metaOf(r.text, 'description').startsWith('One quest log across'), metaOf(r.text, 'description'));
            const h1s = [...r.text.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
            assert.ok(h1s.some((h) => h.includes('Complete daily tasks across OpenVibe to earn badges')), `hero H1 preserved: ${h1s.join(' | ')}`);
        } finally { await t.close(); }
    });

    await check('llms-full home title matches the served title and the summary leads with quest words', async () => {
        assert.ok(publicPages().some((p) => p.path === '/'), 'home is a public page');
        assert.ok(DESCRIPTION.includes('quests and challenges across the network'), DESCRIPTION);

        const app = express();
        app.use(createDiscoveryRoutes({ config, store: {} }));
        const server = app.listen(0, '127.0.0.1');
        await new Promise((r) => server.once('listening', r));
        try {
            const llms = await get(server, '/llms.txt');
            assert.strictEqual(llms.status, 200);
            assert.ok(llms.body.includes('> OpenVibe.Quest: quests and challenges with badges to earn'), 'served summary leads with the searched words');
            assert.ok(llms.body.includes('- [OpenVibe.Quest](https://openvibe.quest/index.md): quests and challenges with badges to earn'), 'Start here home note is searched');
            const full = await get(server, '/llms-full.txt');
            assert.strictEqual(full.status, 200);
            assert.ok(full.body.includes('Earn badges for what you do on OpenVibe'), 'llms-full home title matches the served home title');
            assert.ok(!full.body.includes('OpenVibe.Quest home'), 'no bare home label in llms-full');
        } finally { server.close(); }
    });

    if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
    console.log('\nall passed');
})().catch((e) => { console.error(e); process.exit(1); });
