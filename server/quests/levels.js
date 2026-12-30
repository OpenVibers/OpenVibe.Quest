'use strict';
const { serviceAuth } = require('openvibe-contracts');
const { createClient } = require('openvibe-sdk/core');
const { createLevelsClient } = require('openvibe-sdk/levels');
const catalog = require('./catalog');
const { startRetryTimer } = require('./retry-timer');
const EXTRA_XP = 25;
// Experience is awarded right after the completion (award); the timer comes back to what failed: every 30 s after a
// failure, then twice as long after each pass that settles nothing (awarded or skipped), up to 15 minutes.
const RETRY_MS = 30_000;
const RETRY_MAX_MS = 15 * 60_000;
function createLevels({ config, s, fetchImpl = globalThis.fetch }) {
    const tokens = serviceAuth.createTokenClient({ tokenUrl: `${config.networkInternalUrl}/oauth/token`, clientId: config.oauth.clientId,
        clientSecret: config.oauth.clientSecret, audience: 'openvibe.network', scope: 'network.levels.award', fetchImpl });
    const awards = createLevelsClient(createClient({ baseUrls: { network: config.networkInternalUrl }, getToken: () => tokens.getToken(), fetch: fetchImpl, retries: 0, timeoutMs: 5000 }));
    let running = false;
    async function settle(row) {
        // Developer-defined badge quests cannot mint platform experience from arbitrary app events.
        if (!catalog.byId(row.quest_id) && !/^daily-\d{4}-\d{2}-\d{2}$/.test(row.quest_id)) {
            await s.db.exec("UPDATE quest_completions SET experience_state = 'skipped' WHERE id = $1", [row.id]); return false;
        }
        try { await awards.award({ subject: row.subject, amount: EXTRA_XP, reason: 'quest.completed', idempotency_key: row.id }); }
        catch (e) {
            if (e.status === 404 && e.code === 'levels.person_not_found') {
                await s.db.exec("UPDATE quest_completions SET experience_state = 'skipped' WHERE id = $1", [row.id]); return false;
            }
            if (e.status !== 409 || e.code !== 'levels.duplicate') throw e;
        }
        await s.db.exec("UPDATE quest_completions SET experience_state = 'awarded' WHERE id = $1", [row.id]);
        return true;
    }
    /** → { awarded, settled }: settled counts every row that left pending, awarded or skipped (the timer's measure). */
    async function retryPending() {
        if (running) return { awarded: 0, settled: 0 };
        running = true;
        let awarded = 0;
        let settled = 0;
        try {
            const rows = await s.db.many("SELECT id, subject, quest_id FROM quest_completions WHERE experience_state = 'pending' ORDER BY completed_at LIMIT 50");
            for (const row of rows) { try { if (await settle(row)) awarded++; settled++; } catch { /* durable pending row retries next tick; never log a credential */ } }
        } finally { running = false; }
        return { awarded, settled };
    }
    let timer = null;
    /** A completion just committed: award its experience now; a failure stays pending for the timer, soon. */
    async function award(row) {
        if (!row) return false;
        try { return await settle(row); } catch { if (timer) timer.reset(); return false; }
    }
    function start({ baseMs = RETRY_MS, maxMs = RETRY_MAX_MS } = {}) {
        if (!timer) timer = startRetryTimer({ run: async () => (await retryPending()).settled, baseMs, maxMs });
        return timer;
    }
    function stop() { if (timer) timer.stop(); timer = null; }
    function readClient(token) { return createLevelsClient(createClient({ baseUrls: { network: config.networkInternalUrl }, token: token || undefined, fetch: fetchImpl, retries: 0, timeoutMs: 5000 })); }
    return { settle, award, retryPending, start, stop, readClient };
}
module.exports = { createLevels, EXTRA_XP, RETRY_MS, RETRY_MAX_MS };
