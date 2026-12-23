'use strict';
/**
 * Request analytics wiring (openvibe-sdk/analytics forService, plan-analytics-1219 P1). The SDK tests the collector
 * itself; this checks only that Quest is wired right: a request to a router-mounted API route reaches the ingest as its
 * full template with Quest's own service token, a drill mounts nothing, and the stop sends the last batch after the store
 * closes.
 */
const assert = require('assert');
const http = require('http');
const { boot, check, done } = require('./helpers/boot');
const { createLifecycle } = require('../server/index');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

(async () => {
    const batches = [];
    const ingest = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => { batches.push({ auth: req.headers.authorization, body: JSON.parse(raw) }); res.writeHead(202, { 'content-type': 'application/json' }).end('{"accepted":1}'); });
    });
    await listen(ingest);
    const env = { ANALYTICS_INGEST_URL: `http://127.0.0.1:${ingest.address().port}/api/v1/analytics/ingest`, ANALYTICS_VISITOR_KEY: Buffer.alloc(32, 7).toString('base64url') };

    await check('a drill mounts no collector', async () => {
        const t = await boot({ env: { ...env, QUEST_DRILL: '1' } });
        try { assert.strictEqual(t.ctx.traffic, null); } finally { await t.close(); }
    });

    await check('a router-mounted API request is counted as its full template with the ingest-scoped service token', async () => {
        const t = await boot({ env });
        try {
            assert.ok(t.ctx.traffic, 'collector mounted');
            assert.strictEqual((await t.get('/api/v1/quests/first-steps?secret=1', { headers: { 'x-forwarded-for': '203.0.113.9' } })).status < 500, true);
            await t.ctx.traffic.flush();
            for (let i = 0; i < 200 && !batches.length; i++) await new Promise((r) => setTimeout(r, 10));
            const events = batches.flatMap((b) => b.body.events);
            const ev = events.find((e) => e.route === '/api/v1/quests/:id');
            assert.ok(ev, JSON.stringify(events));
            assert.strictEqual(ev.site, 'openvibe.quest');
            assert.ok(!JSON.stringify(batches).includes('secret=1') && !JSON.stringify(batches).includes('203.0.113.9'));
            const token = /^Bearer (.+)$/.exec(batches[0].auth)[1];
            const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
            assert.strictEqual(claims.sub, 'svc:quest');
            assert.deepStrictEqual(claims.cap, ['network.analytics.ingest']);
            assert.ok(t.network.state.tokenRequests.some((r) => r.grant_type === 'client_credentials' && r.scope === 'network.analytics.ingest'));
        } finally {
            await t.ctx.traffic.stop();
            await t.close();
        }
    });

    await check('the stop ends the collector last, after the store closes', async () => {
        const steps = [];
        const ctx = {
            keys: { client: { stop: () => {} } }, searchIndex: { stop: () => {} },
            s: { close: async () => { steps.push('store.close'); } },
            traffic: { stop: async () => { steps.push('traffic.stop'); } },
        };
        const server = http.createServer((req, res) => res.end('ok'));
        await listen(server);
        await createLifecycle({ server, ctx, exit: () => {}, signals: false }).stop('SIGTERM');
        assert.deepStrictEqual(steps, ['store.close', 'traffic.stop']);
    });

    ingest.close();
    done();
})().catch((err) => { console.error(err); process.exit(1); });
