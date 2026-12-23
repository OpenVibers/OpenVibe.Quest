'use strict';
/**
 * The service's own secrets never leave in a response, an event or a log line (roadmap WS-R task 5, the
 * internal-secret class). Its environment holds two: its Network OAuth client secret and the secret that
 * signs the events it takes in, both sentinels here. The walk is the shared one (openvibe-sdk/testing
 * crawlRoutes: every mounted route x method as every identity, outcomes and leaks counted there); this file
 * only gives it Quest's app, its people, real ids and the sentinels, plus the few paths the walk cannot see.
 *
 *   node test/security-secrets.test.js
 */
const assert = require('assert');
const crypto = require('crypto');
const express = require('express');
const { ids, serviceAuth } = require('openvibe-contracts');
const { crawlRoutes } = require('openvibe-sdk/testing');
const appModule = require('../server/app');
let capturedApp = null;
const realCreate = appModule.createApp;
appModule.createApp = async (...a) => { const built = await realCreate(...a); capturedApp = built.app; return built; };
const { boot, check, done } = require('./helpers/boot');

const SECRETS = {
    OV_OAUTH_CLIENT_SECRET: 'sentinel-not-a-secret-oauth-client',
    // 32 characters or more, or the events route answers 503 and never really checks a delivery.
    QUEST_EVENTS_SECRET: 'sentinel-not-a-secret-quest-events-secret-0001',
};
const ORIGIN = 'https://openvibe.quest';   // config.baseUrl: a write from anywhere else is refused before its route
const BROKEN = '{"broken": ';

/**
 * What the walk cannot see: the agent layer (/.well-known/* and the Markdown twins) sits behind a plain
 * middleware, the bare mount prefixes have no route, and the rest are probes of paths that do not exist.
 */
const UNSEEN = ['/.well-known/agent.json', '/.well-known/mcp.json', '/.well-known/mcp', '/index.md', '/updates.md', '/quests.md',
    '/auth', '/shared', '/api', '/api/v1', '/api/nope', '/nope', '/.env', '/api/%'];

/** Every cell that did not end in a read answer, or that a rate limit turned away before its route. */
const unread = (report) => report.cells.filter((c) => c.outcome !== 'answered' || c.status === 429).map((c) => `${c.identity} ${c.method} ${c.path} → ${c.outcome} ${c.status}`);

