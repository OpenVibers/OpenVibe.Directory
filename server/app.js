'use strict';
const crypto=require('node:crypto');
const express=require('express');
const seo=require('openvibe-shared/seo');
const path=require('node:path');
const {createStore,kinds}=require('./sources');
const v=require('./views');
const {createAuth,writeGuard}=require('./people');
const descriptor=require('./agent-descriptor');
const openapi=require('./public-openapi');
const {createAnalyticsCollector}=require('./analytics');
// Crawlers and AI agents (the same list as openvibe-shared seo.isCrawler, 4.333.0): ChatGPT-User, Google-Extended and
// meta-externalagent carry no "bot" and were sent to silent sign-in (the network SEO pass, 11-21).
const CRAWLER=/bot|crawl|spider|slurp|archiver|headless|preview|facebookexternalhit|embedly|gptbot|chatgpt-user|oai-searchbot|claude|anthropic|perplexity|ccbot|google-extended|applebot|amazonbot|meta-external|bytespider|youbot|cohere-ai|diffbot|yandex|baiduspider|petalbot|ahrefs|semrush/i;
function createApp({store=createStore(),peopleStore=null,auth=createAuth(),env=process.env,fetchImpl=undefined,log=console,analytics=undefined}={}){
  const app=express();app.disable('x-powered-by');
  // GET /metrics (loopback only: Prometheus on the host), the HTTP middleware first, process metrics and release_info.
  const release=require('openvibe-shared/release').createRelease({service:'directory',root:path.join(__dirname,'..')});
  require('openvibe-shared/metrics').instrument(app,{service:'directory',release:release.release});
  app.use((_q,r,next)=>{r.set('X-Content-Type-Options','nosniff');r.set('Referrer-Policy','strict-origin-when-cross-origin');next();});
  // Analytics P1 (plan-analytics-1219): one bounded event per finished request, env-gated and inert when unconfigured.
  const collector=analytics===undefined?createAnalyticsCollector({env,fetchImpl,log}):analytics;
  app.locals.analytics=collector;
  if(collector)app.use(collector);
  // Discover the public read API without changing the established HTML and Markdown routes.
  require('openvibe-shared/agent-layer').mount(app,{descriptor,auto:false});
  app.use(express.static(path.join(__dirname,'../public')));
  app.use('/shared',require('openvibe-shared/serve').handler());
  if(auth)app.use('/auth',auth.router(express));
  app.get('/api/health',(_q,r)=>r.json({status:'ok',service:'directory'}));
  // Search Console (12-09): the old legal addresses were 404s; they move to the network's legal pages, as the footer links.
  const LEGAL={'/privacy':'privacy','/terms':'tos','/tos':'tos','/dmca':'dmca'};
  app.get(Object.keys(LEGAL),(q,r)=>r.redirect(301,`https://openvibe.live/${LEGAL[q.path]}`));
  // The JSON API is for programs, not a page to list: search engines crawled it and listed it as "not indexed".
  app.use('/api/v1',(_q,r,next)=>{r.set('X-Robots-Tag','noindex');next();});
  // Readiness in openvibe-shared/ready's shape (12-05: the status page counted the ad-hoc {status:'ok'} as degraded): the
  // directory's sources list, and (optional) the people store answers.
  const ready=require('openvibe-shared/ready').createReadiness({service:'directory',release:release.release,checks:[
    {name:'sources',required:true,cacheMs:30000,check:()=>Array.isArray(store.list())||'the source store did not answer'},
    {name:'people',required:false,cacheMs:30000,check:async()=>{if(!peopleStore)return require('openvibe-shared/ready').skip('people store not configured');return typeof peopleStore.ping!=='function'||(await peopleStore.ping())!==false||'people store did not answer';}},
  ]});
  app.get('/api/ready',ready.handler);
  app.get('/release.json',release.handler);
  const all=()=>store.list();
  const counts=()=>Object.fromEntries(Object.keys(kinds).map(k=>[k,store.list(k).length]));
  const find=(kind,slug)=>store.list(kind).find(e=>e.slug===slug);
  const search=(q,kind)=>{const terms=String(q||'').toLowerCase().trim().slice(0,120);const rows=kind?store.list(kind):all();return !terms?rows:rows.filter(e=>`${e.name} ${e.description} ${e.kind} ${e.group||''} ${e.provider||''} ${(e.topics||[]).join(' ')}`.toLowerCase().includes(terms));};
  const twin=(html,path)=>require('openvibe-shared/agent-layer').markdownTwin({html,canonical:`https://openvibe.directory${path}`});
  const wantsMarkdown=(q,named=false)=>named||String(q.query.format||'')==='markdown'||q.accepts(['html','text/markdown'])==='text/markdown';
  // The site itself and the page on it, in the shared shape every OpenVibe site uses: one @id, one publisher (the
  // network's Organization), so a search engine sees one OpenVibe and not sixty-five sites. The SearchAction names the
  // site's own search, which exists (/search?q=), because a rule that names a route nobody can fetch is worse than none.
  const homeHtml=()=>v.page('Directories',v.home(kinds,counts(),all()),'/',[
    seo.jsonLd.website({name:'OpenVibe.Directory',url:'https://openvibe.directory',description:v.DESCRIPTION,searchUrl:'https://openvibe.directory/search?q={q}'}),
    seo.jsonLd.webPage({name:'Directories',url:'https://openvibe.directory/',description:v.DESCRIPTION,siteUrl:'https://openvibe.directory'}),
  ]);
  const kindHtml=(kind,page)=>v.page(kinds[kind],v.listing(kind,kinds[kind],store.list(kind),'',{page,counts:counts(),kinds}),`/kinds/${kind}`);
  const subject=q=>q.user&&typeof q.user.subject_id==='string'&&q.user.subject_id.startsWith('usr_')?q.user.subject_id:null;
  const signedIn=(q,r,next)=>{if(!auth||!peopleStore)return r.status(503).json({error:'people.unavailable'});return auth.requireAuth()(q,r,()=>subject(q)?next():r.status(403).json({error:'identity.invalid'}));};
  const handle=fn=>(q,r,next)=>Promise.resolve(fn(q,r)).catch(next);
  app.get('/people/me',auth?auth.optionalAuth():(_q,_r,next)=>next(),handle(async(q,r)=>{r.set('Cache-Control','private, no-store');r.set('X-Robots-Tag','noindex, nofollow');if(!auth||!peopleStore)return r.status(503).send('People listings are temporarily unavailable.');if(!subject(q))return r.redirect('/auth/login?next=/people/me');const row=await peopleStore.get(subject(q));r.send(v.page('Your listing',v.peopleForm(row),'/people/me'));}));
  app.get('/api/v1/people/me',signedIn,handle(async(q,r)=>{r.set('Cache-Control','private, no-store');r.json({listing:await peopleStore.get(subject(q))});}));
  app.put('/api/v1/people/me',signedIn,writeGuard,express.json({limit:'4kb'}),handle(async(q,r)=>{const row=await peopleStore.put(subject(q),q.body);return row?r.json({listing:row}):r.status(400).json({error:'listing.invalid'});}));
  app.delete('/api/v1/people/me',signedIn,writeGuard,handle(async(q,r)=>{await peopleStore.remove(subject(q));r.status(204).end();}));
  app.get('/api/v1/kinds',(_q,r)=>r.json({kinds:Object.entries(kinds).map(([id,name])=>({id,name,count:counts()[id]})),last_checked:store.state.refreshed_at,status:store.state.status}));
  app.get('/api/v1/entries',(q,r)=>{const kind=String(q.query.kind||'');if(kind&&!kinds[kind])return r.status(400).json({error:'invalid_kind'});const page=Math.max(1,Math.min(1000,Number(q.query.page)||1)),limit=50;const rows=search(q.query.q,kind);r.json({count:rows.length,page,entries:rows.slice((page-1)*limit,page*limit)});});
  app.get('/api/v1/entries/:kind/:slug',(q,r)=>{const e=find(q.params.kind,q.params.slug);return e?r.json(e):r.status(404).json({error:'entry.not_found'});});
  app.get(descriptor.openapi,(_q,r)=>r.set('Cache-Control','public, max-age=3600').json(openapi));
  app.get(descriptor.docs,(_q,r)=>r.set('Cache-Control','public, max-age=3600').send(v.page('Directory API',`
    <article class="ov-card"><h1>Directory API</h1>
    <p>Search public, source-linked listings and see when each entry was last checked. These reads do not require an account or token.</p>
    <h2>Read listings</h2><ul>
    <li><a href="/api/v1/kinds"><code>GET /api/v1/kinds</code></a> lists the directory kinds, counts and the last refresh.</li>
    <li><a href="/api/v1/entries?kind=sites&amp;page=1"><code>GET /api/v1/entries</code></a> lists up to 50 entries per page. Use <code>kind</code> to select a directory and <code>q</code> to search. <code>count</code> counts all matches, not just the current page.</li>
    <li><code>GET /api/v1/entries/{kind}/{slug}</code> reads one listing. Reuse the kind and slug from the search response.</li>
    </ul><p>Entries include the source URLs and their checked dates. A missing entry returns 404; an unknown kind in a search returns 400.</p>
    <p><a href="${descriptor.openapi}">OpenAPI description</a> · <a href="/.well-known/agent.json">Agent descriptor</a></p></article>`,descriptor.docs)));
  // Every crawler and AI welcome, with the content signals (openvibe-shared/seo, plan-crawl-1206 item 2).
  app.get('/robots.txt',(_q,r)=>r.type('text/plain').set('Cache-Control','public, max-age=3600').send(require('openvibe-shared/seo').robotsTxt({ sitemaps: ['https://openvibe.directory/sitemap.xml'] })));
  app.get('/llms.txt',(_q,r)=>r.type('text').send('# OpenVibe.Directory\n\nSource-linked listings with last checked dates.\n\n'+Object.entries(kinds).map(([id,name])=>`- [${name}](https://openvibe.directory/kinds/${id}): ${store.list(id).length} entries`).join('\n')+'\n\nFeeds: RSS https://openvibe.directory/feed.xml · Atom https://openvibe.directory/feed.atom · JSON Feed https://openvibe.directory/feed.json\n\nJSON: '+descriptor.home+descriptor.api+'\nAPI docs: '+descriptor.home+descriptor.docs+'\nOpenAPI: '+descriptor.home+descriptor.openapi+'\nAgent descriptor: '+descriptor.home+'/.well-known/agent.json\n\n## Command line\n\nPublic JSON and Markdown with curl and jq:\n\n```sh\ncurl -fsS \"https://openvibe.directory/api/v1/kinds\" | jq \".kinds\"\ncurl -fsS \"https://openvibe.directory/api/v1/entries?kind=sites&page=1\" | jq \".entries[0] | {name, website, last_checked}\"\ncurl -fsS -H \"Accept: text/markdown\" \"https://openvibe.directory/kinds/sites\" | head -20\n```\n'));
  // The full text for language models (SEO-33): each directory llms.txt lists, as Markdown from its own page (11-28:
  // /llms-full.txt was a 404 to agents, tools/llms-check.js).
  app.get('/llms-full.txt',(_q,r)=>{
    const seo=require('openvibe-shared/seo'),twin=require('openvibe-shared/agent-layer').markdownTwin;
    const sections=Object.entries(kinds).map(([id,name])=>({title:name,url:`/kinds/${id}`,body:twin({html:v.page(name,v.listing(id,name,store.list(id),'',{counts:counts(),kinds}),`/kinds/${id}`),canonical:`https://openvibe.directory/kinds/${id}`}).replace(/^---[\s\S]*?\n---\n/,'').trim()}));
    r.type('text').set('Cache-Control','public, max-age=3600').send(seo.llmsFull({site:{name:'OpenVibe.Directory',url:'https://openvibe.directory'},summary:'Source-linked listings with last checked dates.',sections,maxBytes:900000}));
  });
  app.get('/sitemap.xml',(_q,r)=>{const paths=['/',descriptor.docs,...Object.keys(kinds).map(k=>`/kinds/${k}`),...all().map(v.entryPath)];r.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+paths.map(p=>`<url><loc>https://openvibe.directory${v.esc(p)}</loc></url>`).join('')+'</urlset>');});
  // The newest public listings, as RSS, Atom and JSON Feed through openvibe-shared/seo.feedXml.
  const isPublicEntry=(e)=>Boolean(e&&e.name&&e.kind&&kinds[e.kind]&&e.hidden!==true&&e.visible!==false&&e.private!==true&&!['draft','hidden','private'].includes(String(e.status||'').toLowerCase()));
  const feedItems=()=>all().filter(isPublicEntry).sort((a,b)=>String(b.last_checked||'').localeCompare(String(a.last_checked||''))).slice(0,50).map(e=>({
    title:String(e.name).slice(0,160),
    link:`https://openvibe.directory${v.entryPath(e)}`,
    guid:`urn:openvibe.directory:${e.kind}:${e.id}`,
    description:String(e.description||`${e.name} in ${kinds[e.kind]}.`).replace(/\s+/g,' ').trim().slice(0,500),
    ...(e.last_checked?{published:e.last_checked,updated:e.last_checked}:{}),
  }));
  const sendFeed=(q,r,format)=>{
    const items=feedItems();
    const updated=items.reduce((max,it)=>{const d=it.updated||it.published;const t=d?Date.parse(d):NaN;return Number.isFinite(t)&&(!max||t>Date.parse(max))?new Date(t).toISOString():max;},null)||'1970-01-01T00:00:00.000Z';
    const xml=seo.feedXml({
      title:'OpenVibe.Directory: newest listings',
      link:'https://openvibe.directory/',
      description:'The newest public listings on OpenVibe.Directory, with their sources and last checked dates.',
      language:'en',
      publisher:{name:'OpenVibe.Directory',url:'https://openvibe.directory/'},
      updated,
      selfUrl:`https://openvibe.directory/feed.${format==='rss'?'xml':format==='atom'?'atom':'json'}`,
      items,
    },{format});
    const etag=`"${crypto.createHash('sha256').update(xml).digest('hex').slice(0,32)}"`;
    r.type(format==='rss'?'application/rss+xml':format==='atom'?'application/atom+xml':'application/feed+json').set('Cache-Control','public, max-age=300').set('ETag',etag);
    const inm=q.headers['if-none-match'];
    if(inm&&String(inm).split(',').some(t=>t.trim()===etag||t.trim()===`W/${etag}`))return r.status(304).end();
    return r.send(xml);
  };
  app.get('/feed.xml',(q,r)=>sendFeed(q,r,'rss'));
  app.get('/feed.atom',(q,r)=>sendFeed(q,r,'atom'));
  app.get('/feed.json',(q,r)=>sendFeed(q,r,'json'));
  app.get('/',auth?auth.optionalAuth():(_q,_r,next)=>next(),(q,r)=>{
    r.set('Cache-Control','private, no-store');r.vary('Accept');r.vary('Cookie');
    if(wantsMarkdown(q))return r.type('text/markdown; charset=utf-8').send(twin(homeHtml(),'/'));
    const browser=/\btext\/html\b/.test(q.get('accept')||'')&&!CRAWLER.test(q.get('user-agent')||'');
    const guest=/(?:^|;\s*)ov_sso_hint=guest(?:;|$)/.test(q.get('cookie')||'');
    if(auth&&!q.user&&browser&&!guest&&q.query.sso!=='none')return r.redirect(302,'/auth/login?silent=1');
    return r.send(homeHtml());
  });
  app.get('/index.md',(q,r)=>{r.vary('Accept');r.type('text/markdown; charset=utf-8').set('Cache-Control','public, max-age=300').send(twin(homeHtml(),'/'));});
  app.get('/search',(q,r)=>{const kind=String(q.query.kind||'');if(kind&&!kinds[kind])return r.status(404).send(v.notFound('kind'));const term=String(q.query.q||'').slice(0,120);const rows=search(term,kind).slice(0,1200);r.send(v.page('Search directory',v.listing(kind||'all','Search directory',rows,term,{page:q.query.page,counts:counts(),kinds}),`/search?q=${encodeURIComponent(term)}`));});
  app.get('/kinds/:kind',(q,r)=>{
    const raw=q.params.kind;const named=raw.endsWith('.md');const kind=named?raw.slice(0,-3):raw;if(!kinds[kind])return r.status(404).send(v.notFound('kind'));
    r.vary('Accept');if(wantsMarkdown(q,named))return r.type('text/markdown; charset=utf-8').send(twin(kindHtml(kind,q.query.page),`/kinds/${kind}`));
    r.send(kindHtml(kind,q.query.page));
  });
  app.get('/entries/:kind/:slug',(q,r)=>{
    const named=q.params.slug.endsWith('.md');const slug=named?q.params.slug.slice(0,-3):q.params.slug;const e=find(q.params.kind,slug);if(!e)return r.status(404).send(v.notFound('entry'));
    r.vary('Accept');const path=`/entries/${e.kind}/${encodeURIComponent(e.slug)}`;
    if(wantsMarkdown(q,named))return r.type('text/markdown; charset=utf-8').send(v.markdown(e));
    r.send(v.page(e.name,v.detail(e),path,[{'@context':'https://schema.org','@type':e.kind==='businesses'?'LocalBusiness':e.kind==='people'?'Person':'Thing',name:e.name,description:e.description,url:`https://openvibe.directory${path}`,dateModified:e.last_checked,sameAs:e.sources.map(s=>s.url)}]));
  });
  // A browser gets the not-found page in the site's own frame; other clients the short text.
  app.use((q,r)=>/\btext\/html\b/.test(q.get('accept')||'')?r.status(404).send(v.notFound('page')):r.status(404).type('text').send('Not found'));
  store.start();
  return app;
}
module.exports={createApp};
