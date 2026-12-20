'use strict';
// The write half of the crawler, on its own: a write request that never reached the app is not coverage, and
// every write request carries the app's own Origin and the browser's same-site marker - as every person, with
// a broken body and with a well-formed one - so the routes that answer a browser differently are really reached.
// A person that is a bearer token is asked as the bearer it is (the helper's own input), so a service or an
// app is really itself and not a name signed in with a cookie.
const assert = require('assert');
const { crawlWrites, HIDDEN, BROKEN } = require('./security-crawl');

/** The app's own origin: the write half sends it, or the crawl refuses to run. */
const ORIGIN = 'https://openvibe.quest';
/** A body the parser refuses, and one the route itself has to answer. */
const WELL_FORMED = JSON.stringify({ title: 'x', body: 'x', visibility: 'public' });

/** An app with one route that has a parameter: the crawler needs its router stack. */
const APP = { _router: { stack: [{ route: { path: '/thing/:id', methods: { get: true, post: true } } }] } };

(async () => {
    const bodies = [BROKEN, WELL_FORMED];
    const routes = 1 + HIDDEN.write.length;      // the app's own write route and the hand-written inventory

    // A write request that never reached the app is not coverage.
    const dead = { get: async () => { throw new Error('the socket died before the answer'); } };
    const missed = await crawlWrites(dead, APP, () => ['x'], { anonymous: null, dev: 'D' }, {}, { bodies, origin: ORIGIN });
    assert.equal(missed.asked, routes * 2 * bodies.length, 'every request was asked');
    assert.equal(missed.answered, 0, 'none of them got an answer');
    assert.equal(missed.missed.length, missed.asked, 'every one of them is listed as missed');
    assert.equal(missed.outcomes.refused, missed.asked, 'and every one of them is counted as refused');

    // A write request that got an answer is coverage.
    const alive = { get: async () => ({ status: 200, text: 'ok', headers: {}, how: 'read' }) };
    const answered = await crawlWrites(alive, APP, () => ['x'], { anonymous: null, dev: 'D' }, {}, { bodies, origin: ORIGIN });
    assert.equal(answered.answered, answered.expected, 'every request got an answer');
    assert.deepStrictEqual(answered.missed, [], 'none of them is missed');

    // Every write request carries the app origin, as every person and with both bodies.
    const sent = [];
    const t = { get: async (path, o = {}) => { sent.push({ who: o.as ? 'author' : o.bearer ? 'bearer' : 'anonymous', body: o.body, origin: (o.headers || {}).origin, marker: (o.headers || {})['sec-fetch-site'] }); return { status: 200, text: 'ok', headers: {}, how: 'read' }; } };
    await crawlWrites(t, APP, () => ['x'], { anonymous: null, author: 'A' }, {}, { bodies, origin: ORIGIN });
    assert.equal(sent.length, routes * 2 * bodies.length, 'the write route and path and the inventory, as two people, with two bodies');
    for (const who of ['anonymous', 'bearer']) {
        for (const body of bodies) {
            const one = sent.find((s) => s.who === who && s.body === body);
            assert.ok(one, 'the request as ' + who + ' with ' + (body === BROKEN ? 'a broken' : 'a well-formed') + ' body was made');
            assert.equal(one.origin, ORIGIN, 'and it carries the app origin');
            // The same-site marker is what lets the write reach the route's own authorization.
            assert.equal(one.marker, 'same-origin', 'and it carries the browser same-site marker');
        }
    }
    // A bearer identity is the bearer it claims to be, not a person signed in with a cookie.
    assert.ok(sent.some((s) => s.who === 'bearer'), 'the bearer identity was asked as a bearer');

    // A write crawl without the app origin does not run at all.
    let thrown = null;
    try { await crawlWrites(alive, APP, () => ['x'], { anonymous: null }, {}, {}); } catch (e) { thrown = e; }
    assert.ok(thrown, 'the crawl refused to run without the origin');
    assert.ok(/origin/i.test(String(thrown.message)), 'and it says why');

    console.log('security-crawl-writes: the write half asks, counts and carries the origin and the same-site marker');
})().catch((e) => { process.stderr.write(String(e && e.stack || e) + '\n'); process.exit(1); });