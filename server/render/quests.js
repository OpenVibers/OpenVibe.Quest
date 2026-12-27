'use strict';

/**
 * Small server-rendered pieces the quest pages share: a quest's reward line, a quest card, the catalog grouped by
 * site, a progress bar and the OpenCoins note. Plain HTML, no JavaScript, every value through the html`` template
 * (escaping); the catalog is code, but nothing here assumes its text is harmless.
 */
const kit = require('openvibe-shared/kit');
const catalog = require('../quests/catalog');
const art = require('./badge-art');
const icons = require('./quest-icons');
const { html, raw } = require('./html');

/**
 * What a quest pays, as one row of small chips (Opus, 2026-11-11: "turn the ugly badge text list into condensed icons"):
 * the badge with its own mark and name, the item with its emoji and name, the OpenCoins with the coin and the amount.
 * What each one is ("a badge on your profile", "a hat for your inventory", "start soon") is in the chip's title and in
 * text a screen reader reads, so nothing is lost; the coin chip keeps its amount even while OpenCoins are off (dashed),
 * so the catalog's promise is visible rather than replaced by "soon". Never an "up to".
 */
function reward(quest, { coinsEnabled = false } = {}) {
    const badge = quest.reward.badge.name;
    const badgeChip = html`<span class="reward-badge" title="A badge on your profile">${icons.glyph(icons.badge(quest.reward.badge.id, quest), 14)}<span class="sr-only">Badge: </span><strong>${badge}</strong><span class="sr-only"> on your profile</span></span>`;
    // An item for the person's OpenVibe.Inventory (server/quests/items.js), worn in chat and on their profile.
    const it = quest.reward.item;
    const itemChip = it ? html`<span class="reward-item" title="${it.kind} for your OpenVibe inventory"><span aria-hidden="true">${it.emoji}</span> <strong>${it.name}</strong><span class="sr-only">, ${it.kind} for your inventory</span></span>` : '';
    if (quest.reward.coins <= 0) return html`<span class="reward">${badgeChip}${itemChip}</span>`;
    if (!coinsEnabled) return html`<span class="reward">${badgeChip}${itemChip}<span class="reward-coins soon" title="OpenCoins start soon">${icons.glyph('coin', 14)}<strong>${quest.reward.coins}</strong> OpenCoins<span class="sr-only">, start soon</span></span></span>`;
    return html`<span class="reward">${badgeChip}${itemChip}<span class="reward-coins" title="${quest.reward.coins} OpenCoins">${icons.glyph('coin', 14)}<strong>${quest.reward.coins}</strong> OpenCoins</span></span>`;
}

/**
 * What a counted step counts, in words, for the fraction beside its bar. Only a step that needs more than one event
 * shows it ("2/3 streams"); a one-event step reads as "1/1", the way the reference card renders "7/10". The nouns
 * describe the catalog's own labels; no count or limit is added.
 */
const STEP_UNITS = Object.freeze({
    'live.stream.started': 'streams',
    'network.follow.created': 'follows',
    'community.thread.created': 'threads',
    'community.post.created': 'replies',
    'community.comment.created': 'comments',
    'space.thread.created': 'threads',
    'chat.room.message.created': 'messages',
    'wiki.revision.created': 'revisions',
    'games.player.joined': 'worlds',
    'tools.job.created': 'jobs',
    'live.setup.task_completed': 'tasks',
    'blog.post.published': 'posts',
    'deals.offer.created': 'deals',
    'deals.vote.changed': 'votes',
    'run.job.succeeded': 'jobs',
    'inventory.item.equipped': 'items',
    'bot.robot.online': 'robots',
    'games.world.published': 'worlds',
    'mediahub.video.published': 'videos',
    'mediahub.picture.uploaded': 'pictures',
});
const unitOf = (step) => (step.count > 1 ? STEP_UNITS[step.event_type] || '' : '');

