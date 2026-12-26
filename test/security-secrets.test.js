'use strict';
/**
 * The service's own secrets never leave in a response, an event or a log line (roadmap WS-R task 5, the
 * internal-secret class). Its environment holds two: its Network OAuth client secret and the secret that
 * signs the events it takes in, both sentinels here. The walk is the shared one (openvibe-sdk/testing
 * crawlRoutes: every mounted route x method as every identity, outcomes and leaks counted there); this file
 * only gives it Quest's app, its people, real ids and the sentinels, plus the paths the walk cannot see: the
 * Markdown twin of every page it walked, in all three forms an agent asks for one, and a few fixed paths.
 *
 *   node test/security-secrets.test.js
 */
const assert = require('assert');
const crypto = require('crypto');
const express = require('express');
const { ids, serviceAuth } = require('openvibe-contracts');
const { crawlRoutes } = require('openvibe-sdk/testing');
const { twinUrl } = require('openvibe-shared/agent-layer');
const appModule = require('../server/app');
const agentPages = require('../server/agent-pages');
let capturedApp = null;
const realCreate = appModule.createApp;
appModule.createApp = async (...a) => { const built = await realCreate(...a); capturedApp = built.app; return built; };
// The proof that the twin walk reads every kind of twin: while `planted` is on, the in-process twin render
// (the only code that makes a listed twin, server/agent-pages.js) carries a sentinel its HTML page never does.
let planted = false;
const realPages = agentPages.createAgentPages;
agentPages.createAgentPages = (o) => {
    const made = realPages(o);
    return { ...made, async renderPublicPage(...a) {
        const page = await made.renderPublicPage(...a);
        return page && planted ? { ...page, html: page.html.replace(/<\/main>/i, `<p>${SECRETS.OV_OAUTH_CLIENT_SECRET}</p></main>`) } : page;
    } };
};
const { boot, check, done } = require('./helpers/boot');

const SECRETS = {
    OV_OAUTH_CLIENT_SECRET: 'sentinel-not-a-secret-oauth-client',
    // 32 characters or more, or the events route answers 503 and never really checks a delivery.
    QUEST_EVENTS_SECRET: 'sentinel-not-a-secret-quest-events-secret-0001',
};
const ORIGIN = 'https://openvibe.quest';   // config.baseUrl: a write from anywhere else is refused before its route
const BROKEN = '{"broken": ';

/**
 * What the walk cannot see besides the twins: the agent manifests sit behind a plain middleware, the bare mount
 * prefixes have no route, and the rest are probes of paths that do not exist.
 */
const UNSEEN = ['/.well-known/agent.json', '/.well-known/mcp.json', '/.well-known/mcp',
    '/auth', '/shared', '/api', '/api/v1', '/api/nope', '/nope', '/.env', '/api/%'];
/**
 * The twins sit behind the same middleware (server/app.js): a `.md` address, `?format=markdown` or
 * `Accept: text/markdown` on any page path. The paths agent-pages lists (its TWIN_PATH_RE) are rendered in
 * process; any other page gets its twin from the page itself (openvibe-shared publicPage). So the twin walk is
 * every GET page path the route walk asked, real ids and nonsense alike, in all three forms.
 */
