'use strict';
/**
 * The service's own secrets never leave in a response, an event or a log line (roadmap WS-R task 5, the
 * internal-secret class). Its environment holds two: its Network OAuth client secret and the secret that
 * signs the events it takes in, both sentinels here. The walk is the shared one (openvibe-sdk/testing
 * crawlRoutes: every mounted route x method as every identity, outcomes and leaks counted there); this file
 * only gives it Quest's app, its people, real ids and the sentinels, plus the paths the walk cannot see: the
 * Markdown twin of every page it walked, in all three forms an agent asks for one, and a few fixed paths, each of
 * them as GET and HEAD (the shared walk asks a route only the methods it lists, and the agent layer answers HEAD
 * on its own branch), and a person really signing in, refreshing and signing out with the sentinel as the client
 * secret the mock Network takes.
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
// The same proof for HEAD: while `plantedHead` is on, every HEAD request the agent layer takes (the manifests and
// every twin) answers a header carrying a sentinel. Only a walk that really asks HEAD of the wrapped reads finds it.
let plantedHead = false;
const agentLayer = require('openvibe-shared/agent-layer');
const realMount = agentLayer.mount;
agentLayer.mount = (router, o) => {
    router.use((req, res, next) => {
        if (plantedHead && req.method === 'HEAD') res.setHeader('x-planted', SECRETS.OV_OAUTH_CLIENT_SECRET);
        next();
    });
    return realMount(router, o);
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
/** The methods a reader has for the wrapped reads (openvibe-shared agent-routing READ_METHODS). */
const READS = ['GET', 'HEAD'];
/** Every cell a walk asked, as "identity METHOD path". */
const cellsOf = (report) => report.cells.map((c) => `${c.identity} ${c.method} ${c.path}`).sort();
/** The cells a walk must ask, built from the addresses and people alone (not from what the walk listed). */
const expectedCells = (addresses, who) => [...new Set(addresses)].flatMap((a) => READS.flatMap((m) => Object.keys(who).map((i) => `${i} ${m} ${a}`))).sort();

/** Every cell that did not end in a read answer, or that a rate limit turned away before its route. */
const unread = (report) => report.cells.filter((c) => c.outcome !== 'answered' || c.status === 429).map((c) => `${c.identity} ${c.method} ${c.path} → ${c.outcome} ${c.status}`);