/** A progress bar with the ARIA a screen reader reads (role=progressbar, now/max, the fraction as the value text). */
function bar(value, target, text, label) {
    return html`<progress max="${target}" value="${value}" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="${target}" aria-valuenow="${value}" aria-valuetext="${text}">${text}</progress>`;
}

/** The fraction as the page writes it: "3/12 hours" when the step has a unit, "7/10" when it has none. */
function fraction(value, target, unit = '') {
    return `${value}/${target}${unit ? ` ${unit}` : ''}`;
}

/** A badge's colour, fixed by its quest id, so a badge looks the same wherever it is shown. */
function hueOf(id) {
    let h = 0;
    for (const ch of String(id)) h = (h * 33 + ch.codePointAt(0)) % 360;
    return h;
}

/** The badge as a medal: its initials on a ring of its colour (decorative; the name is always written beside it). */
function medal(quest, { earned = false } = {}) {
    return html`<span class="medal${earned ? ' earned' : ''}" style="--h:${hueOf(quest.id)}" aria-hidden="true">${icons.glyph(icons.badge(quest.reward.badge.id, quest), 28)}</span>`;
}

// ── Views (openvibe-shared ov-views, the owner 12-25: "add the views feature to everything else"): Media's one view
// store counts them; Quest keeps no counter. A quest is the badge it pays, `quest:badge:<badge id>`, the same ref on
// its cards, its page and wherever another site shows the badge (an app quest's badge id is its own id); a series is
// `quest:series:<id>`. An app quest that is not live (a sandbox or a retired one) has no ref: not counted, nothing said.
function viewRef(item) {
    if (!item) return null;
    if (item.quests) return `quest:series:${item.id}`;
    if (item.app && (item.env !== 'production' || item.status !== 'active')) return null;
    return item.reward && item.reward.badge && item.reward.badge.id ? `quest:badge:${item.reward.badge.id}` : null;
}

/** The view place for a list card's title line or a page's line: it fills itself with the eye and the number. */
const viewCount = (ref, { own = false } = {}) => (ref ? html`<span class="q-views"${own ? html` data-ov-view-count="${ref}"` : raw(' data-ov-view-count')}></span>` : '');

/** A kit card carrying the ref (its impression) and, at the end of its meta line, the place for the number. */
function viewed(cardHtml, ref) {
    if (!ref) return cardHtml;
    const place = String(viewCount(ref));
    let out = String(cardHtml).replace('<article class="ovk-card', `<article data-ov-view="${kit.esc(ref)}" class="ovk-card`);
    out = out.includes('<p class="ovk-card-meta">')
        ? out.replace(/(<p class="ovk-card-meta">[\s\S]*?)(<\/p>)/, (m, a, b) => `${a}${place}${b}`)
        : out.replace(/(<h([2-6]) class="ovk-card-title">[\s\S]*?<\/h\2>)/, (m, a) => `${a}<p class="ovk-card-meta">${place}</p>`);
    return out;
}

// ── The home's cards: a quest, a series or an app's quest as the shared kit's card (openvibe-shared kit.card), its
// picture the badge it pays (render/badge-art.js). The card is one link; nothing in it needs kit-web.js (no ⋯ menu).
const shortSite = (domain) => String((catalog.SITES[domain] || {}).name || domain).replace(/^OpenVibe\./, '');

/** A catalog quest: the site it happens on, its item or OpenCoins in the corner, how many hold its badge. */
function kitCard(quest, { coinsEnabled = false, earned = 0 } = {}) {
    const it = quest.reward.item;
    return viewed(kit.card({
        href: `/quests/${quest.id}`, title: quest.title, ratio: '16/9', share: false,
        image: `/quests/${encodeURIComponent(quest.id)}/badge.svg`, alt: `The ${quest.reward.badge.name} badge`,
        badge: shortSite(quest.site),
        corner: it ? `+ ${it.name}` : coinsEnabled && quest.reward.coins > 0 ? `${quest.reward.coins} OpenCoins` : '',
        peek: quest.why,
        count: earned > 0 ? [earned, 'earned'] : null,
    }), viewRef(quest));
}

