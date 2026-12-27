'use strict';

const catalog = require('./catalog');
const GROUP = /^(usr_[0-9A-HJKMNP-TV-Z]{26})~([0-9]{1,10})$/;
const groupId = (subject, at) => `${subject}~${Math.floor(new Date(at).getTime() / 3600000)}`;
function achievement(quest, completion, base = 'https://openvibe.quest') {
    const group = groupId(completion.subject, completion.completed_at);
    return {
        id: completion.id, kind: 'quest', title: quest.title,
        url: `${base}/quests/${encodeURIComponent(quest.id)}?achievement=${encodeURIComponent(group)}`,
        image: `${base}/quests/${encodeURIComponent(quest.id)}/badge.svg`,
        rewards: ['25 XP', `Badge: ${quest.reward.badge.name}`, ...(quest.reward.coins ? [`Offers ${quest.reward.coins} OpenCoins`] : []),
            ...(quest.reward.item ? [`Item: ${quest.reward.item.name}`] : [])],
    };
}
async function publish(db, outbox, quest, row) {
    if (!outbox || !catalog.byId(quest.id)) return;
    if (await db.maybe('SELECT subject FROM test_subject WHERE subject = $1', [row.subject])) return;
    await outbox.emitIn(db, {
        event_type: 'quest.completed', version: 1, visibility: 'public',
        actor: { type: 'user', id: row.subject }, subject: { type: 'achievement', id: groupId(row.subject, row.completed_at) },
        payload: { person: row.subject, completion_id: row.id, completed_at: new Date(row.completed_at).toISOString(),
            group_id: groupId(row.subject, row.completed_at), achievement: achievement(quest, row) },
    });
}
async function read(db, id, base = 'https://openvibe.quest') {
    const m = GROUP.exec(String(id || ''));
    if (!m || Number(m[2]) >= 2400000000) return null;
    const start = new Date(Number(m[2]) * 3600000).toISOString();
    const end = new Date((Number(m[2]) + 1) * 3600000).toISOString();
    const rows = await db.many(`SELECT c.id, c.subject, c.quest_id, c.completed_at FROM quest_completions c
        WHERE c.subject = $1 AND c.completed_at >= $2 AND c.completed_at < $3
        AND NOT EXISTS (SELECT 1 FROM test_subject t WHERE t.subject = c.subject) ORDER BY c.completed_at, c.id`, [m[1], start, end]);
    const items = rows.filter((r) => catalog.byId(r.quest_id)).map((r) => achievement(catalog.byId(r.quest_id), r, base));
    if (!items.length) return null;
    return { id: `f:quest:achievement:${id}`, kind: 'quest', subject: m[1], actor: null,
        site: 'quest', site_name: 'Quest', at: new Date(rows[0].completed_at).toISOString(),
        title: `Finished ${items.length} quest${items.length === 1 ? '' : 's'}`, text: '',
        url: `${base}/achievements/${encodeURIComponent(id)}`, media: null, counts: {}, achievements: items };
}
module.exports = { groupId, achievement, publish, read };
