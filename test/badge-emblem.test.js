'use strict';
// Exercise the real public badge routes with a synthetic app-quest lookup. No database, external site or account.
const assert = require('node:assert/strict');
const express = require('express');
const { createHash } = require('node:crypto');
const { createPageRoutes } = require('../server/http/pages');
const glyphs = require('openvibe-shared/glyphs');
const catalog = require('../server/quests/catalog');
const art = require('../server/render/badge-art');

const appQuest = { id: 'app-fixture', title: 'A fixture quest', env: 'production', status: 'active', site: 'openvibe.chat',
    steps: [{ event_type: 'chat.room.message.created' }], reward: { badge: { id: 'fixture-app-badge', name: 'App badge caption' } } };
const appQuests = { byId: async (id) => ({ 'app-fixture': appQuest, 'draft-fixture': { ...appQuest, status: 'draft' },
    'test-fixture': { ...appQuest, env: 'test' } }[id] || null) };
const app = express();
app.use(createPageRoutes({ config: { baseUrl: 'http://127.0.0.1', coins: { dailyCap: 50, globalDailyCap: 1000 } },
    s: {}, coins: { enabled: false }, appQuests }));
const hex = s => createHash('sha256').update(s).digest('hex');

(async () => {
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const get = async (path) => {
        const response = await fetch(origin + path);
        return { status: response.status, type: response.headers.get('content-type'), cache: response.headers.get('cache-control'), text: await response.text() };
    };
    try {
        const cases = [
            ['/quests/go-live/badge.svg', 'First Broadcast', 'live'],
            ['/series/live-setup/badge.svg', `${catalog.seriesById('live-setup').quests.length} quests, a badge each`, 'layers'],
            ['/apps/quests/app-fixture/badge.svg', 'App badge caption', 'chat'],
        ];
        for (const [route, caption, icon] of cases) {
            const wide = await get(route), square = await get(route + '?shape=square');
            for (const response of [wide, square]) {
                assert.equal(response.status, 200, route);
                assert.match(response.type, /^image\/svg\+xml/);
                assert.match(response.cache, /^public, max-age=86400/);
                assert.ok(response.text.includes(glyphs.path(icon)), route + ' keeps its actual shared glyph');
            }
            assert.match(wide.text, /viewBox="0 0 320 180" width="320" height="180"/, route + ' default wide');
            assert.ok(wide.text.includes(caption), route + ' wide caption');
            assert.match(square.text, /viewBox="0 0 160 160" width="160" height="160"/, route + ' square emblem');
            assert.ok(!square.text.includes(caption), route + ' no caption');
            assert.deepEqual(square.text.match(/hsl\([^)]*\)/g), wide.text.match(/hsl\([^)]*\)/g).slice(0, -1), route + ' original colors except caption');
            const medal = /<circle cx="160" cy="62" r="(\d+)" fill="url\(#m\)"[^>]*stroke-width="(\d+)"/.exec(square.text);
            const scale = /<g transform="translate\(80 66\) scale\(([\d.]+)\) translate\(-160 -62\)">/.exec(square.text);
            assert.ok(medal && scale, route + ' same medal centered in the square');
            const proportion = (2 * Number(medal[1]) + Number(medal[2])) * Number(scale[1]) / 160;
            assert.ok(proportion >= .65 && proportion <= .75, route + ' medal fills about 70% of the square');
            for (const query of ['?shape=wide', '?shape=bad', '?shape=Square', '?shape=square&shape=wide', '?shape=']) {
                assert.deepEqual(await get(route + query), wide, route + ' non-exact shape stays wide');
            }
            console.log(route, 'wide SHA256', hex(wide.text));
        }
        for (const route of ['/quests/no-such-quest/badge.svg', '/series/no-such-series/badge.svg', '/apps/quests/no-such-app/badge.svg',
            '/apps/quests/draft-fixture/badge.svg', '/apps/quests/test-fixture/badge.svg']) {
            assert.equal((await get(route + '?shape=square')).status, 404, route + ' stays unavailable');
            assert.equal((await get(route)).status, 404, route + ' wide control stays unavailable');
        }
        const fallback = { hue: 345, mark: '<&', name: 'Fallback caption', icon: 'not-a-shared-glyph' };
        const wideFallback = art.svg(fallback), squareFallback = art.svg({ ...fallback, shape: 'square' });
        assert.ok(wideFallback.includes('&lt;&amp;') && squareFallback.includes('&lt;&amp;'), 'fallback initials remain escaped');
        assert.ok(wideFallback.includes('Fallback caption') && !squareFallback.includes('Fallback caption'), 'only the caption is removed');
        console.log('badge-emblem: quest, series and active app quest, square without caption, unchanged wide and missing controls');
    } finally { await new Promise(resolve => server.close(resolve)); }
})().catch(err => { console.error(err); process.exitCode = 1; });