/** A series: one card for all its quests, opening the series' page. */
function seriesKitCard(series, { earned = 0 } = {}) {
    return viewed(kit.card({
        href: `/series/${series.id}`, title: series.title, ratio: '16/9', share: false,
        image: `/series/${encodeURIComponent(series.id)}/badge.svg`, alt: `${series.quests.length} badges, one for each quest`,
        badge: shortSite(series.site), peek: series.why,
        count: earned > 0 ? [earned, earned === 1 ? 'badge earned' : 'badges earned'] : null,
    }), viewRef(series));
}

/** A quest a developer app made (server/quests/app-quests.js): badges only, never OpenCoins. */
function appKitCard(q) {
    return viewed(kit.card({
        href: `/apps/quests/${q.id}`, title: q.title, ratio: '16/9', share: false,
        image: `/apps/quests/${encodeURIComponent(q.id)}/badge.svg`, alt: `The ${q.reward.badge.name} badge`,
        badge: 'App', peek: q.why || '',
    }), viewRef(q));
}

/** The SVG for a badge card (render/badge-art.js): a quest's, a series' (its count on the medal) or an app quest's. */
const badgeSvg = (quest, shape) => art.svg({ shape, hue: hueOf(quest.id), mark: art.initials(quest.reward.badge.name || quest.title), icon: icons.badge(quest.reward.badge.id, quest), name: quest.reward.badge.name });
const seriesSvg = (series, shape) => art.svg({ shape, hue: hueOf(series.id), mark: String(series.quests.length), icon: 'layers', name: `${series.quests.length} quests, a badge each` });

/** "Earned by 3 people": how many have a quest's badge (a count, never who), or nothing at 0. */
function earnedBy(n) {
    return n > 0 ? html`<span class="quest-count">${icons.glyph('star', 13)}Earned by ${n} ${n === 1 ? 'person' : 'people'}</span>` : '';
}

/**
 * The state as text as well as colour: Active, Completed once the badge is awarded, or Locked for an app quest its
 * app retired (the only state in the code that stops a quest counting).
 */
const stateChip = (done, locked = false) => (locked && !done
    ? html`<span class="quest-state quest-state--locked">Locked</span>`
    : done
        ? html`<span class="quest-state quest-state--completed">Completed</span>`
        : html`<span class="quest-state quest-state--active">Active</span>`);

/**
 * One counted step in a card: its label, and — when the viewer's progress is known — the fraction with its unit and
 * a bar. Without a viewer it keeps the catalog's target ("×3"), so "what it counts" is never hidden.
 */
function stepLine(step, i, seen) {
    const unit = unitOf(step);
    if (!seen) {
        return html`<li>${icons.plain(icons.topic(step.event_type, step.site), 20)}<span>${step.label}</span>${step.count > 1 ? html` <span class="step-count">×${step.count}</span>` : ''}</li>`;
    }
    const value = Math.min(seen.get(i) || 0, step.count);
    const text = fraction(value, step.count, unit);
    // A step that reached its count is checked, so its box agrees with "Completed" and 1/1 (12-16, UI note #1268).
    return html`<li${value >= step.count ? raw(' class="is-done"') : ''}>${icons.plain(icons.topic(step.event_type, step.site), 20)}<span>${step.label}</span><span class="step-progress">${bar(value, step.count, text, step.label)}<span class="progress-count">${text}</span></span></li>`;
}

/**
 * One quest in a list: its title, one-line description, what it counts, the reward with its amount, and its state as
 * text. `seen` is the viewer's step counts (Map step → count); `completedAt` is when they earned it. A completed card
 * is dimmed and repeats the date and the badge, so the state is not colour alone.
 */
