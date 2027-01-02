'use strict';

/**
 * Page shell. Every page is server-rendered through openvibe-shared/shell and is complete without JavaScript:
 *   - <head>: title, description, canonical, robots (pages are noindex unless they say otherwise), Open Graph/Twitter,
 *     JSON-LD (openvibe-shared/seo), plus this service's extras: the shared app icon, the stylesheet, the boost marker
 *   - the OpenVibe Frame: theme-loader, web-runtime, navbar and footer scripts (the shell boots the
 *     navbar; the footer is initialised below), a <noscript> navigation bar and the server-rendered footer
 *   - the product's own script only where a page offers an in-browser convenience
 */
const crypto = require('crypto');
const ovServe = require('openvibe-shared/serve');
const fs = require('fs');
const path = require('path');
const appIcon = require('openvibe-shared/app-icon');
const frame = require('openvibe-shared/frame');
const shell = require('openvibe-shared/shell');
const seo = require('openvibe-shared/seo');
const cache = require('openvibe-shared/cache-policy');
const { html, raw, esc } = require('./html');

const NETWORK_URL = 'https://openvibe.network';
const SITE_NAME = 'OpenVibe.Quest';
const TAGLINE = 'Quests across the whole network.';
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
// The product's own places: the main ones carry an icon (phones get them as the bottom tab bar), the rest fold into
// the navbar's More (Shared 4.22). Search is the navbar's magnifier and What shipped is the footer's.
const NAV = [
    { label: 'Quests', href: '/', icon: 'star' },
    { label: 'Your quest log', href: '/me', icon: 'steps' },
    { label: 'How it works', href: '/how-it-works', icon: 'info', more: true },
];

const hashes = new Map();
function assetVersion(rel) {
    if (hashes.has(rel)) return hashes.get(rel);
    let v = 'dev';
    try { v = crypto.createHash('sha256').update(fs.readFileSync(path.join(PUBLIC_DIR, rel))).digest('hex').slice(0, 10); } catch { /* missing asset */ }
    hashes.set(rel, v);
    return v;
}
const asset = (rel) => `/${rel}?v=${assetVersion(rel)}`;

// What is far below the first screen is drawn when the reader gets near it (openvibe-shared ov-fold-first.js, its
// docs/fold.md). 12-29, openvibe.quest at 390 px with the processor 4x slower: the main thread was blocked 1.37 s in the
// first 8 s, and 0.6 s of it was the network's 60 site cards (showcase.network), many screens down. A page that asks
// (o.fold) marks its <main> as the fold's root for its own path and its blocks with data-ov-fold; the HTML stays whole for
// crawlers and readers without scripts. A Shared without the part folds nothing.
const FOLD_FIRST = (() => { try { require.resolve('openvibe-shared/ov-fold-first'); return ovServe.url('ov-fold-first.js'); } catch { return ''; } })();

// A hook into what openvibe-shared prints is a replace on its output, and a replace that finds nothing says nothing: the
// fold simply stopped applying and a slow phone paid for the network's 60 site cards again with no signal anywhere. These
// two refuse that. `find` is a string or a RegExp; when the text does not hold it, the error names the mark, so a Shared
// release with a new shape fails at the hook instead of leaving a slower page nobody measured.
function mustFind(text, find, what) {
    const s = String(text);
    if (!(typeof find === 'string' ? s.includes(find) : s.search(find) >= 0)) {
        throw new Error(`fold hook: ${what} is not in what openvibe-shared printed; the fold would stop applying silently, so update this hook to the new shape`);
    }
    return s;
}
/** mustFind, then the replace: the text with `find` replaced by `replacement`. */
function mustReplace(text, find, replacement, what) {
    return mustFind(text, find, what).replace(find, replacement);
}

// The deployed release (app.js sets it from openvibe-shared/release): openvibe-shared/boost swaps a page in place only
// between pages of the same release, and does a normal load across a deploy.
let RELEASE = 'dev';
function setRelease(id) { if (id) RELEASE = String(id); }

