'use strict';
/**
 * The service's own secrets never leave in a response, an event or a log line (roadmap WS-R task 5, the
 * internal-secret class). Its environment holds two: its Network OAuth client secret and the secret that
 * signs the events it takes in, both sentinels here. Every route the booted app has (listed from Express's
 * router stack, and the routes that walk cannot see - the agent/MCP discovery, the Markdown twins and the
 * sign-out wildcard - written by hand) is requested as anonymous, a signed-in person, a Network admin, an
 * app with a capability and a service with one, with real and nonsense ids, plus the sign-in callback with a
 * forged code, unknown paths and every write route with a broken body. No body or header may carry a
 * sentinel, nor may the database or the captured log lines.
 *
 *   node test/security-secrets.test.js
 */
const assert = require('assert');
const crypto = require('crypto');
const { ids, serviceAuth } = require('openvibe-contracts');
const appModule = require('../server/app');
let capturedApp = null;
const realCreate = appModule.createApp;
appModule.createApp = async (...a) => { const built = await realCreate(...a); capturedApp = built.app; return built; };
const { boot, check, done } = require('./helpers/boot');
const { crawlWrites, getPaths, crawl, listRoutes, expand, hiddenPaths } = require('./security-crawl');

const SECRETS = {
    OV_OAUTH_CLIENT_SECRET: 'sentinel-not-a-secret-oauth-client',
    // The events secret has to be long enough for the consumer to take it (32 characters or more), or the
    // route answers 503 and the events it takes in are never really checked.
    QUEST_EVENTS_SECRET: 'sentinel-not-a-secret-quest-events-secret-0001',
};

/** The app's own origin: the write half sends it, or the crawl refuses to run. */
const ORIGIN = 'https://openvibe.quest';