function card(quest, { coinsEnabled = false, earned = false, counts = null, seen = null, completedAt = null } = {}) {
    const done = Boolean(earned || completedAt);
    const date = completedAt ? String(completedAt).slice(0, 10) : '';
    // A completion means every step reached its target; show that even if the progress rows were not the reason.
    const stepSeen = done && seen ? new Map(quest.steps.map((s, i) => [i, s.count])) : seen;
    const ref = viewRef(quest);
    return html`<li class="quest${done ? ' is-completed' : ''}" style="--h:${hueOf(quest.id)}"${ref ? html` data-ov-view="${ref}"` : ''}>
    ${medal(quest, { earned: done })}
    <div class="quest-main">
    <a class="quest-title" href="/quests/${quest.id}">${quest.title}</a> <span class="q-site-chip">${icons.glyph(icons.site(quest.site), 16)}${shortSite(quest.site)}</span> ${stateChip(done)}${viewCount(ref)}
    <p class="quest-why">${quest.why}</p>
    <ul class="quest-steps">${quest.steps.map((s, i) => stepLine(s, i, stepSeen))}</ul>
    <div class="quest-foot"><p class="quest-reward">${reward(quest, { coinsEnabled })}</p>${counts ? earnedBy(counts.get(quest.id) || 0) : ''}</div>
    ${done && completedAt ? html`<p class="quest-earned">Completed <time datetime="${completedAt}">${date}</time> · Badge: <strong>${quest.reward.badge.name}</strong></p>` : ''}
    </div>
</li>`;
}

/** A series in a list (the home page): one card for all its quests, opening the series' page. */
function seriesCard(series, { coinsEnabled = false, counts = null } = {}) {
    const coins = series.quests.reduce((n, q) => n + q.reward.coins, 0);
    const n = series.quests.length;
    const done = counts ? series.quests.reduce((sum, q) => sum + (counts.get(q.id) || 0), 0) : 0;
    const ref = viewRef(series);
    return html`<li class="quest quest-series"${ref ? html` data-ov-view="${ref}"` : ''}>
    <span class="medal" style="--h:${hueOf(series.id)}" aria-hidden="true">${n}</span>
    <div class="quest-main">
    <a class="quest-title" href="/series/${series.id}">${series.title}</a>${viewCount(ref)}
    <p class="quest-why">${series.why}</p>
    <p class="quest-reward"><span class="reward"><span class="reward-badge"><strong>${n}</strong> quests, a badge each</span>${coins > 0 ? html`<span class="reward-coins${coinsEnabled ? '' : ' soon'}"><strong>${coins}</strong> OpenCoins in all${coinsEnabled ? '' : html`, <small>start soon</small>`}</span>` : ''}</span></p>
    ${done > 0 ? html`<p class="quest-foot"><span class="quest-count">${icons.glyph('star', 13)}${done} ${done === 1 ? 'badge' : 'badges'} earned in this series</span></p>` : ''}
    </div>
</li>`;
}

/** A quest a developer app made, in a list (the full index, /quests): its badge, what it is, and where to do it. */
function appCard(q, { seen = null, completedAt = null } = {}) {
    const done = Boolean(completedAt);
    const stepSeen = done && seen ? new Map(q.steps.map((s, i) => [i, s.count])) : seen;
    const ref = viewRef(q);
    return html`<li class="quest${done ? ' is-completed' : ''}"${ref ? html` data-ov-view="${ref}"` : ''}>
    ${medal(q, { earned: done })}
    <div class="quest-main">
    <a class="quest-title" href="/apps/quests/${q.id}">${q.title}</a> ${stateChip(done)}${viewCount(ref)}
    ${q.why ? html`<p class="quest-why">${q.why}</p>` : ''}
    <ul class="quest-steps">${q.steps.map((s, i) => stepLine(s, i, stepSeen))}</ul>
    <p class="quest-reward"><span class="reward"><span class="reward-badge" title="A badge on your profile">${icons.glyph(icons.badge(q.reward.badge.id, q), 14)}<span class="sr-only">Badge: </span><strong>${q.reward.badge.name}</strong><span class="sr-only"> on your profile</span></span></span></p>
    ${done && completedAt ? html`<p class="quest-earned">Completed <time datetime="${completedAt}">${String(completedAt).slice(0, 10)}</time> · Badge: <strong>${q.reward.badge.name}</strong></p>` : ''}
    ${q.url ? html`<p class="quest-count"><a href="${q.url}" rel="nofollow noopener">Where to do it</a></p>` : ''}
    </div>
</li>`;
}

