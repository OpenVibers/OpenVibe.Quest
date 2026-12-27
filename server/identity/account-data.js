'use strict';

/**
 * Account export and deletion → Quest (ADR-033; openvibe-sdk/account-data). Quest holds three things a person
 * made: how far they are through each quest (quest_progress), the quests they finished and the OpenCoins that go
 * with them (quest_completions), and the badges they earned (quest_badges). All three are keyed `subject = usr_…`
 * (server/quests/store.js writes the event's subject straight into the column), the person's own rows — nothing
 * anyone else hangs under them — so all three are deleted whole and nothing is kept.
 *
 *   network.account.export_requested  the person's progress, completions and badges, pushed to Network
 *                                     (POST /internal/account-exports/:id/parts) with this service's token.
 *   network.account.deleted           the person's rows in all three tables go, and Quest confirms with counts.
 *
 * Coins: a completion is a loyalty reward; deleting the completion deletes its record here. The wallet credit at
 * OpenVibe.Network is Network's own data, not Quest's.
 *
 * quest_event_inbox holds this service's own delivery receipts, not a person's rows, so it is neither exported nor
 * erased (migrations/0002_quest.sql). Nothing here is a secret: no token, key or credential is stored, so every
 * column of all three tables may be exported.
 */
const { createAccountData, TOPICS } = require('openvibe-sdk/account-data');

/**
 * The tables that hold a person's rows, with the value the subject column really stores. All three store the raw
 * `usr_…` id (server/quests/store.js takes it from the event's schema field), so the value is the identity itself —
 * the SDK default, no prefix.
 */
const TABLES = [
    { table: 'quest_progress', subject: 'subject', file: 'progress.json' },
    { table: 'quest_completions', subject: 'subject', file: 'completions.json' },
    { table: 'quest_badges', subject: 'subject', file: 'badges.json' },
    { table: 'daily_preferences', subject: 'subject', file: 'daily-preferences.json' },
    { table: 'daily_events', subject: 'subject', file: 'daily-events.json' },
    { table: 'daily_completions', subject: 'subject', file: 'daily-completions.json' },
    { table: 'daily_personal_quests', subject: 'subject', file: 'daily-personal-quests.json' },
    { table: 'channel_daily_quests', subject: 'subject', file: 'channel-daily-quests.json' },
    { table: 'daily_ai_choices', subject: 'subject', file: 'daily-ai-choices.json' },
];

/**
 * The person's quest.completed events in this service's outbox (server/quests/achievements.js), sent or not: each
 * names them and what they finished. A deletion drops them in the same transaction, so a card still waiting for the
 * relay never goes out after the account is gone. Downstream copies follow network.account.deleted on their own.
 */
async function eraseAchievementEvents(t, subjects, { erased, add }) {
    add(erased, 'achievement_events', await t.exec(`DELETE FROM event_outbox WHERE envelope->>'event_type' = 'quest.completed'
        AND envelope->'payload'->>'person' = ANY($1::text[])`, [subjects]));
}

/** The account-data handle for Quest's store (server/db.js createStore). */
function create({ db, note = null, log = console } = {}) {
    return createAccountData({ db, service: 'quest', tables: TABLES, extraErase: eraseAchievementEvents, note, log });
}

module.exports = { create, TABLES, TOPICS };
