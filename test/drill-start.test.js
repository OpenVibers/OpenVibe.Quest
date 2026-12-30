'use strict';

// Drive the real process entry with migrated throwaway stores and one sealed fetch stub. No service leaves the process.
const assert = require('assert');
const http = require('http');
const { once } = require('events');
const { check, done } = require('./helpers/boot');
const { testDb } = require('./helpers/db');
const { createStore } = require('../server/db');
const { load } = require('../server/config');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function get(server, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
        }).on('error', reject);
    });
}

async function run(drill) {
    const db = await testDb();
    const calls = [];
    const intervals = new Map();
    const timeouts = new Map();
    // Every background timeout ever made, also those that already fired: the outbox relay's timer is gone while its
    // pass runs (on PostgreSQL in CI that pass can outlast the wait below), and a fired drill timer still counts.
    const installed = [];
    const realFetch = globalThis.fetch;
    const realInterval = globalThis.setInterval;
    const realClear = globalThis.clearInterval;
    const realTimeout = globalThis.setTimeout;
    const realClearTimeout = globalThis.clearTimeout;
    const subscribeSetting = process.env.QUEST_EVENTS_SUBSCRIBE;
    process.env.QUEST_EVENTS_SUBSCRIBE = '1';
    let listed = 0;
    let built;
    const fakeFetch = async (url, options = {}) => {
        const u = new URL(typeof url === 'string' || url instanceof URL ? url : url.url);
        const method = options.method || 'GET';
        calls.push({ host: u.hostname, path: u.pathname, method });
        // Every response is fake, including unknown destinations. The stub never delegates to the network.
        if (u.pathname === '/oauth/token') return json({ access_token: 'fixture-token', expires_in: 3600, token_type: 'Bearer' });
        if (u.pathname === '/internal/identity/test-subjects') return json({ subjects: [] });
        if (u.pathname === '/api/v1/subscriptions') {
            if (method === 'POST') return json({ id: 'fixture-subscription' }, 201);
            if (++listed === 1) return json({}, 503);
            return json({ subscriptions: [] });
        }
        if (u.pathname.includes('jwks')) return json({ keys: [] });
        return json({}, 503);
    };
    globalThis.fetch = fakeFetch;
    globalThis.setInterval = (fn, delay, ...args) => {
        const timer = realInterval(fn, delay, ...args);
        const stack = new Error().stack;
        // Express's rate-limit stores only sweep in-memory counters; they are not outgoing or writing jobs.
        if (!stack.includes('express-rate-limit')) intervals.set(timer, { delay, stack });
        return timer;
    };
    globalThis.clearInterval = (timer) => { intervals.delete(timer); return realClear(timer); };
    globalThis.setTimeout = (fn, delay, ...args) => {
        const stack = new Error().stack;
        // Process background timeouts, not HTTP/deadline or PGlite engine alarm timers.
        const background = /(?:server\/(?:index|events-consumer|search-index|quests\/(?:daily|retry-timer))|openvibe-sdk\/src\/(?:telemetry|outbox|service-outbox|auth\/jwks))\.js:/.test(stack.split('\n').slice(2, 5).join('\n'));
        const timer = realTimeout(() => { timeouts.delete(timer); fn(...args); }, delay);
        if (background) { timeouts.set(timer, { delay, stack }); installed.push({ delay, stack }); }
        return timer;
    };
    globalThis.clearTimeout = (timer) => { timeouts.delete(timer); return realClearTimeout(timer); };
    const config = load({
        NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', BASE_URL: 'https://quest.fixture.invalid',
        OV_NETWORK_URL: 'https://network.fixture.invalid', OV_NETWORK_INTERNAL_URL: 'https://network.fixture.invalid',
        OV_OAUTH_CLIENT_ID: 'quest', OV_OAUTH_CLIENT_SECRET: 'fixture-client-secret',
        QUEST_EVENTS_URL: 'https://events.fixture.invalid', QUEST_EVENTS_SECRET: 'fixture-event-secret-unused-for-signing',
        QUEST_COINS: 'on', QUEST_ITEMS: 'on', ...(drill ? { QUEST_DRILL: '1' } : {}),
    });
    try {
        const { start } = require('../server/index');
        built = await start({ appOptions: { config, store: createStore(db.db), fetchImpl: fakeFetch, callerLimits: false, valkey: null, aiGenerate: async () => null,
            log: { log() {}, warn() {}, error() {}, info() {} } }, signals: false, exit() {}, subscriptionDelays: [5, 10] });
        if (!built.server.listening) await once(built.server, 'listening');
        // In normal mode the fake first listing fails and the injected retry succeeds; a drill has neither call.
        const deadline = Date.now() + 300;
        do { await sleep(5); } while (!drill && !calls.some((c) => c.path === '/api/v1/subscriptions' && c.method === 'POST') && Date.now() < deadline);
        if (drill) await sleep(30);

        assert.equal((await get(built.server, '/api/health')).status, 200);
        assert.equal((await get(built.server, '/api/v1/quests')).status, 200);
        const ready = await get(built.server, '/api/ready');
        assert.equal(ready.status, 200);
        assert.equal(ready.body.ready, true);
        assert.equal(ready.body.checks.db.status, 'ok');
        if (drill) {
            assert.equal(ready.body.checks.oauth_client.status, 'skipped');
            assert.deepEqual(calls, [], 'a restore must send no request, even when all outgoing services are configured');
            assert.deepEqual([...intervals.values()], [], 'no background interval may be installed');
            assert.deepEqual(installed, [], 'no background timeout may be installed');
            assert.equal(built.ctx.telemetryTick, undefined);
            assert.equal(built.ctx.retention, undefined);
            assert.equal(built.ctx.telemetry, undefined);
        } else {
            assert.equal(listed, 2, 'fake Events listing was tried and retried');
            assert.ok(calls.some((c) => c.host === 'events.fixture.invalid' && c.path === '/api/v1/subscriptions' && c.method === 'POST'), 'normal start subscribes');
            assert.ok(intervals.size > 0, 'normal start has background intervals');
            assert.ok(installed.some((t) => t.stack.includes('service-outbox.js') || t.stack.includes('outbox.js')), 'normal start has an outbox relay/prune timeout');
            assert.ok(built.ctx.telemetryTick, 'normal start flushes telemetry');
            assert.ok(built.ctx.retention, 'normal start prunes telemetry');
        }
    } finally {
        if (built) await built.lifecycle.stop('test');
        // Even if a regression leaves a timer installed, do not leak it from the test.
        for (const timer of intervals.keys()) realClear(timer);
        for (const timer of timeouts.keys()) realClearTimeout(timer);
        globalThis.fetch = realFetch;
        globalThis.setInterval = realInterval;
        globalThis.clearInterval = realClear;
        globalThis.setTimeout = realTimeout;
        globalThis.clearTimeout = realClearTimeout;
        if (subscribeSetting === undefined) delete process.env.QUEST_EVENTS_SUBSCRIBE;
        else process.env.QUEST_EVENTS_SUBSCRIBE = subscribeSetting;
        await db.close();
    }
    if (drill) assert.deepEqual(calls, [], 'shutdown must not flush outgoing work either');
}

(async () => {
    await check('QUEST_DRILL=1 starts the real read server with no outgoing request or background interval', () => run(true));
    await check('normal startup creates subscriptions and retry/maintenance intervals', () => run(false));
    done();
})().catch((err) => { console.error(err); process.exit(1); });