/** The catalog grouped by the site whose events each quest counts (a folded catalog shows each series as one card). */
function list(groups = catalog.grouped(), { coinsEnabled = false, counts = null, seen = null, completed = null } = {}) {
    // The heading id is the domain with its dots replaced: an id with a dot is legal but awkward to target.
    const anchor = (site) => `site-${String(site).replace(/[^a-z0-9-]/gi, '-')}`;
    const count = (g) => g.quests.length + (g.series || []).reduce((n, x) => n + x.quests.length, 0);
    // `seen` is the viewer's Map quest id → Map(step → count); null for a signed-out reader, who gets the targets only.
    const cardFor = (q) => card(q, {
        coinsEnabled, counts,
        seen: seen ? (seen.get(q.id) || new Map()) : null,
        completedAt: completed ? (completed.get(q.id) || null) : null,
    });
    return html`${groups.map((g) => html`<section class="site-group" aria-labelledby="${anchor(g.site)}">
    <h3 id="${anchor(g.site)}">${icons.glyph(icons.site(g.site), 22)}<a href="https://${g.site}">${String(g.name).replace(/^OpenVibe\./, '')}</a><span class="site-count">${count(g)} quest${count(g) === 1 ? '' : 's'}</span>${g.what ? html` <small>${g.what}</small>` : ''}</h3>
    <ul class="quest-list">${g.quests.map(cardFor)}${(g.series || []).map((x) => seriesCard(x, { coinsEnabled, counts }))}</ul>
</section>`)}`;
}

/**
 * A progress bar as a plain <progress> element with the ARIA role and values a screen reader reads, and the fraction
 * written beside it — "3/12 hours" when the unit is passed, "7/10" otherwise.
 */
function progress(label, count, target, unit = '') {
    const value = Math.min(Math.max(Number(count) || 0, 0), target);
    const text = fraction(value, target, unit);
    return html`<div class="progress"><span class="progress-label">${label}</span>
    ${bar(value, target, text, label)}
    <span class="progress-count">${text}</span></div>`;
}

/**
 * A quest's terms, the same on every quest page: only what the code does. It needs a signed-in account and nothing
 * else — no wallet to connect, no card, no subscription or auto-renew; the event inbox is the only thing that moves
 * a quest, and a badge is awarded once and kept.
 */
function terms() {
    return html`<h2>Terms</h2>
<ul class="terms">
<li><strong>Nothing to connect or pay.</strong> Earning a quest needs a signed-in OpenVibe account: no wallet to connect, no card, and no subscription or auto-renew.</li>
<li><strong>Counted by Quest's event inbox.</strong> Quest counts the events OpenVibe sites send to its own event inbox, and nothing else: no page views, no clicks, no watch time.</li>
<li><strong>Once per person.</strong> A quest completes once, and its badge is awarded once and kept.</li>
</ul>`;
}

/** The one sentence about OpenCoins: what they are, and whether they move yet. */
function coinsNote({ coinsEnabled, dailyCap, globalDailyCap }) {
    if (!coinsEnabled) {
        return html`<p class="muted">OpenCoins rewards start soon. A completion is recorded now, and no OpenCoins move
until rewards are switched on. OpenCoins are loyalty points, never money, and never Vibes.</p>`;
    }
    return html`<p class="muted">Completing a quest credits OpenCoins through OpenVibe.Network's wallet, within
${dailyCap} OpenCoins per person per day and ${globalDailyCap} for everyone together. OpenCoins are loyalty points,
never money — and never Vibes.</p>`;
}

module.exports = { medal, hueOf, reward, card, seriesCard, appCard, list, progress, terms, stateChip, coinsNote, kitCard, seriesKitCard, appKitCard, badgeSvg, seriesSvg, shortSite, unitOf, viewRef, viewCount };
