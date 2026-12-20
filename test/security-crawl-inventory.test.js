'use strict';
/**
 * The routes the router-stack walk cannot see, written by hand: the agent/MCP discovery documents, the
 * Markdown twins and the sign-out wildcard's other write methods. They are mounted behind a middleware, or
 * registered for every method, so the walk that lists every route of the app never asks them - and a count
 * that cannot see a case is not coverage. This file asserts the inventory on its own, with a list of its own:
 * every path in it is really served by the app, the walk really does not see it, and the crawler's own path
 * lists do.
 *
 *   node test/security-crawl-inventory.test.js
 */
const assert = require('assert');
const appModule = require('../server/app');
let capturedApp = null;
const realCreate = appModule.createApp;
appModule.createApp = async (...a) => { const built = await realCreate(...a); capturedApp = built.app; return built; };
const { boot } = require('./helpers/boot');
const { expand, getPaths, writePaths, listRoutes, HIDDEN } = require('./security-crawl');

/** The routes the walk cannot see, written by hand here: this list is the check. */
const GET_ROUTES = [
    '/.well-known/agent.json',
    '/.well-known/mcp.json',
    '/.well-known/mcp',
    '/index.md',
    '/updates.md',
    '/quests.md',
];
const WRITE_ROUTES = [
    { method: 'put', path: '/auth/logout' },
    { method: 'patch', path: '/auth/logout' },
    { method: 'delete', path: '/auth/logout' },
];

/** The answer as JSON, when it is JSON. */
const jsonOf = (res) => { try { return res.json(); } catch { return null; } };

(async () => {
    const t = await boot();
    try {
        const values = () => ['live-setup'];

        // The crawl asks every one of them: the walk cannot see them, so the inventory is what asks.
        const getList = getPaths(capturedApp, values);
        for (const r of GET_ROUTES) for (const p of expand(r, values)) assert.ok(getList.includes(p), 'the crawl asks ' + p);
        const writeList = writePaths(capturedApp, values);
        for (const r of WRITE_ROUTES) for (const p of expand(r.path, values)) {
            assert.ok(writeList.some((w) => w.method === r.method && w.path === p), 'the crawl asks ' + r.method + ' ' + p);
        }
        // The crawler carries the same list: the two do not drift.
        assert.deepStrictEqual(HIDDEN && HIDDEN.get, GET_ROUTES, 'the crawler carries the same GET list');
        assert.deepStrictEqual(HIDDEN && HIDDEN.write, WRITE_ROUTES, 'and the same write list');

        // The walk really does not see them: that is why they are written by hand. The sign-out wildcard is
        // the one the walk sees partly - it knows the path, not the other methods it answers.
        const walked = new Set(listRoutes(capturedApp).map((r) => r.path));
        const walkedMethods = new Set(listRoutes(capturedApp).map((r) => r.methods.join(',') + ' ' + r.path));
        for (const r of GET_ROUTES) assert.ok(!walked.has(r), 'the walk does not see ' + r);
        for (const r of WRITE_ROUTES) assert.ok(!walkedMethods.has(r.method + ' ' + r.path), 'the walk does not see ' + r.method + ' ' + r.path);

        // Every one of them is really served: the app answers it, and the answer is not its 404.
        for (const r of GET_ROUTES) for (const p of expand(r, values)) {
            const res = await t.get(p);
            assert.ok(res.status, p + ' got no answer');
            assert.equal(res.how, 'read', p + ' got an answer that could be read');
            assert.ok(!/No page here/.test(res.text), p + ' is a miss');
            assert.ok(!(jsonOf(res) && jsonOf(res).code === 'route.not_found'), p + ' is a miss');
        }
        for (const r of WRITE_ROUTES) for (const p of expand(r.path, values)) {
            const res = await t.get(p, { method: r.method.toUpperCase(), body: '{"broken": ', headers: { 'content-type': 'application/json', origin: 'https://openvibe.quest' } });
            assert.ok(res.status, r.method + ' ' + p + ' got no answer');
            assert.ok(!/No page here/.test(res.text), r.method + ' ' + p + ' is a miss');
        }

        console.log('security-crawl-inventory: ' + GET_ROUTES.length + ' GET routes and ' + WRITE_ROUTES.length + ' write routes are served, and the walk cannot see them');
    } finally {
        await t.close();
    }
})().catch((e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); });