/**
 * o: title, description, body (html), viewer, config, path, index (default false), scripts [rel],
 *    crumbs [{ label, href }], jsonLd [nodes] (serialised by openvibe-shared/seo), styles [openvibe-shared stylesheet names],
 *    viewOpen "service:kind:id" when the page shows one public item: openvibe-shared ov-views (4.532.0) counts it opened,
 *    once, also after a Boost move (it copies <main>'s attributes), and stops when the page is left. No script here.
 *    fold: true when the page's blocks marked data-ov-fold are drawn as the reader comes near (FOLD_FIRST above).
 */
function renderPage(o) {
    const viewer = o.viewer || { kind: 'anonymous' };
    const signedIn = viewer.kind === 'user';
    const pathNow = o.path || '/';
    const loginNext = encodeURIComponent(pathNow);
    const canonical = `${o.config.baseUrl}${pathNow.split('?')[0]}`;
    const nav = {
        service: 'quest',
        apiBase: NETWORK_URL,
        links: NAV.map((l) => ({ label: l.label, href: l.href, ...(l.icon ? { icon: l.icon } : {}), ...(l.more ? { more: true } : {}), active: pathNow === l.href || pathNow.startsWith(`${l.href}/`) })),
        appBar: [{ label: 'Quests', href: '/', icon: 'star' }, { label: 'Quest log', href: '/me', icon: 'steps' }, { label: 'How it works', href: '/how-it-works', icon: 'info' }],   // phones: the bottom tab bar (Shared 4.20)
        history: { type: 'page', title: o.title || SITE_NAME },
        silentLogin: `${o.config.baseUrl}/auth/login?silent=1&next={url}`,
        sessionUrl: '/auth/me',
        tokenUrl: '/auth/navbar-token',
        loginUrl: '/auth/login?next={path}',           // filled from the current page (boost moves between pages)
        logoutUrl: '/auth/logout?next={path}',   // Sign out in the shared navbar ends this site's session too
        notificationsRealtime: true,             // the bell hears new notifications over OpenVibe.Events (Shared 1.22.0)
    };
    const footer = { service: 'quest', variant: 'full', mount: '#ov-footer', brandName: SITE_NAME, updates: '/updates' };
    const account = signedIn
        ? html`Signed in as <strong>${viewer.displayName || viewer.username || 'you'}</strong> · <a href="/auth/logout?next=${loginNext}">Sign out</a>`
        : html`<a href="/auth/login?next=${loginNext}">Sign in with OpenVibe</a>`;
    const crumbs = (o.crumbs || []).length
        ? html`<nav class="crumbs" aria-label="Breadcrumbs">${o.crumbs.map((c, i) => html`${i ? ' / ' : ''}${c.href ? html`<a href="${c.href}">${c.label}</a>` : c.label}`)}</nav>`
        : '';
    const scripts = (o.scripts || []).map((rel) => html`<script src="${asset(rel)}" defer></script>`);
    for (const name of o.sharedScripts || []) scripts.push(html`<script src="${ovServe.url(name)}" defer></script>`);
    const fold = Boolean(o.fold && FOLD_FIRST);
    const doc = shell.page({
        name: SITE_NAME,
        lang: 'en',
        title: o.title || `${SITE_NAME}: Quests & Challenges With Badges to Earn`,
        titleSuffix: o.title ? ` · ${SITE_NAME}` : '',
        siteName: SITE_NAME,
        description: o.description || 'Quests and challenges across the OpenVibe network: complete them on the site that set them and earn its badge; new public quests by feed, too.',
        canonical,
        robots: o.index ? 'index, follow' : 'noindex, nofollow',
        agentLayer: o.agentLayer,
        llms: o.llms,
        jsonLd: (o.jsonLd || []).filter(Boolean),
        home: '/',
        navLinks: NAV,
        navbar: nav,
        footer,
        head: `<meta name="referrer" content="${o.noReferrer ? 'no-referrer' : 'strict-origin-when-cross-origin'}">
${appIcon.headTags({ site: 'quest' })}
${seo.feedLinkTags({ rss: '/feed.xml', atom: '/feed.atom', json: '/feed.json', title: 'OpenVibe.Quest: new public quests' })}
<link rel="stylesheet" href="${asset('css/app.css')}">
${(o.localStyles || []).map((rel) => `<link rel="stylesheet" href="${esc(asset(rel))}">`).join('\n')}
<!-- The shared showcase stylesheet on every page, not only the home: inner pages use its buttons (sc-btn), and without it a sign-in button drew as a bare link (phone sweep, 2026-11-01). It is scoped to its own sc- classes. -->
${[...new Set(['showcase.css', ...(o.styles || [])])].map((name) => `<link rel="stylesheet" href="${esc(ovServe.url(name))}">`).join('\n')}
${render(scripts)}
<meta name="ov-boost" content="quest@${esc(RELEASE)}">
<script src="${ovServe.url('boost.js')}" data-main="#main" defer></script>`,
        body: `<a class="skip" href="#main">Skip to content</a>
<div id="navbar-mount"></div>
<noscript><div class="account-bar" role="navigation" aria-label="Account">${render(account)}</div></noscript>
<main id="main" class="page"${o.viewOpen ? ` data-ov-view-open="${esc(o.viewOpen)}"` : ''}${fold ? ` data-ov-fold-root="${esc(pathNow.split('?')[0])}"` : ''}>
${render(crumbs)}
${render(o.body)}
${o.path === '/' ? frame.shipped({ service: 'quest', title: `Recently shipped on ${SITE_NAME}` }) : ''}
</main>
<script>
window.__OV_PAGE = ${JSON.stringify({ navbar: nav, footer }).replace(/</g, '\\u003c')};
document.addEventListener('DOMContentLoaded', function () {
  try { if (window.OpenVibeFooter) OpenVibeFooter.init(window.__OV_PAGE.footer); } catch (e) { /* the Frame is optional */ }
});
// A Boost move brings a new <main>: nothing watches its blocks, so a page that came in folded opens them all.
document.addEventListener('ov:boost:load', function () { if (window.OVFold) OVFold.openAll(); });
</script>`,
    });
    // The fold's head line is the shell's own since openvibe-shared 4.583.0 (on every page, after the stylesheets, for
    // the footer's block): a second copy here was one more blocking request on the home that did nothing. A page that asks
    // to fold says so when the shell stops printing that line in <head>, rather than losing the fold with no signal.
    if (fold) mustFind(doc.slice(0, doc.indexOf('</head>')), `<script src="${FOLD_FIRST}"></script>`, 'the fold\'s head line in <head> (openvibe-shared/shell)');
    return doc;
}

function render(v) { return require('./html').render(v); }

/** Send a page; a page rendered for a signed-in person is private and never cached. */
function send(res, status, o) {
    // A page rendered for a signed-in person names them in the account bar: never shared caches.
    const personal = o.viewer && o.viewer.kind === 'user';
    if (!res.get('Cache-Control')) res.set('Cache-Control', !personal && o.cache ? o.cache : cache.htmlHeaders({ private: true }));
    res.set('Vary', 'Cookie');
    // The page names its Markdown twin (openvibe-shared/agent-layer) and the site's llms.txt.
    if (o.agentLayer) {
        const canonical = `${o.config.baseUrl}${String(o.path || '/').split('?')[0]}`;
        res.set('Link', require('openvibe-shared/agent-layer').linkHeaderTags(canonical, `${o.config.baseUrl}/llms.txt`).header);
    }
    res.status(status).type('html').send(renderPage(o));
}

module.exports = { FOLD_FIRST, renderPage, send, asset, assetVersion, setRelease, mustReplace, SITE_NAME, NETWORK_URL, NAV, raw, html };
