'use strict';
// Size budgets for openvibe.quest's home page (roadmap WS-T task 1, openvibe-shared/perf-budget): the
// server as it runs (a fresh database), measured without a browser. Budgets sit about 10% above the
// 2026-10-08 measurement (see below); raising one is a decision to state in the commit.
//   node test/perf-budget.test.js
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { measure, check, format } = require('openvibe-shared/perf-budget');

// Budgets are set from the numbers measured on 2026-10-08 (the real ones, fresh database), rounded up with about 10%
// headroom; file counts are the measured counts and external files stay at 0.
const BUDGETS = {
    // Raised 2026-10-08 with the product: the home page now carries the quest catalog (12 quests, grouped by
    // site, each with its reward) and the list of the events Quest counts. Measured 34.0 KB raw / 7.7 KB brotli.
    // Raised 2026-10-12 with openvibe-shared 4.1.3: the head reserves the navbar's 52px (120 bytes). Measured 37.6 KB raw.
    // Raised 2026-10-15: five more quests (Blog, Deals, Run, Inventory) and their events on the home page. Measured 43 KB raw.
    // Raised 2026-10-22 with the rich home: figures under the hero, the most-earned badges, each card's "earned by",
    // the badges nobody holds yet, the sites Quest follows, a FAQ and the quests as ItemList + FAQPage JSON-LD.
    // Measured 54.3 KB raw / 10.6 KB brotli on a fresh database.
    // Shared 4.205.0 on main measures 89.9 KB raw; 89.5 KB came from Shared 4.202.0.
    // The Meme quest and its site add 0.3 KB to the home page; measured 90.2 KB raw.
    htmlRawKB: 124, // 124 the view count on every card (2026-12-26: measured 123.1, raised from 120.5); 120.5 openvibe-shared v4.531.0 (2026-12-26: measured 120.1, raised by pin-bump from 119); 119 openvibe-sdk v0.246.0 (2026-12-25: measured 118.6, raised by pin-bump from 118.5); 118.5 openvibe-shared v4.494.0 (2026-12-23: measured 118.5, raised by pin-bump from 117.5); 117.5 openvibe-shared v4.479.0 (2026-12-21: measured 117.1, raised by pin-bump from 114.5); 114.5 openvibe-shared v4.464.0 (2026-12-17: measured 114.0 in CI); 114 the Real viewers quest line (2026-12-16: measured 113.8 in CI); 112.5 (2026-12-16: measured 112.1 in CI with the progress-track rules, UI note #1321); 112 openvibe-shared v4.422.0 (2026-12-13: measured 112, raised by pin-bump from 109); 109 openvibe-shared v4.405.0 (2026-12-11: measured 108.8, raised by pin-bump from 108); 108 openvibe-shared v4.350.0 (2026-11-29: measured 107.6, raised by pin-bump from 107.5); 107.5 openvibe-shared v4.336.0 (2026-11-21: measured 107.3, raised by pin-bump from 106.5); 106.5 openvibe-shared v4.291.0 (2026-11-17: measured 106.4, raised by pin-bump from 100); 100: measured 99.8 with today's quest's progress bar and words (2026-11-16); 99.5 openvibe-shared v4.256.0 (2026-11-14: measured 99.2, raised by pin-bump from 91); 91 openvibe-shared v4.227.0 (2026-11-12: measured 90.6, raised by pin-bump from 90.5); 89.5 openvibe-shared v4.202.0 (2026-11-11: measured 89.5, raised by pin-bump from 87); 87: measured 86.5 with openvibe-shared 4.190.0 (2026-11-10: the site name's dropdown, the footer's online strip, the balances pill); 83.2 with the daily quest as a card of three rows and its glyphs drawn inline (2026-11-10); before: 82.6 with the daily quest hero (2026-11-09); 81.3 with openvibe-shared 4.93.2: content labels, glyph fallback, footer counts (2026-11-01); 80.6 with 2026-11-01: the hero orbit (15 sites, inline icons) (2026-11-01); 58.6 the home a taste and a door (2026-10-29): rails of kit cards and folds instead of every quest card and the sites list; 67.5 the hero's and the numbers' icons (inline ring icons, 2026-10-28); 61.2 openvibe-shared 4.15 footer: the compact footer opens into the whole one, and the pulse line; measured 54.3 (the home page: hero, figures, badges, features, the quests, sites, FAQ, cta, JSON-LD)
    htmlBrotliKB: 19.5, // 19.5 the view count on every card (2026-12-26: measured 19.2, raised from 19); 19 openvibe-shared v4.494.0 (2026-12-23: measured 18.6, raised by pin-bump from 18.5); 18.5 openvibe-shared v4.479.0 (2026-12-21: measured 18.4, raised by pin-bump from 18.2); 18.2 openvibe-shared v4.464.0 (2026-12-17: measured 18.1 in CI); 18 openvibe-shared v4.422.0 (2026-12-13: measured 17.8, raised by pin-bump from 17.7); 17.7: measured 17.6 with the zero-coin quest badge (2026-11-11); 17.5 openvibe-shared v4.202.0 (2026-11-11: measured 17.5, raised by pin-bump from 17); 17: measured 16.9 with openvibe-shared 4.190.0 (2026-11-10: the site name's dropdown, the footer's online strip, the balances pill); 16.8: measured 16.3 with openvibe-shared 4.163.0, plus room for 4.162.0–4.163.0, 2026-11-09
    jsFiles: 7, // 7 openvibe-shared v4.583.0 (2026-12-30: measured 7; the pin-bump's 8 counted the fold's head line twice, once from the shell and once from layout.js, which no longer adds it); 7 the fold's head line (2026-12-29: measured 7, openvibe-shared ov-fold-first.js, 3.6 KB raw / 1.6 KB brotli: the network's site cards are drawn when near, blocked time on a slow phone 1.1-1.4 s → 0.4-0.5 s); 6 openvibe-shared v4.576.0 (2026-12-29: measured 6, raised by pin-bump from 5); 5 (theme-loader, web-runtime, navbar, footer, boost: openvibe-shared/shell)
    jsRawKB: 394.5, // 394.5: measured 394.1 with openvibe-shared 4.197.0 (2026-11-10: the menu's row of places, the You tab's row, the Sign in mark, the tooltip); 393: measured 392.5 with openvibe-shared 4.190.0 (2026-11-10: the site name's dropdown, the footer's online strip, the balances pill); 376.7: measured 368.7 with openvibe-shared 4.163.0, plus room for 4.162.0–4.163.0, 2026-11-09
    jsBrotliKB: 94, // 94: measured 93.7 KB brotli with openvibe-shared 4.190.0 (2026-11-10: the site name's dropdown, the footer's online strip, the balances pill); 89.8: measured 89.7 KB brotli with openvibe-shared 4.186.0 (2026-11-10: the mark's Working and Thinking states, the Dock and the menu as one sheet, bare controls styled by the loader); 89.5: measured 87.5 with openvibe-shared 4.163.0, plus room for 4.162.0–4.163.0, 2026-11-09
    cssFiles: 7, // 7 openvibe-shared v4.576.0 (2026-12-29: measured 7, raised by pin-bump from 5); 5 openvibe-shared v4.547.0 (2026-12-27: measured 5, raised by pin-bump from 4); 4 (2026-10-29: + /shared/kit.css and /shared/room.css, the kit's numbers, filters, folds, cards and rails); 2 (app.css + the cached /shared/showcase.css)
    cssRawKB: 205, // 205 openvibe-shared v4.604.0 (2027-01-02: measured 204.6, raised by pin-bump from 204.5); 204.5 openvibe-shared v4.600.0 (2027-01-01: measured 204.3, raised by pin-bump from 203.5); 203.5 openvibe-shared v4.583.0 (2026-12-30: measured 203.3, raised by pin-bump from 203); 203 the folded network block's first-visit places (2026-12-29: measured 202.9, raised from 202.5); 202.5 openvibe-shared v4.576.0 (2026-12-29: measured 202.4, raised by pin-bump from 193.5); 193.5 openvibe-shared v4.567.0 (2026-12-29: measured 193.2, raised by pin-bump from 193); 193 openvibe-shared v4.561.0 (2026-12-28: measured 192.6, raised by pin-bump from 192.5); 192.5 openvibe-shared v4.559.0 (2026-12-28: measured 192.3, raised by pin-bump from 190.5); 190.5 openvibe-shared v4.556.0 (2026-12-28: measured 190.5, raised by pin-bump from 190); 190 openvibe-shared v4.549.0 (2026-12-27: measured 190, raised by pin-bump from 189); 189 openvibe-shared v4.547.0 (2026-12-27: measured 189, raised by pin-bump from 163); 163 the view count on every card (2026-12-26: measured 162.4, raised from 162); 162 (2026-12-24: measured 161.5 with openvibe-shared v4.515.0 plus a skipped step's muted, struck-through row, PR #528); 161.5 openvibe-shared v4.515.0 (2026-12-24: measured 161.3, raised by pin-bump from 160.5); 160.5 openvibe-shared v4.476.0 (2026-12-20: measured 160.3, raised by pin-bump from 158); 158 openvibe-shared v4.459.0 (2026-12-17: measured 157.6, raised by pin-bump from 157.5); 157.5 (2026-12-16: measured 157.2 with a finished step's check, UI note #1268); 157 (2026-12-16: measured 156.7, softer status pills, from 156.5); 156.5 openvibe-shared v4.444.0 (2026-12-16: measured 156.4, raised by pin-bump from 156); 156 (2026-12-16: measured 155.7, the progress bars' track and fill, UI note #1321); 155 openvibe-shared v4.434.0 (2026-12-14: measured 154.8, raised by pin-bump from 150); 150 openvibe-shared v4.388.0 (2026-12-10: measured 149.7, raised by pin-bump from 149.5); 149.5 openvibe-shared v4.386.0 (2026-12-09: measured 149.4, raised by pin-bump from 149); 149 openvibe-shared v4.378.0 (2026-12-09: measured 148.6, raised by pin-bump from 148.5); 148.5 openvibe-shared v4.366.1 (2026-12-06: measured 148.1, raised by pin-bump from 146); 146 openvibe-shared v4.350.0 (2026-11-29: measured 145.9, raised by pin-bump from 145.5); 145.5 openvibe-shared v4.345.0 (2026-11-28: measured 145.5, raised by pin-bump from 145); 145 openvibe-shared v4.291.0 (2026-11-17: measured 144.6, raised by pin-bump from 137.5); 137.5 openvibe-shared v4.285.0 (2026-11-16: measured 137.3, raised by pin-bump from 136); 136 openvibe-shared v4.284.0 (2026-11-16: measured 136, raised by pin-bump from 133.6); 133.6: measured 133.3 with the progress bar's segments (2026-11-16); 133 openvibe-shared v4.259.0 (2026-11-15: measured 132.6, raised by pin-bump from 132.5); 132.5 openvibe-shared v4.256.0 (2026-11-14: measured 132.5, raised by pin-bump from 131.5); 131.5 openvibe-shared v4.249.0 (2026-11-14: measured 131.2, raised by pin-bump from 129.5); 129.5 openvibe-shared v4.248.0 (2026-11-14: measured 129.2, raised by pin-bump from 127.3); 127.0 with the catalog's phone cards (2026-11-10); before: 125.9 with the daily card and the phone folds (2026-11-10); before: 122.2: measured 117.2 with openvibe-shared 4.163.0, plus room for 4.162.0–4.163.0,
    cssBrotliKB: 38.5, // 38.5 openvibe-shared v4.600.0 (2027-01-01: measured 38.1, raised by pin-bump from 38); 38 openvibe-shared v4.576.0 (2026-12-29: measured 37.7, raised by pin-bump from 35.5); 35.5 openvibe-shared v4.556.0 (2026-12-28: measured 35.2, raised by pin-bump from 35); 35 openvibe-shared v4.547.0 (2026-12-27: measured 34.8, raised by pin-bump from 30); 30 openvibe-shared v4.476.0 (2026-12-20: measured 29.6, raised by pin-bump from 29.5); 29.5 openvibe-shared v4.444.0 (2026-12-16: measured 29.1, raised by pin-bump from 29); 29 openvibe-shared v4.434.0 (2026-12-14: measured 28.8, raised by pin-bump from 28.5); 28.5 openvibe-shared v4.386.0 (2026-12-09: measured 28.1, raised by pin-bump from 28.0); 28.0: measured 27.7 with openvibe-shared 4.197.0 (2026-11-10: the menu's row of places, the You tab's row, the Sign in mark, the tooltip); 27.6: measured 27.4 with the catalog's phone cards (2026-11-10); before: 27.1 with the daily card and the phone folds (2026-11-10); before: 26.6: measured 25.4 with openvibe-shared 4.163.0, plus room for 4.162.0–4.163.0, 20
    externalFiles: 0,   // 0
};

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