(async () => {
    // The guided daily is on, so the guided handlers are really reached instead of answering 404.
    const t = await boot({ env: { ...SECRETS, QUEST_GUIDED_TODAY: 'on' } });
    const dev = t.network.addUser('dev');
    const staff = t.network.addUser('root', { role: 'admin' });
    const now = Math.floor(Date.now() / 1000);
    const ULID = () => ids.newId('user').slice(4);
    // An app that is really authorized: its own token, with the capabilities the app-only routes ask for.
    const project = `prj_${ULID()}`;
    const appToken = serviceAuth.signServiceToken({ iss: t.network.url, sub: `app:app_${ULID()}`, actor_type: 'app', aud: ['openvibe.quest'], cap: ['quest.app_quest.manage', 'quest.steps.contribute'], ns: [project], project_id: project, env: 'production', iat: now, exp: now + 300, jti: `tok_${crypto.randomBytes(8).toString('hex')}` }, t.network.privatePem);
    // A service that may review a step type: that route asks for a service token with the capability.
    const serviceToken = serviceAuth.signServiceToken({ iss: t.network.url, sub: 'svc:quest', actor_type: 'service', aud: ['openvibe.quest'], cap: ['quest.steps.review'], iat: now, exp: now + 300, jti: `tok_${crypto.randomBytes(8).toString('hex')}` }, t.network.privatePem);
    // Every person the matrix is asked as: a bearer token is the identity it claims to be (the helper's
    // own `bearer` input), not a cookie signed in as a name.
    const people = { anonymous: null, dev, staff, app: appToken, service: serviceToken };

    await check('every GET route, as five people, with real and nonsense ids: no sentinel', async () => {
        const nonsense = ['nope', "'\"<x>", 'x'.repeat(300)];
        // Real ids: a series id, a quest id and a step id the catalogue really knows.
        const values = (name) => (name === 'id' ? ['live-setup', 'go-live', ...nonsense] : name === 'slug' ? ['live-setup', ...nonsense] : name === 'subject' ? [dev.subject, staff.subject] : name === 'date' ? ['2026-11-08', ...nonsense] : ['live-setup', ...nonsense]);
        const extra = ['/api/health', '/api/ready', '/metrics', '/release.json', '/auth/callback?code=forged&state=forged', '/callback?code=forged&state=forged', '/api/nope', '/nope', '/.env', '/api/%'];
        const query = 'q=x&code=forged&state=forged&next=%2F';
        const paths = getPaths(capturedApp, values, { query, extra });
        // The list is checked against the walk plus the hand-written inventory plus the probes, not against
        // the walker's own list: the walk drops the routes it cannot see, and a count that repeats the
        // omission proves nothing.
        const expected = new Set();
        for (const r of listRoutes(capturedApp)) {
            if (!r.methods.includes('get') && !r.methods.includes('_all')) continue;
            for (const p of expand(r.path, values)) { expected.add(p); expected.add(p + '?' + query); }
        }
        for (const p of hiddenPaths(values).get) expected.add(p);   // the inventory is asked as it is written
        for (const p of extra) expected.add(p);
        assert.deepStrictEqual(new Set(paths), expected, 'every route is in the list (the walk, the hand-written inventory and the probes)');
        const r = await crawl(t, paths, people, () => SECRETS);
        const matrix = paths.length * Object.keys(people).length;
        assert.equal(r.asked, matrix, "every path was asked as every person (" + r.asked + " of " + matrix + ")");
        assert.equal(r.answered, matrix, "every request got a response that could be read (" + r.answered + " of " + matrix + ")");
        assert.deepStrictEqual(r.missed, [], "every request reached the app and its answer could be read: " + r.missed.join(", "));
        process.stdout.write("  " + matrix + " requests: " + paths.length + " paths as " + Object.keys(people).length + " people\n");
        assert.ok(r.answered >= paths.length * 2, `${r.answered} answers`);
        assert.deepStrictEqual(r.found, []);
    });

    await check('every write route with a broken body, as every person: no sentinel', async () => {
        const bodies = ['{"broken": ', JSON.stringify({ id: 'live-setup', title: 'A title', topic: 'live.channel.started', site: 'openvibe.live', link: 'https://openvibe.live/' })];
        const values = (name) => (name === 'id' ? ['live-setup', 'go-live'] : name === 'slug' ? ['live-setup'] : name === 'subject' ? [dev.subject, staff.subject] : name === 'date' ? ['2026-11-08'] : ['live-setup']);
        const r = await crawlWrites(t, capturedApp, values, people, SECRETS, { bodies, origin: ORIGIN });
        // The matrix is counted against the walk plus the hand-written inventory, as every person and with
        // every body: the write half used to repeat the walk's own omissions.
        const walked = listRoutes(capturedApp).filter((r2) => r2.methods.some((m) => ['post', 'put', 'patch', 'delete'].includes(m))).reduce((n, r2) => n + expand(r2.path, values).length, 0);
        const hidden = hiddenPaths(values).write.length;
        assert.equal(r.expected, (walked + hidden) * Object.keys(people).length * bodies.length, "every write route and path is in the matrix (the walk's " + walked + " and the hand-written " + hidden + ", as every person, with every body)");
        assert.equal(r.asked, r.expected, "every write route and path was asked as every person (" + r.asked + " of " + r.expected + ")");
        assert.equal(r.answered, r.expected, "every write request got a response that could be read (" + r.answered + " of " + r.expected + ")");
        assert.deepStrictEqual(r.missed, [], "every write request reached the app and its answer could be read: " + r.missed.join(", "));
        assert.deepStrictEqual(r.outcomes, { read: r.asked, refused: 0, timeout: 0, unreadable: 0 }, 'every write request was answered and its body read');
        process.stdout.write("  " + r.asked + " write requests: " + (walked + hidden) + " write routes and paths as " + Object.keys(people).length + " people with " + bodies.length + " bodies\n");
        assert.deepStrictEqual(r.found, []);
    });

    await check('a well-formed write reaches the route\'s own authorization, not the parser or the guard', async () => {
        // The app-only route: an app with the capability gets the handler's own answer, a person without
        // the app identity gets the guard's, and a service without the capability gets the capability's.
        let res = await t.get('/api/v1/step-types', { method: 'POST', bearer: appToken, json: { topic: 'live.channel.started', site: 'openvibe.live', link: 'https://openvibe.live/' }, headers: { origin: ORIGIN } });
        assert.strictEqual(res.status, 422, res.text);
        assert.strictEqual(res.json().code, 'quest.invalid_step_type', 'the handler answered, not the guard');
        res = await t.get('/api/v1/step-types', { method: 'POST', as: dev, json: { topic: 'live.channel.started' }, headers: { origin: ORIGIN } });
        assert.strictEqual(res.status, 403, res.text);
        assert.strictEqual(res.json().code, 'quest.app_only', 'a person does not define an app\'s quests');
        res = await t.get('/api/v1/app-quests', { bearer: appToken });
        assert.strictEqual(res.status, 200, res.text);
        assert.strictEqual(res.json().project_id, project, 'the app reads its own quests');
        assert.deepStrictEqual(res.json().quests, [], 'the crawl really wrote no app quest');
        res = await t.get('/api/v1/step-types/live-setup/review', { method: 'POST', bearer: serviceToken, json: { status: 'approved' }, headers: { origin: ORIGIN } });
        assert.strictEqual(res.status, 404, res.text);
        assert.strictEqual(res.json().code, 'quest.step_type_not_found', 'the service reached the reviewer');
    });

    await check('the guided daily is really there (the flag is on, so the handler answers)', async () => {
        const res = await t.get('/api/v1/quests/today', { as: dev });
        assert.strictEqual(res.status, 200, res.text);
        assert.ok(Array.isArray(res.json().steps) && res.json().steps.length, 'the guided quest has steps');
        assert.ok(!res.text.includes(SECRETS.QUEST_EVENTS_SECRET), 'no sentinel in the guided quest');
    });

    await check('a sign-in really exchanges its code (the client secret the Network accepts)', async () => {
        const s = await boot({ env: { OV_OAUTH_CLIENT_SECRET: 'quest-secret' } });
        try {
            const person = s.network.addUser('dev');
            const login = await s.get('/auth/login', { headers: { accept: 'text/html' } });
            assert.strictEqual(login.status, 302, login.text);
            const url = new URL(login.headers.get('location'));
            const code = s.network.issueCode(person, url.searchParams.get('code_challenge'));
            const cookie = (login.headers.getSetCookie ? login.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
            const back = await s.get('/auth/callback?code=' + encodeURIComponent(code) + '&state=' + encodeURIComponent(url.searchParams.get('state')), { cookie });
            assert.strictEqual(back.status, 302, back.text);
            const grants = s.network.tokenRequests.filter((x) => x.grant_type === 'authorization_code');
            assert.strictEqual(grants.length, 1, 'the code really was exchanged');
            assert.ok(!(back.headers.getSetCookie ? back.headers.getSetCookie() : []).join(' ').includes('quest-secret'), 'the client secret is not in the answer');
        } finally { await s.close(); }
    });

    await check('the database and the captured log lines carry no sentinel', async () => {
        const text = await t.dbDump() + t.logs();
        for (const [k, v] of Object.entries(SECRETS)) assert.ok(!text.includes(v), `${k} in the database or the logs`);
    });

    await t.close();
    done();
})().catch((e) => { console.error(e); process.exit(1); });