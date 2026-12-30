'use strict';

/**
 * A retry pass on a timer that waits longer while it has nothing to do. The owed experience, OpenCoins and items are
 * settled right after a completion (server/events-consumer.js, daily.js); the timer only comes back to what failed.
 * A fixed interval re-asked the database every 30 s (levels) or 5 min (OpenCoins, items) all day, and re-sent the
 * same 50 failing rows each time (2026-12-30: 11 % of a core on a site few people use).
 *
 *   const t = startRetryTimer({ run: async () => <rows settled>, baseMs, maxMs });
 *   t.reset()   a fresh settle just failed: come back after baseMs again (never later than an earlier due pass)
 *   t.stop()
 *
 * A pass that settles at least one row keeps the base wait; a pass that settles none (nothing owed, or every row
 * still failing) doubles it, up to maxMs.
 */
function startRetryTimer({ run, baseMs, maxMs = baseMs, setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now() }) {
    let waitMs = baseMs;
    let timer = null;
    let dueAt = Infinity;
    let running = false;
    let resetAsked = false;
    let stopped = false;

    const arm = (ms) => {
        if (stopped) return;
        if (timer) clearTimer(timer);
        dueAt = now() + ms;
        timer = setTimer(tick, ms);
        if (timer && timer.unref) timer.unref();
    };
    async function tick() {
        timer = null; dueAt = Infinity; running = true; resetAsked = false;
        let settled = 0;
        try { settled = Number(await run()) || 0; } catch { settled = 0; }
        running = false;
        waitMs = settled > 0 || resetAsked ? baseMs : Math.min(maxMs, waitMs * 2);
        arm(waitMs);
    }
    arm(baseMs);

    return {
        reset() {
            waitMs = baseMs;
            if (running) { resetAsked = true; return; }
            if (dueAt > now() + baseMs) arm(baseMs);
        },
        stop() { stopped = true; if (timer) clearTimer(timer); timer = null; dueAt = Infinity; },
        waitMs: () => waitMs,
    };
}

module.exports = { startRetryTimer };
