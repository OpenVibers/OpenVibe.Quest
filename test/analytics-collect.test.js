'use strict';
// Server request analytics collector (plan-analytics-1219 P1): env-gated, sends one event per request to
// Network's ingest with the service token scoped network.analytics.ingest, hashed visitor, route template,
// no raw IP or account, and stops on shutdown.
const assert = require('assert');
const express = require('express');
const { createAnalyticsCollector } = require('../server/analytics');

const CONFIG = { baseUrl: 'https://openvibe.quest', networkInternalUrl: 'http://network.test', oauth: { clientId: 'quest', clientSecret: 'shh' } };
const VISITOR_KEY = Buffer.alloc(32, 7).toString('base64url');

async function waitFor(predicate, what, ms = 4000) {
    const start = Date.now();
    for (;;) {
        const value = predicate();
        if (value) return value;
        if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
        await new Promise((r) => setTimeout(r, 10));
    }
}

(async () => {
    assert.strictEqual(createAnalyticsCollector({ config: CONFIG, env: {}, log: { warn() {} } }), null, 'unset ANALYTICS_INGEST_URL: off');
    const quiet = { warn() {} };
    assert.strictEqual(createAnalyticsCollector({ config: CONFIG, env: { ANALYTICS_INGEST_URL: 'http://127.0.0.1:9/ingest' }, log: quiet }), null, 'half-configured: off');

    process.env.ANALYTICS_INGEST_URL = 'http://127.0.0.1:4100/api/v1/analytics/ingest';
    process.env.ANALYTICS_VISITOR_KEY = VISITOR_KEY;
    const sent = [];
    const fetchImpl = async (url, init = {}) => {
        if (String(url) === 'http://network.test/oauth/token') {
            const form = new URLSearchParams(String(init.body || ''));
            assert.strictEqual(form.get('scope'), 'network.analytics.ingest');
            return Response.json({ access_token: 'svc-token', token_type: 'Bearer', expires_in: 3600 });
        }
        if (String(url) === process.env.ANALYTICS_INGEST_URL) {
            sent.push({ url: String(url), headers: Object.fromEntries(new Headers(init.headers || {}).entries()), body: JSON.parse(String(init.body || '{}')) });
            return Response.json({ accepted: 1, duplicates: 0, dropped: 0 }, { status: 202 });
        }
        throw new Error(`unexpected fetch ${url}`);
    };
    const collector = createAnalyticsCollector({ config: CONFIG, fetchImpl, log: quiet });
    assert.ok(collector, 'configured collector');
    const app = express();
    app.use(collector);
    app.get('/api/v1/quests/:id', (req, res) => res.json({ ok: true }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const res = await fetch(`${base}/api/v1/quests/42?x=1`, { headers: { 'user-agent': 'Mozilla/5.0 test', 'x-forwarded-for': '203.0.113.9' } });
        assert.strictEqual(res.status, 200);
        await collector.flush();
        const req = await waitFor(() => sent[0], 'ingest batch');
        assert.match(req.url, /\/api\/v1\/analytics\/ingest$/);
        assert.match(String(req.headers.authorization), /^Bearer svc-token$/);
        const ev = req.body.events[0];
        assert.strictEqual(ev.site, 'openvibe.quest');
        assert.strictEqual(ev.route, '/api/v1/quests/:id');
        assert.strictEqual(ev.method, 'GET');
        assert.strictEqual(ev.status, 200);
        assert.match(ev.visitor, /^[0-9a-f]{64}$/);
        assert.strictEqual(ev.account, null);
        assert.ok(!JSON.stringify(req.body).includes('203.0.113.9'), 'no raw address');
        assert.ok(!JSON.stringify(req.body).includes('Mozilla'), 'no user agent');
        await collector.stop();
        assert.strictEqual(collector._timer, undefined);
    } finally {
        server.close();
        delete process.env.ANALYTICS_INGEST_URL;
        delete process.env.ANALYTICS_VISITOR_KEY;
    }
    console.log('analytics-collect: env-gated, one hashed unaccounted event with the scoped service token');
})().catch((e) => { console.error(e); process.exit(1); });