(async () => {
    // The guided daily is on, so the guided handlers are really reached instead of answering 404.
    // The mock Network takes the sentinel as Quest's client secret, so a sign-in, a refresh and a client-credentials
    // grant really succeed with it (with its default it refuses every one, and their success branches go unread).
    const t = await boot({ env: { ...SECRETS, QUEST_GUIDED_TODAY: 'on' }, network: { clientSecret: SECRETS.OV_OAUTH_CLIENT_SECRET } });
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
    // The walks after the route walk ask every /auth page path again, as GET and HEAD: the same people (anonymous
    // too, as a reader through the proxy) from a fresh address each walk, so the sign-in limit counts one walk.
    let nextAddress = 1;
    const fresh = (names = Object.keys(identities)) => Object.fromEntries(names.map((name) => {
        const base = identities[name] || {};
        return [name, { ...base, headers: { ...base.headers, 'x-forwarded-for': `10.9.1.${nextAddress++}` } }];
    }));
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
    const walkTwins = async (form, { only = null } = {}) => {
        const as = fresh(only || undefined);
        const twins = express();
        const forward = (req, res, next) => capturedApp(req, res, next);
        const paths = [...pagePaths({ realOnly: form !== 'named' || only !== null }).keys()];
        const addresses = form === 'named' ? paths.map((p) => twinUrl(p)) : paths;
        twins.get(addresses, forward);
        twins.head(addresses, forward);
        twins.use(forward);
        const report = (await crawlRoutes(twins, { ...options, identities: as, fixtures: TWIN_FORMS[form], writes: false })).assert();
        const asked = addresses.map((a) => (TWIN_FORMS[form].query ? `${a}?${TWIN_FORMS[form].query}` : a));
        assert.deepStrictEqual(cellsOf(report), expectedCells(asked, as), 'every twin address as GET and HEAD, as every person');
        return report;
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
            plantedHead = true;
            let report;
            try { report = await walkTwins(form, { only: ['anonymous'] }); } finally { planted = false; plantedHead = false; }
            const routeOf = new Map([...pagePaths()].map(([p, route]) => [askedFor(form, p), route]));
            // The body sentinel in a GET twin, the header sentinel in a HEAD one: each method is read on its own.
            for (const [method, where] of [['GET', 'body'], ['HEAD', 'headers']]) {
                const caught = new Set(report.cells.filter((c) => c.method === method && c.leakDetails.some((d) => d.where === where)).map((c) => routeOf.get(c.path.split('?')[0])));
                assert.deepStrictEqual(classes.filter((c) => !caught.has(c)), [], `every kind of twin was read by the walk as ${method}`);
            }
            assert.deepStrictEqual(report.leaked, ['OV_OAUTH_CLIENT_SECRET']);
        });
        await check(`the Markdown twin of every walked page (${form}), as the same five people: answered, no sentinel`, async () => {
            const report = await walkTwins(form);
            assert.deepStrictEqual(unread(report), []);
            assert.deepStrictEqual(report.leaked, []);
            // A real page of every listed kind really answered a twin, not a 404, so a leak there would be read.
            for (const method of READS) {
                const answered = new Set();
                for (const [p, route] of pagePaths({ realOnly: form !== 'named' })) {
                    const asked = askedFor(form, p);
                    const c = report.cells.find((x) => x.identity === 'anonymous' && x.method === method && x.path.split('?')[0] === asked);
                    assert.ok(c, `${method} ${asked} was asked`);
                    if (c.status === 200) answered.add(route);
                }
                assert.deepStrictEqual(twinClasses().filter((route) => !answered.has(route)), [], `every kind of twin answered one to ${method}`);
            }
        });
    }

    // The fixed paths, handed to the shared walk as GET and HEAD routes of a forwarder to the real app.
    const walkUnseen = async () => {
        const as = fresh();
        const unseen = express();
        const forward = (req, res, next) => capturedApp(req, res, next);
        unseen.get(UNSEEN, forward);
        unseen.head(UNSEEN, forward);
        unseen.use(forward);   // a probe its own route does not match still reaches the app, not this forwarder's 404
        const report = (await crawlRoutes(unseen, { ...options, identities: as, fixtures: { query: options.fixtures.query }, writes: false })).assert();
        assert.deepStrictEqual(cellsOf(report), expectedCells(UNSEEN.map((p) => `${p}?${options.fixtures.query}`), as), 'every fixed path as GET and HEAD, as every person');
        return report;
    };
    await check('the fixed paths the walk cannot see, as GET and HEAD, as the same five people: answered, no sentinel', async () => {
        const report = await walkUnseen();
        assert.deepStrictEqual(unread(report), []);
        assert.deepStrictEqual(report.leaked, []);
        for (const method of READS) {
            for (const route of ['/.well-known/agent.json', '/.well-known/mcp.json', '/.well-known/mcp']) {
                const c = report.cells.find((x) => x.identity === 'anonymous' && x.method === method && x.route === route);
                assert.strictEqual(c.status, 200, `the agent layer really answered ${method} ${route}`);
            }
        }
    });
    await check('the fixed-path walk reads HEAD: a header only HEAD of a manifest carries is found, as every person', async () => {
        plantedHead = true;
        let report;
        try { report = await walkUnseen(); } finally { plantedHead = false; }
        const caught = report.cells.filter((c) => c.leaks.length).map((c) => `${c.identity} ${c.method} ${c.route} ${c.leakDetails.map((d) => d.where)}`).sort();
        const manifests = ['/.well-known/agent.json', '/.well-known/mcp', '/.well-known/mcp.json'];
        assert.deepStrictEqual(caught, Object.keys(identities).flatMap((i) => manifests.map((m) => `${i} HEAD ${m} headers`)).sort());
    });

    // A person completing sign-in (the flow of test/auth-ops.test.js) through the shared walk, one step a walk,
    // so every response of it is read whole, headers and cookies included. The code exchange, the refresh and the
    // sign-out each send the client secret to the Network. While `plantedFlow` is on, a response that really
    // issues a session (a non-empty ov_token cookie) also carries a header with the sentinel.
    const kim = t.network.addUser('kim');
    let plantedFlow = false;
    const cookiesOf = (sent) => [].concat(sent.headers['set-cookie'] || []).map((c) => c.split(';')[0]).filter((c) => !/=$/.test(c)).join('; ');
    const flowStep = async (method, route, { query, cookie } = {}) => {
        const seen = [];
        const step = express();
        step[method.toLowerCase()](route, (req, res, next) => {
            res.on('finish', () => seen.push({ status: res.statusCode, headers: res.getHeaders() }));
            const writeHead = res.writeHead;
            res.writeHead = function (...a) {
                if (plantedFlow && /^ov_token=[^;]/m.test([].concat(res.getHeader('set-cookie') || []).join('\n'))) res.setHeader('x-planted', SECRETS.OV_OAUTH_CLIENT_SECRET);
                return writeHead.apply(this, a);
            };
            capturedApp(req, res, next);
        });
        const report = (await crawlRoutes(step, { identities: { kim: { cookie, headers: at(6) } }, fixtures: { query }, secrets: SECRETS, writes: { origin: ORIGIN }, timeoutMs: 10000 })).assert();
        assert.deepStrictEqual(cellsOf(report), [`kim ${method} ${query ? `${route}?${query}` : route}`]);
        assert.strictEqual(seen.length, 1, `${method} ${route} reached the app`);
        return { cell: report.cells[0], leaked: report.leaked, sent: seen[0] };
    };
    const signIn = async () => {
        const login = await flowStep('GET', '/auth/login', { query: 'next=%2Fupdates' });
        assert.strictEqual(login.cell.status, 302);
        assert.deepStrictEqual(login.leaked, []);
        const loc = new URL(login.sent.headers.location);
        const code = t.network.issueCode(kim, loc.searchParams.get('code_challenge'));
        return flowStep('GET', '/auth/callback', { query: `code=${code}&state=${loc.searchParams.get('state')}`, cookie: cookiesOf(login.sent) });
    };
    await check('a person completing sign-in, refreshing and signing out: every response, headers included, carries no sentinel', async () => {
        const callback = await signIn();
        assert.strictEqual(callback.cell.status, 302);
        assert.strictEqual(callback.sent.headers.location, '/updates', 'the code was exchanged with the sentinel secret (not the retry branch)');
        const session = cookiesOf(callback.sent);
        assert.match(session, /(?:^|; )ov_token=[^;]+/, 'a session was issued');
        assert.match(session, /(?:^|; )ov_refresh=[^;]+/);
        assert.deepStrictEqual(callback.leaked, []);
        const me = await flowStep('GET', '/auth/me', { cookie: session });
        assert.strictEqual(me.cell.status, 200);
        assert.deepStrictEqual(me.leaked, []);
        const refreshed = await flowStep('POST', '/auth/refresh', { cookie: session });
        assert.strictEqual(refreshed.cell.status, 200, 'the refresh token was rotated with the sentinel secret');
        assert.match(cookiesOf(refreshed.sent), /(?:^|; )ov_refresh=[^;]+/);
        assert.deepStrictEqual(refreshed.leaked, []);
        const out = await flowStep('POST', '/auth/logout', { cookie: cookiesOf(refreshed.sent) });
        assert.strictEqual(out.cell.status, 303);
        assert.deepStrictEqual(out.leaked, []);
        const grants = t.network.tokenRequests.filter((r) => r.client_id === 'quest').map((r) => r.grant_type);
        assert.ok(grants.includes('authorization_code') && grants.includes('refresh_token'), 'both grants reached the Network');
    });
    await check('the sign-in walk reads every header of a completed sign-in: a sentinel planted beside the session cookie is found', async () => {
        plantedFlow = true;
        let callback;
        try { callback = await signIn(); } finally { plantedFlow = false; }
        assert.deepStrictEqual(callback.leaked, ['OV_OAUTH_CLIENT_SECRET']);
        assert.deepStrictEqual(callback.cell.leakDetails, [{ name: 'OV_OAUTH_CLIENT_SECRET', where: 'headers' }]);
    });

    await check('the database and the captured log lines carry no sentinel', async () => {
        const text = await t.dbDump() + t.logs();
        for (const [k, v] of Object.entries(SECRETS)) assert.ok(!text.includes(v), `${k} in the database or the logs`);
    });

    await t.close();
    done();
})().catch((e) => { console.error(e); process.exit(1); });