(async () => {
    // A database of its own (not the shared dev PGlite in data/pglite, and not whatever the caller's
    // DATABASE_URL names), so the measurement is the server on a fresh database and the run leaves nothing.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-budget-'));
    const pgliteDir = path.join(dir, 'pglite');
    const port = await freePort();
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
        cwd: path.join(__dirname, '..'),
        env: {
            ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test',
            DATABASE_URL: '', DATABASE_DIRECT_URL: '', VALKEY_URL: '', QUEST_PGLITE_DIR: pgliteDir,
        },
        stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    const base = `http://127.0.0.1:${port}`;
    try {
        let up = false;
        for (let i = 0; i < 600 && !up; i++) {
            up = await fetch(`${base}/api/health`).then((r) => r.ok).catch(() => false);
            if (!up) await new Promise((r) => setTimeout(r, 100));
        }
        assert.ok(up, `the server did not start:\n${stderr}`);
        assert.ok(fs.existsSync(pgliteDir), 'the server did not use the isolated database (QUEST_PGLITE_DIR)');
        const m = await measure({ base });
        const over = check(m, BUDGETS);
        assert.deepStrictEqual(over, [], format(m, over));
        console.log(format(m));
        console.log('perf budget: all checks passed');
    } finally {
        child.kill();
        fs.rmSync(dir, { recursive: true, force: true });
    }
})().catch((err) => { console.error(err); process.exitCode = 1; });