const TWIN_FORMS = { named: {}, format: { query: 'format=markdown' }, accept: { headers: { accept: 'text/markdown' } } };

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
    // A live app quest of the app's project, so /apps/quests/:id has a real page (and a real twin) to walk.
    const madeQuest = await t.get('/api/v1/app-quests/twin-walk', { method: 'PUT', headers: { authorization: `Bearer ${appToken}` }, json: {
        title: 'Collector', why: 'Find five gems.', steps: [{ event_type: `app.p${project.slice(4).toLowerCase()}.gem.found`, count: 5, label: 'Find a gem' }], badge: { name: 'Gem Collector' },
    } });
    assert.strictEqual(madeQuest.status, 201, 'the app quest the walk visits was made');
    const appQuestId = madeQuest.json().id;
    // Real ids first (a series, a quest of it, the app quest, the two people, a day), then the nonsense.
    const real = { id: ['live-setup', 'go-live', appQuestId], slug: ['live-setup'], subject: [dev.subject, staff.subject], date: ['2026-11-08'] };
    const options = {
        identities,
        fixtures: { params: (name) => [...(real[name] || ['live-setup']), ...nonsense], query: 'q=x&code=forged&state=forged&next=%2F' },
        secrets: SECRETS,
        // A broken body from two people, a well-formed one from the rest: the parser's error path and the handlers.
        writes: { origin: ORIGIN, headers: { 'content-type': 'application/json' }, body: (_route, who) => (who === 'anonymous' || who === 'staff' ? BROKEN : { id: 'live-setup', title: 'A title', topic: 'live.channel.started', site: 'openvibe.live', link: 'https://openvibe.live/', status: 'approved' }) },
        timeoutMs: 10000,
    };

    let walked = null;
    await check('every route x method, as five people, with real and nonsense ids: answered, no sentinel', async () => {
        const report = (await crawlRoutes(capturedApp, options)).assert();
        walked = report;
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

    // Every GET page path the route walk really asked (not the API, not the events route), without its query.
    // With `realOnly`, the paths made of real ids alone (the nonsense ones answer the same 404 in every form).
    const pagePaths = ({ realOnly = false } = {}) => {
        assert.ok(walked, 'the route walk ran');
        const out = new Map();   // path → its route template
        for (const r of walked.routes) {
            if (r.method !== 'GET' || /^\/(?:api|internal)(?:\/|$)/.test(r.path)) continue;
            for (const p of r.paths) if (!realOnly || !/nope|%27|xxx/.test(p)) out.set(p.split('?')[0], r.path);
        }
        return out;
    };
    // The twin walk: a forwarder whose routes are the twin addresses, so the shared walk asks each one in one
    // form (a `.md` address for `named`, the page path plus the form's query or header). The `.md` address is
    // asked of every walked page path as all five people; the other two forms reach the same render with the
    // same path (openvibe-shared agent-routing twinRequest) and are asked of the real paths, inside the
    // runner's minute per file.
    const walkTwins = async (form, { as = identities } = {}) => {
        const twins = express();
        const forward = (req, res, next) => capturedApp(req, res, next);
        const paths = [...pagePaths({ realOnly: form !== 'named' || as !== identities }).keys()];
        twins.get(form === 'named' ? paths.map((p) => twinUrl(p)) : paths, forward);
        twins.use(forward);
        return (await crawlRoutes(twins, { ...options, identities: as, fixtures: TWIN_FORMS[form], writes: false })).assert();
    };
    // The kinds of twin agent-pages renders itself: each route template one of the walked real paths of which it lists.
    const twinClasses = () => {
        const out = new Set();
        for (const [p, route] of pagePaths()) if (agentPages.TWIN_PATH_RE.test(p.replace(/\/+$/, '') || '/')) out.add(route);
        return [...out].sort();
    };

    // The address the twin walk asks for a page path, in one form.
    const askedFor = (form, p) => (form === 'named' ? twinUrl(p) : p);
    for (const form of Object.keys(TWIN_FORMS)) {
        await check(`the twin walk (${form}) finds a sentinel that only a twin carries, on every kind of twin`, async () => {
            const classes = twinClasses();
            assert.deepStrictEqual(classes, ['/', '/apps/quests/:id', '/how-it-works', '/quests', '/quests/:id', '/series/:id', '/updates'],
                'a real page of every kind agent-pages lists was walked');
            planted = true;
            let report;
            try { report = await walkTwins(form, { as: { anonymous: null } }); } finally { planted = false; }
            const routeOf = new Map([...pagePaths()].map(([p, route]) => [askedFor(form, p), route]));
            const caught = new Set(report.cells.filter((c) => c.leaks.length).map((c) => routeOf.get(c.path.split('?')[0])));
            assert.deepStrictEqual(classes.filter((c) => !caught.has(c)), [], 'every kind of twin was read by the walk');
            assert.deepStrictEqual(report.leaked, ['OV_OAUTH_CLIENT_SECRET']);
        });
        await check(`the Markdown twin of every walked page (${form}), as the same five people: answered, no sentinel`, async () => {
            const report = await walkTwins(form);
            assert.deepStrictEqual(unread(report), []);
            assert.deepStrictEqual(report.leaked, []);
            // A real page of every listed kind really answered a twin, not a 404, so a leak there would be read.
            const answered = new Set();
            for (const [p, route] of pagePaths({ realOnly: form !== 'named' })) {
                const asked = askedFor(form, p);
                const c = report.cells.find((x) => x.identity === 'anonymous' && x.path.split('?')[0] === asked);
                assert.ok(c, `${asked} was asked`);
                if (c.status === 200) answered.add(route);
            }
            assert.deepStrictEqual(twinClasses().filter((route) => !answered.has(route)), [], 'every kind of twin answered one');
        });
    }

    await check('the fixed paths the walk cannot see, as the same five people: answered, no sentinel', async () => {
        // The shared walk lists routes; these are handed to it as routes of a forwarder to the real app.
        const unseen = express();
        const forward = (req, res, next) => capturedApp(req, res, next);
        unseen.get(UNSEEN, forward);
        unseen.use(forward);   // a probe its own route does not match still reaches the app, not this forwarder's 404
        const report = (await crawlRoutes(unseen, { ...options, fixtures: { query: options.fixtures.query }, writes: false })).assert();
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
