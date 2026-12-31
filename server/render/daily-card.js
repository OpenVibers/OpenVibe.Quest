'use strict';

// One pure card renderer for the home and the catalog. Nothing reads or
// registers a view here; the existing Shared count place fills itself.
const { html, raw } = require('./html');
const quests = require('./quests');
const icons = require('./quest-icons');
const { nameForDaily } = require('../quests/glyph-drafts');

const dayWords = (iso) => { const d = new Date(`${iso}T12:00:00Z`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }); };

function dailyCardOf(daily, approvedGlyphs, { tag = 'h1', homeViews = false, signedIn = false, path = '/' } = {}) {
    // The card names the public quest actually displayed (the person's day
    // can differ from UTC), not its completion total or the viewer.
    const day = typeof daily.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(daily.date) ? new Date(`${daily.date}T00:00:00Z`) : null;
    const ref = homeViews && day && Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === daily.date
        ? `quest:daily:${daily.date}` : null;
    // A step Quest can no longer count today (server/quests/daily.js) is said so, and is not counted as owed.
    const skipped = (step) => step.available === false;
    const stepCount = daily.steps.filter((x) => !skipped(x)).length;
    const skippedCount = daily.steps.length - stepCount;
    const doneCount = daily.steps.filter((x) => x.done).length;
    const finishedToday = Number(daily.finished_today) || 0;
    return html`<section class="q-daily" aria-labelledby="daily-title"${ref ? html` data-ov-view="${ref}"` : ''}>
<header class="q-daily-head"><span class="q-daily-icon">${icons.glyph('spark', 28, approvedGlyphs.get(nameForDaily(daily.date)))}</span><p class="q-daily-kicker"><b>Today's quest</b><time datetime="${daily.date}">${dayWords(daily.date)}</time></p></header>
${raw(`<${tag} id="daily-title" class="q-daily-title">`)}${daily.title}${raw(`</${tag}>`)}<p class="q-daily-story">${daily.story}</p>
<ol class="q-daily-steps">${daily.steps.map((step) => html`<li${step.done ? raw(' class="is-done"') : skipped(step) ? raw(' class="is-skipped"') : ''}><a href="${step.href}"><span class="q-daily-ic">${icons.plain(step.done ? 'check' : skipped(step) ? 'skip' : icons.topic(step.event_type, step.site), 24)}</span><span class="q-daily-t"><b>${step.sentence}</b><small>${step.done ? 'Done · ' : skipped(step) ? 'Skipped: not counted today · ' : ''}${step.site}</small></span><span class="q-daily-go" aria-hidden="true"></span></a></li>`)}</ol>
<p class="q-daily-foot">${signedIn
    ? html`<span class="q-daily-bar" role="progressbar" aria-label="Steps done today" aria-valuemin="0" aria-valuemax="${stepCount}" aria-valuenow="${doneCount}" style="--n:${stepCount}">${daily.steps.filter((x) => !skipped(x)).map((x) => html`<i${x.done ? raw(' class="is-on"') : ''}></i>`)}</span><span class="q-daily-done">${stepCount && doneCount >= stepCount ? html`<b>All ${stepCount} done</b> · come back tomorrow` : doneCount ? html`<b>${doneCount} of ${stepCount} done</b> today` : html`<b>0 of ${stepCount} done</b> · start with any step`}${skippedCount ? ` · ${skippedCount} skipped` : ''}</span>${Number(daily.streak) > 1 ? html`<span>${daily.streak}-day streak</span>` : ''}`
    : html`<a class="ovk-btn ovk-btn--primary" href="/auth/login?next=${encodeURIComponent(path || '/')}">Sign in to track it</a>`}${quests.viewCount(ref)}${finishedToday ? html`<span class="q-daily-n">${finishedToday.toLocaleString('en-US')} ${finishedToday === 1 ? 'person' : 'people'} finished today</span>` : ''}</p></section>`;
}

module.exports = { dayWords, dailyCardOf };
