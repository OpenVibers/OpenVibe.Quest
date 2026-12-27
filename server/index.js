'use strict';

/**
 * OpenVibe.Quest — process entry. `node server/index.js`
 * Listens on PORT (4980) behind nginx (deploy/).
 */
const { createApp } = require('./app');
const { gracefulStop } = require('openvibe-sdk/service');
const { startTelemetryRetention } = require('openvibe-sdk/telemetry');

/**
 * The process stop (openvibe-sdk/service): the HTTP drain runs, then the timers clear, the Events subscriptions
 * stop, the JWKS refresher stops and the store closes. Exported so a test can inject `exit` and `signals: false`.
 * `extra` is what the product adds (the Events subscriptions and the OpenCoins retry timer); a test that passes
 * none keeps the skeleton's order.
 */
function createLifecycle({ server, ctx, exit, signals, timers = [], extra = [] }) {
    return gracefulStop({
        name: 'OpenVibe.Quest', server, deadlineExitCode: 0, exit, signals, deadlineMs: 10_000,
        close: [() => { for (const t of timers) clearInterval(t); }, ...extra, () => ctx.keys.client.stop(), () => ctx.searchIndex.stop(), async () => { clearInterval(ctx.telemetryTick); if (ctx.retention) await ctx.retention.stop(); if (ctx.telemetry) await ctx.telemetry.stop(); }, () => ctx.s.close(), () => ctx.traffic?.stop()],
    });
}

async function start({ appOptions = {}, exit, signals, subscriptionDelays } = {}) {
    const { app, ctx } = await createApp(appOptions);
    const { config } = ctx;
    // Test accounts (Network users.is_test): the first list is awaited before the listener opens, so the first public
    // page already counts without probes; a failure keeps the last good list and the hourly timer still runs.
    if (!config.drill) await ctx.testSubjects.refresh().catch((err) => console.warn('[Test accounts] refresh failed:', err.message));

    // Socket activation (2026-10-31): systemd's .socket unit holds the listener across restarts, so a deploy
    // queues requests in the kernel instead of answering 502. Without the socket unit, the usual listen.
    const socketActivated = process.env.LISTEN_FDS === '1' && Number(process.env.LISTEN_PID) === process.pid;
    const server = app.listen(...(socketActivated ? [{ fd: 3 }] : [config.port, config.host]), () => {
        console.log(`[OpenVibe.Quest] ${config.nodeEnv} on http://${config.host}:${config.port} (public ${config.baseUrl}) (db ${ctx.s.db.store})`);
    });
    server.keepAliveTimeout = 65_000;
    const timers = [];
    const extra = [];
    let subscriptions = null;
    // A restored copy serves reads but must never replay the live service's background work.
    // Keep every outbound startup, immediate retry, pruning timer and outbox relay inside this guard.
    if (!config.drill) {
        // telemetry_samples rows older than 14 days go: a minute after start, then daily (openvibe-sdk/telemetry).
        ctx.retention = startTelemetryRetention({ db: ctx.s.db, log: ctx.log || console, olderThanDays: 14 });
        // The request collector aggregates in memory; this tick writes each minute's samples.
        ctx.telemetryTick = setInterval(() => { ctx.telemetry.flush().catch(() => {}); }, 60_000);
        ctx.telemetryTick.unref();
        ctx.keys.client.start();
        ctx.searchIndex.start();
        extra.push(ctx.daily.start());

        // Subscribe to the events the catalog counts at OpenVibe.Events and retry owed rewards.
        const secret = config.events.secrets[0] || '';
        subscriptions = require('./events-consumer').startSubscriptions({
            config, port: config.port, secret, fetchImpl: appOptions.fetchImpl,
            ...(subscriptionDelays ? { delays: subscriptionDelays } : {}),
        });
        const levelsTimer = setInterval(() => ctx.levels.retryPending().catch(() => {}), 30000);
        levelsTimer.unref();
        timers.push(levelsTimer);
        ctx.levels.retryPending().catch(() => {});
        const coinsTimer = ctx.coins.start();
        if (coinsTimer) timers.push(coinsTimer);
        const testSubjectsTimer = ctx.testSubjects.start({ refreshNow: false });
        if (testSubjectsTimer) timers.push(testSubjectsTimer);
        const itemsTimer = ctx.items.start();
        if (itemsTimer) timers.push(itemsTimer);

        extra.push(() => { if (subscriptions) subscriptions.stop(); }, () => ctx.coins.stop(), () => ctx.testSubjects.stop(), () => ctx.items.stop());
    }

    // The badge-name cache is read-only. Without a subscriber it loads even in a drill without making requests.
    ctx.appQuests.setSubscriber(subscriptions ? subscriptions.subscribe : null);
    ctx.appQuests.load().catch((err) => console.warn('[Quest] app quests not loaded:', err.message));
    const lifecycle = createLifecycle({ server, ctx, timers, extra, exit, signals });
    return { server, ctx, lifecycle };
}

if (require.main === module) {
    start().catch((err) => { console.error('[OpenVibe.Quest] failed to start:', err); process.exit(1); });
}

module.exports = { start, createLifecycle };
