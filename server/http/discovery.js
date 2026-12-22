'use strict';

/**
 * Crawl artifacts for openvibe.quest, built with openvibe-shared/seo: robots.txt, sitemap.xml, llms.txt and
 * llms-full.txt, and the home page's JSON-LD. The public pages are for search engines and AI crawlers; sign-in and
 * the API are not.
 *
 * The product extends PAGE_TEXT and publicPages() with its own pages; the routes and headers here stay.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const seo = require('openvibe-shared/seo');
const cache = require('openvibe-shared/cache-policy');
const { asyncRouter } = require('./router');
const catalog = require('../quests/catalog');

const SITE_NAME = 'OpenVibe.Quest';
const DESCRIPTION = 'OpenVibe.Quest — quests and challenges across the network: complete them on the site that set them and earn its badge, with new public quests by feed.';
const DISALLOW = ['/auth/', '/api/', '/me'];

// One line per public page for llms-full.txt. /me is not here: it is a person's own log, never crawled.
const PAGE_TEXT = {
    '/': ['Earn badges for what you do on OpenVibe', 'OpenVibe.Quest: Quests across the whole network. The badges people earn most, the ones nobody holds yet, and how quests work.'],
    '/quests': ['All quests', 'Every OpenVibe quest, grouped by the site whose events each one counts, with the badge it pays and how many people hold it.'],
    '/how-it-works': ['How quests work', 'What OpenVibe.Quest counts, what it stores, and what its rewards are — badges and OpenCoins, never money and never Vibes.'],
    '/updates': ['What shipped on OpenVibe.Quest', 'This site\'s update log, from the network changelog feed.'],
    ...Object.fromEntries(Object.values(catalog.SERIES).map((x) => [`/series/${x.id}`, [x.title, `${x.why} On ${(catalog.SITES[x.site] || {}).name || x.site}.`]])),
    ...Object.fromEntries(catalog.all().map((q) => [`/quests/${q.id}`, [q.title, `${q.why} On ${(catalog.SITES[q.site] || {}).name || q.site}. Reward: the ${q.reward.badge.name} badge${q.reward.item ? `, the ${q.reward.item.name} (${q.reward.item.kind.toLowerCase()}) for your inventory` : ''}${q.reward.coins > 0 ? ` and ${q.reward.coins} OpenCoins` : ''}.`]])),
};

function dayOf(ts) {
    const m = String(ts == null ? '' : ts).match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
}
function siteUpdated() {
    try { return dayOf(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'STATUS.json'), 'utf8')).updated); } catch { return null; }
}

function homeJsonLd(config) {
    const site = String(config.baseUrl).replace(/\/+$/, '');
    return [
        seo.jsonLd.website({ name: SITE_NAME, url: site, description: DESCRIPTION }),
        seo.jsonLd.softwareApp({ name: SITE_NAME, url: site, description: DESCRIPTION, category: 'BusinessApplication', keywords: 'openvibe' }),
        seo.jsonLd.webPage({ name: SITE_NAME, url: `${site}/`, description: DESCRIPTION, siteUrl: site }),
    ];
}

const publicPages = () => [
    { path: '/', changefreq: 'weekly', priority: 1.0 },
    { path: '/quests', changefreq: 'weekly', priority: 0.8 },
    { path: '/how-it-works', changefreq: 'monthly', priority: 0.6 },
    ...Object.values(catalog.SERIES).map((x) => ({ path: `/series/${x.id}`, changefreq: 'monthly', priority: 0.7 })),
    ...catalog.all().map((q) => ({ path: `/quests/${q.id}`, changefreq: 'monthly', priority: 0.7 })),
    { path: '/updates', changefreq: 'daily', priority: 0.5 },
];

function createDiscoveryRoutes(ctx) {
    const { config } = ctx;
    const r = asyncRouter();
    const site = String(config.baseUrl).replace(/\/+$/, '');
    const abs = (p) => `${site}${p}`;
    const TEXT = cache.htmlHeaders({ maxAge: 3600 });
    const commandLine = () => `## Command line

Public quest JSON and Markdown with curl and jq:

\`\`\`sh
curl -fsS "${abs('/api/v1/quests')}" | jq '.quests | length'
curl -fsS "${abs('/api/v1/quests/go-live')}" | jq '{title, event: .steps[0].event_type, reward: .reward.badge.name}'
curl -fsS "${abs('/api/v1/daily')}" | jq '{date, title}'
curl -fsS -H "Accept: text/markdown" "${abs('/how-it-works')}" | head -20
\`\`\`
`;

    r.get('/robots.txt', (_req, res) => {
        res.type('text/plain').set('Cache-Control', TEXT).send(
            '# openvibe.quest: the public pages are for search and AI crawlers; sign-in and the API are not.\n'
            + seo.robotsTxt({ sitemaps: [abs('/sitemap.xml')], disallow: DISALLOW }));
    });

    r.get('/llms.txt', (_req, res) => {
        const llms = seo.llmsTxt({
            name: SITE_NAME,
            summary: 'OpenVibe.Quest: quests and challenges with badges to earn, across the whole network.',
            details: 'Every page is server-rendered and readable without JavaScript.',
            markdown: true,
            base: site,
            sections: [
                { title: 'Start here', links: [
                    { title: 'OpenVibe.Quest', url: abs('/'), note: 'quests and challenges with badges to earn' },
                    { title: 'All quests', url: abs('/quests'), note: 'every quest, grouped by site' },
                    { title: 'How quests work', url: abs('/how-it-works'), note: 'what is counted, what is stored, and the rewards' },
                ] },
                { title: 'The quests', links: catalog.all().map((q) => ({ title: q.title, url: abs(`/quests/${q.id}`), note: `${(catalog.SITES[q.site] || {}).name || q.site} — reward: the ${q.reward.badge.name} badge${q.reward.item ? ` and the ${q.reward.item.name}` : ''}` })) },
                // A JSON API is what an agent came for, not something to skip (AGT-5 review).
                { title: 'API', links: [
                    { title: 'The catalog (JSON)', url: abs('/api/v1/quests'), note: 'every quest, grouped by site' },
                    { title: 'OpenAPI description', url: abs('/openapi.json'), note: 'this service\'s public API' },
                    { title: 'Agent descriptor', url: abs('/.well-known/agent.json'), note: 'API, OpenAPI, MCP and policy' },
                    { title: 'MCP servers', url: abs('/.well-known/mcp.json'), note: 'the OpenVibe network MCP server' },
                ] },
            ],
            optional: [
                { title: 'Sitemap', url: abs('/sitemap.xml') },
                { title: 'Feeds', url: abs('/feed.xml'), note: `RSS, Atom (${abs('/feed.atom')}) and JSON Feed (${abs('/feed.json')}) for new public quests` },
                { title: 'Full text for language models', url: abs('/llms-full.txt') },
                { title: 'Release metadata (JSON)', url: abs('/release.json') },
                { title: 'OpenVibe.Network', url: 'https://openvibe.network', note: 'accounts, apps and grants' },
                { title: 'The OpenVibe network for agents', url: 'https://openvibe.network/agents', note: 'every site and tool, MCP tools and CLI recipes' },
                { title: 'OpenVibe.Services', url: 'https://openvibe.services', note: 'apps, keys and capability grants' },
                { title: 'What shipped on OpenVibe.Quest', url: abs('/updates') },
            ],
        });
        res.type('text/plain').set('Cache-Control', TEXT).send(`${llms}\n${commandLine()}`);
    });

    r.get('/llms-full.txt', (_req, res) => {
        const pages = publicPages().map((p) => ({ url: p.path, title: PAGE_TEXT[p.path][0], text: PAGE_TEXT[p.path][1] }));
        res.type('text/plain').set('Cache-Control', TEXT).send(seo.llmsFull({
            site: SITE_NAME,
            summary: 'Every public page of OpenVibe.Quest, one line each.',
            base: site,
            maxBytes: 64 * 1024,
            sections: [
                { title: 'Pages', pages },
                { title: 'Command line', pages: [{ title: 'curl and jq recipes', url: abs('/llms.txt'), text: commandLine().replace(/^## Command line\n\n/, '') }] },
            ],
        }));
    });

    r.get('/sitemap.xml', (_req, res) => {
        const lastmod = siteUpdated();
        const urls = publicPages().map((e) => ({ loc: abs(e.path), ...(lastmod ? { lastmod } : {}), changefreq: e.changefreq, priority: e.priority }));
        res.type('application/xml').set('Cache-Control', TEXT).send(seo.sitemapXml(urls));
    });

    // New public quests: active production app quests and the first-party catalog, through seo.feedXml (RSS, Atom, JSON Feed).
    const catalogDay = siteUpdated();
    const catalogDate = catalogDay ? `${catalogDay}T00:00:00.000Z` : undefined;
    async function feedItems() {
        const appList = ctx.appQuests ? await ctx.appQuests.listed(100).catch(() => []) : [];
        const apps = appList.filter((q) => q && q.env === 'production' && q.status === 'active').slice(0, 50).map((q) => {
            const created = q.created_at || q.updated_at || catalogDate;
            const updated = q.updated_at || q.created_at || catalogDate;
            return {
                title: String(q.title || 'App quest'),
                link: abs(`/apps/quests/${encodeURIComponent(q.id)}`),
                guid: `urn:openvibe.quest:${q.id}`,
                description: String(q.why || `A quest made by an OpenVibe app: earn the ${q.reward && q.reward.badge ? q.reward.badge.name : q.id} badge.`).replace(/\s+/g, ' ').trim().slice(0, 500),
                ...(created ? { published: created } : {}),
                ...(updated ? { updated } : {}),
                ...(q.app ? { author: String(q.app) } : {}),
            };
        });
        const catalogItems = catalog.all().map((q) => ({
            title: q.title,
            link: abs(`/quests/${encodeURIComponent(q.id)}`),
            guid: `urn:openvibe.quest:${q.id}`,
            description: `${q.why} On ${(catalog.SITES[q.site] || {}).name || q.site}. Reward: the ${q.reward.badge.name} badge.`.replace(/\s+/g, ' ').trim().slice(0, 500),
            ...(catalogDate ? { published: catalogDate, updated: catalogDate } : {}),
        }));
        return [...apps, ...catalogItems].slice(0, 50);
    }
    const sendFeed = (req, res, format) => {
        void (async () => {
            const items = await feedItems();
            const xml = seo.feedXml({
                title: 'OpenVibe.Quest: new public quests',
                link: abs('/quests'),
                description: 'New public quests on OpenVibe.Quest: what each one counts and the badge it pays.',
                language: 'en',
                selfUrl: abs(format === 'rss' ? '/feed.xml' : format === 'atom' ? '/feed.atom' : '/feed.json'),
                items,
            }, { format });
            const etag = `"${crypto.createHash('sha256').update(xml).digest('hex').slice(0, 32)}"`;
            res.type(format === 'rss' ? 'application/rss+xml' : format === 'atom' ? 'application/atom+xml' : 'application/feed+json').set('Cache-Control', 'public, max-age=300').set('ETag', etag);
            const inm = req.headers && req.headers['if-none-match'];
            if (inm && String(inm).split(',').some((t) => t.trim() === etag || t.trim() === `W/${etag}`)) return res.status(304).end();
            return res.send(xml);
        })().catch(() => {
            if (!res.headersSent) res.status(503).type('text/plain').send('Feeds are unavailable right now.');
        });
    };
    r.get('/feed.xml', (req, res) => sendFeed(req, res, 'rss'));
    r.get('/feed.atom', (req, res) => sendFeed(req, res, 'atom'));
    r.get('/feed.json', (req, res) => sendFeed(req, res, 'json'));

    return r;
}

module.exports = { createDiscoveryRoutes, homeJsonLd, publicPages, DESCRIPTION, SITE_NAME };
