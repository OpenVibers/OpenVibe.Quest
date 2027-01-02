'use strict';
// The home's fold leans on two shapes openvibe-shared prints: the shell's own head line (layout.js FOLD_FIRST) and the
// `<section ` that opens showcase.network, which pages.js marks as the fold's one block. Both hooks were plain string
// replaces: when a Shared release printed a different shape the replace found nothing, the fold quietly stopped applying
// and a slow phone paid again for the network's 60 site cards, with nothing said anywhere. Each hook now refuses to be
// silent. Here both shapes are changed under the running site: the home must fail with a message naming the mark and
// never serve itself unfolded, a page that does not fold must still render, and the shapes back give the folded home.
//   node test/fold-hook-shape-change-is-not-silent.test.js
const assert = require('node:assert/strict');
const showcase = require('openvibe-shared/showcase');
const shell = require('openvibe-shared/shell');
const { FOLD_FIRST } = require('../server/render/layout');
const { boot, check, done } = require('./helpers/boot');

const LINE = `<script src="${FOLD_FIRST}"></script>`;
const BLOCK = '<section data-ov-fold="network" class="sc-sec sc-network sc-onenet"';
const headOf = (page) => page.slice(0, page.indexOf('</head>'));

(async () => {
    const t = await boot();
    const realNetwork = showcase.network;
    const realPage = shell.page;
    // What openvibe-shared might print instead: the network section as a <div>, and a page without the fold's head line.
    const otherNetwork = (o) => realNetwork(o).replace(/^<section /, '<div ').replace(/<\/section>$/, '</div>');
    const pageWithoutLine = (o) => realPage(o).split(LINE).join('');
    // The home under a changed shape: its answer and what the site logged while answering.
    const homeUnder = async (change) => {
        const before = t.logs().length;
        try { change(); return { r: await t.get('/'), logged: t.logs().slice(before) }; } finally { showcase.network = realNetwork; shell.page = realPage; }
    };

    await check('today\'s shapes: the shell prints the head line once, in <head>, and the network section is the fold\'s block', async () => {
        const r = await t.get('/');
        assert.equal(r.status, 200);
        assert.ok(FOLD_FIRST, 'the pinned openvibe-shared has ov-fold-first.js');
        assert.ok(headOf(r.text).includes(LINE), 'the head line is in <head>');
        assert.equal(r.text.split(LINE).length - 1, 1, 'the head line once');
        assert.ok(r.text.includes(BLOCK), 'the network section is marked as the fold\'s block');
    });

    await check('a showcase.network that no longer opens with <section stops the home with a message, never serves it unfolded', async () => {
        const { r, logged } = await homeUnder(() => { showcase.network = otherNetwork; });
        assert.equal(r.status, 500, `the home answered ${r.status} with the network section unmarked`);
        assert.ok(!r.text.includes('sc-onenet'), 'no unfolded network section reached the reader');
        assert.match(logged, /showcase/, `the log does not name openvibe-shared/showcase: ${logged}`);
        assert.match(logged, /section/, `the log does not name the mark that is gone: ${logged}`);
    });

    await check('a shell.page without the fold head line stops the home, and only a page that folds', async () => {
        const { r, logged } = await homeUnder(() => { shell.page = pageWithoutLine; });
        assert.equal(r.status, 500, `the home answered ${r.status} without the fold's head line`);
        assert.match(logged, /shell/, `the log does not name openvibe-shared/shell: ${logged}`);
        assert.match(logged, /head line/, `the log does not name the mark that is gone: ${logged}`);
        try {
            shell.page = pageWithoutLine;
            const other = await t.get('/updates');
            assert.equal(other.status, 200, 'a page that does not ask to fold renders with or without the head line');
            assert.ok(!other.text.includes('data-ov-fold-root="'), 'no other page became a fold root');
        } finally { shell.page = realPage; }
    });

    await check('with the shapes back the home folds again, nothing latched', async () => {
        const r = await t.get('/');
        assert.equal(r.status, 200);
        assert.ok(headOf(r.text).includes(LINE) && r.text.split(LINE).length - 1 === 1, 'the head line is back, once');
        assert.ok(r.text.includes(BLOCK), 'the network section is marked again');
    });

    await t.close();
    done();
})().catch((e) => { console.error(e); process.exit(1); });
