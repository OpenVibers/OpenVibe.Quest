'use strict';
const { html } = require('./html');

/** Complete no-JS links; Shared enhances the same card with Community's discussion. */
function card(item) {
    return html`<section id="comments" data-ov-achievement-card="${JSON.stringify(item)}" aria-label="Quest achievement">
<h2>${item.title}</h2>
<ul>${item.achievements.map((a) => html`<li><img src="${a.image}" alt="" width="56" height="56"><strong>${a.title}</strong>
<p>${a.rewards.join(' · ')}</p><a href="${a.url}">Try it</a></li>`)}</ul>
</section>`;
}
module.exports = { card };
