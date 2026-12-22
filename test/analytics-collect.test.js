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
    for (const bad of [{ ...CONFIG, oauth: { clientId: 'quest', clientSecret: '' } }, { ...CONFIG, networkInternalUrl: '' }]) {
        const warns = [];
        assert.strictEqual(createAnalyticsCollector({
            config: bad, fetchImpl: async () => { throw new Error('no fetch expected'); },
            env: { ANALYTICS_INGEST_URL: 'http://127.0.0.1:9/ingest', ANALYTICS_VISITOR_KEY: VISITOR_KEY },
            log: { warn: (m) => warns.push(String(m)) },
        }), null, 'no service credentials: off');
        assert.strictEqual(warns.length, 1, 'one warning for missing service credentials');
    }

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
    app.set('trust proxy', 2);
    app.use(collector);
    app.get('/api/v1/quests/:id', (req, res) => res.json({ ok: true }));
    const api = express.Router();
    api.get('/search', (req, res) => res.json({ ok: true }));
    app.use('/api/v1', api);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const eventCount = () => sent.reduce((n, b) => n + (b.body.events ? b.body.events.length : 0), 0);
        const hit = async (path, headers = {}, status = 200) => {
            const count = eventCount();
            const res = await fetch(`${base}${path}`, { headers });
            assert.strictEqual(res.status, status, path);
            await collector.flush();
            await waitFor(() => eventCount() > count, `event for ${path}`);
            const req = sent.at(-1);
            assert.match(req.url, /\/api\/v1\/analytics\/ingest$/);
            assert.match(String(req.headers.authorization), /^Bearer svc-token$/);
            const ev = sent.flatMap((b) => b.body.events)[count];
            return { ev, raw: JSON.stringify(req.body) };
        };
        const browser = { 'user-agent': 'Mozilla/5.0 test', 'x-forwarded-for': '203.0.113.9' };
        const first = await hit('/api/v1/quests/42?x=1', browser);
        assert.strictEqual(first.ev.site, 'openvibe.quest');
        assert.strictEqual(first.ev.route, '/api/v1/quests/:id');
        assert.strictEqual(first.ev.method, 'GET');
        assert.strictEqual(first.ev.status, 200);
        assert.match(first.ev.visitor, /^[0-9a-f]{64}$/);
        assert.strictEqual(first.ev.account, null);
        assert.ok(!first.raw.includes('203.0.113.9'), 'no raw address');
        assert.ok(!first.raw.includes('Mozilla'), 'no user agent');
        assert.ok(!first.raw.includes('x=1'), 'no raw query');

        // A router-mounted page keeps its full template (not just /search), never the raw query.
        const apiSearch = await hit('/api/v1/search?q=secret', browser);
        assert.strictEqual(apiSearch.ev.route, '/api/v1/search', 'router prefix preserved');
        assert.strictEqual(apiSearch.ev.visitor, first.ev.visitor, 'same trusted client and user agent hashes the same');
        assert.ok(!apiSearch.raw.includes('secret'), 'no raw query in the batch');

        // Different trusted client behind the same proxy, same user agent: different visitor.
        const other = await hit('/api/v1/search', { 'user-agent': browser['user-agent'], 'x-forwarded-for': '203.0.113.10' });
        assert.match(other.ev.visitor, /^[0-9a-f]{64}$/);
        assert.notStrictEqual(other.ev.visitor, first.ev.visitor, 'trusted client address is hashed, not the loopback proxy');

        // Untrusted direct request (no forwarded chain): no invented visitor or session id.
        const direct = await hit('/api/v1/search', { 'user-agent': browser['user-agent'] });
        assert.strictEqual(direct.ev.visitor, null, 'direct request gets no visitor id');
        assert.strictEqual(direct.ev.session, null, 'direct request gets no session id');

        // Unknown user agent stays unknown; DNT and GPC opt out completely.
        const unknown = await hit('/api/v1/search', { 'user-agent': 'MysteryClient/1.0', 'x-forwarded-for': '203.0.113.11' });
        assert.strictEqual(unknown.ev.client_class, 'unknown');
        assert.strictEqual(unknown.ev.account, null);
        const dnt = await hit('/api/v1/search', { 'user-agent': browser['user-agent'], 'x-forwarded-for': '203.0.113.12', dnt: '1' });
        assert.strictEqual(dnt.ev.anonymous, true);
        assert.strictEqual(dnt.ev.visitor, null);
        assert.strictEqual(dnt.ev.session, null);
        const gpc = await hit('/api/v1/search', { 'user-agent': browser['user-agent'], 'x-forwarded-for': '203.0.113.13', 'sec-gpc': '1' });
        assert.strictEqual(gpc.ev.anonymous, true);
        assert.strictEqual(gpc.ev.visitor, null);
        assert.strictEqual(gpc.ev.session, null);

        // An unmatched path records no raw path or query.
        const missing = await hit('/nope/secret-path?token=raw', { 'user-agent': browser['user-agent'] }, 404);
        assert.strictEqual(missing.ev.route, null);
        assert.ok(!missing.raw.includes('secret-path') && !missing.raw.includes('token=raw'), 'never raw path or query');

        await collector.stop();
        assert.strictEqual(collector._timer, undefined);
    } finally {
        server.close();
        delete process.env.ANALYTICS_INGEST_URL;
        delete process.env.ANALYTICS_VISITOR_KEY;
    }
    console.log('analytics-collect: env-gated, one hashed unaccounted event with the scoped service token');
})().catch((e) => { console.error(e); process.exit(1); });