(async () => {
    // The guided daily is on, so the guided handlers are really reached instead of answering 404.
    const t = await boot({ env: { ...SECRETS, QUEST_GUIDED_TODAY: 'on' } });
    const dev = t.network.addUser('dev');
    const staff = t.network.addUser('root', { role: 'admin' });
    const now = Math.floor(Date.now() / 1000);
    const jti = () => `tok_${crypto.randomBytes(8).toString('hex')}`;
    const project = `prj_${ids.newId('user').slice(4)}`;
    const appToken = serviceAuth.signServiceToken({ iss: t.network.url, sub: `app:app_${ids.newId('user').slice(4)}`, actor_type: 'app', aud: ['openvibe.quest'], cap: ['quest.app_quest.manage', 'quest.steps.contribute'], ns: [project], project_id: project, env: 'production', iat: now, exp: now + 600, jti: jti() }, t.network.privatePem);
    const serviceToken = serviceAuth.signServiceToken({ iss: t.network.url, sub: 'svc:quest', actor_type: 'service', aud: ['openvibe.quest'], cap: ['quest.steps.review'], iat: now, exp: now + 600, jti: jti() }, t.network.privatePem);
    // One address each: the sign-in limit (60 a quarter hour per address) would otherwise answer 429 for the
    // later people. Anonymous stays on loopback with no forwarding header, as Events delivers: the internal
    // events route refuses any forwarded request before it reads the signature.
    const at = (n) => ({ 'x-forwarded-for': `10.9.0.${n}` });
    const identities = {
        anonymous: null,
        dev: { cookie: t.signIn(dev), headers: at(2) },
        staff: { cookie: t.signIn(staff), headers: at(3) },
        app: { token: appToken, headers: at(4) },
        service: { token: serviceToken, headers: at(5) },
    };
    const nonsense = ['nope', "'\"<x>", 'x'.repeat(300)];
    // Real ids first (a series, a quest of it, the two people, a day), then the nonsense.
    const real = { id: ['live-setup', 'go-live'], slug: ['live-setup'], subject: [dev.subject, staff.subject], date: ['2026-11-08'] };
    const options = {
        identities,
        fixtures: { params: (name) => [...(real[name] || ['live-setup']), ...nonsense], query: 'q=x&code=forged&state=forged&next=%2F' },
        secrets: SECRETS,
        // A broken body from two people, a well-formed one from the rest: the parser's error path and the handlers.
        writes: { origin: ORIGIN, headers: { 'content-type': 'application/json' }, body: (_route, who) => (who === 'anonymous' || who === 'staff' ? BROKEN : { id: 'live-setup', title: 'A title', topic: 'live.channel.started', site: 'openvibe.live', link: 'https://openvibe.live/', status: 'approved' }) },
        timeoutMs: 10000,
    };

    await check('every route x method, as five people, with real and nonsense ids: answered, no sentinel', async () => {
        const report = (await crawlRoutes(capturedApp, options)).assert();
        process.stdout.write(`  ${report.cells.length} requests over ${report.routes.length} routes as ${report.identities.length} people\n`);
        assert.deepStrictEqual(unread(report), [], 'every request was answered by its route');
        assert.deepStrictEqual(report.leaked, []);
        // The site is wired the way the walk thinks: the real ids, the people and the writes reach handlers.
        const cell = (who, method, route) => report.cells.find((c) => c.identity === who && c.method === method && c.route === route && !/nope|%27|xxx/.test(c.path));
        assert.strictEqual(cell('dev', 'GET', '/series/:id').status, 200, 'a real series id answers its page');
        assert.strictEqual(cell('app', 'POST', '/api/v1/step-types').status, 422, 'the app reaches the handler, not the guard');
        assert.strictEqual(cell('dev', 'POST', '/api/v1/step-types').status, 403, 'a person is refused by the app-only guard');
        assert.strictEqual(cell('service', 'POST', '/api/v1/step-types/:id/review').status, 404, 'the service reaches the reviewer');
        assert.strictEqual(cell('anonymous', 'POST', '/api/v1/step-types').status, 400, 'a broken body reaches the parser, past the origin check');
        assert.strictEqual(cell('anonymous', 'POST', '/internal/events/').status, 401, 'the planted events secret is taken (503 without one)');
    });

    await check('the paths the walk cannot see, as the same five people: answered, no sentinel', async () => {
        // The shared walk lists routes; these are handed to it as routes of a forwarder to the real app.
        const unseen = express();
        const forward = (req, res, next) => capturedApp(req, res, next);
        unseen.get(UNSEEN, forward);
        unseen.use(forward);   // a probe its own route does not match still reaches the app, not this forwarder's 404
        const report = (await crawlRoutes(unseen, { ...options, fixtures: { query: options.fixtures.query }, writes: false })).assert();
        assert.strictEqual(report.cells.length, UNSEEN.length * 5, 'every path asked as every person');
        assert.deepStrictEqual(unread(report), []);
        assert.deepStrictEqual(report.leaked, []);
        const agent = report.cells.find((c) => c.identity === 'anonymous' && c.method === 'GET' && c.route === '/.well-known/agent.json');
        assert.strictEqual(agent.status, 200, 'the agent layer really answered');
    });

    await check('the database and the captured log lines carry no sentinel', async () => {
        const text = await t.dbDump() + t.logs();
        for (const [k, v] of Object.entries(SECRETS)) assert.ok(!text.includes(v), `${k} in the database or the logs`);
    });

    await t.close();
    done();
})().catch((e) => { console.error(e); process.exit(1); });
