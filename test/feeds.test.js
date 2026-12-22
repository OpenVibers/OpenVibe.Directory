'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createStore}=require('../server/sources');
const {createApp}=require('../server/app');

const assertAtomRfc4287 = (xml, name, url) => {
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/, 'Atom root');
    assert.ok(xml.includes(`<author><name>${name}</name><uri>${url}</uri></author>`), 'feed-level author');
    assert.match(xml, /<updated>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z<\/updated>/, 'feed updated');
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
    assert.ok(entries.length > 0, 'Atom entries');
    for (const e of entries) {
        assert.match(e, /<id>[^<]+<\/id>/, 'entry id');
        assert.match(e, /<title>[^<]+<\/title>/, 'entry title');
        assert.match(e, /<link href="https?:\/\/[^"]+"\/>/, 'entry link');
        assert.match(e, /<updated>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z<\/updated>/, 'entry updated');
    }
};

test('feed.xml, feed.atom and feed.json list newest public listings only, with cache validators and head links', async () => {
  const store=createStore({fetchImpl:async()=>({ok:false,status:503})});store.start=()=>{};
  const pub=(kind,id,name,checked)=>({kind,id,slug:id,name,description:`About ${name}`,website:'https://example.com/',last_checked:checked,sources:[{url:'https://example.com/',checked_at:checked}]});
  store.state.entries.set('sites',[
    pub('sites','older','Older site','2026-12-15T10:00:00.000Z'),
    {...pub('sites','hidden','Hidden draft','2026-12-18T10:00:00.000Z'),hidden:true},
    {...pub('sites','invisible','Invisible listing','2026-12-18T11:00:00.000Z'),visible:false},
    {...pub('sites','draft','Draft listing','2026-12-18T12:00:00.000Z'),status:'draft'},
    {...pub('sites','private','Private listing','2026-12-18T12:15:00.000Z'),private:true},
    {...pub('sites','private-status','Private status listing','2026-12-18T12:30:00.000Z'),status:'private'},
  ]);
  store.state.entries.set('models',[pub('models','newer','Newer model','2026-12-16T10:00:00.000Z')]);
  const server=createApp({store}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const base=`http://127.0.0.1:${server.address().port}`;
    const rss=await fetch(base+'/feed.xml');
    assert.equal(rss.status,200);
    assert.match(rss.headers.get('content-type'),/^application\/rss\+xml/);
    assert.equal(rss.headers.get('cache-control'),'public, max-age=300');
    assert.ok(rss.headers.get('etag'));
    const rtext=await rss.text();
    assert.match(rtext,/<rss version="2\.0"/);
    assert.ok(rtext.includes('<title>Newer model</title>')&&rtext.includes('<title>Older site</title>'));
    assert.ok(rtext.indexOf('Newer model')<rtext.indexOf('Older site'),'newest first');
    assert.ok(!/Hidden draft|Invisible listing|Draft listing|Private listing|Private status listing/.test(rtext),'non-public listings stay out');
    assert.deepEqual([...rtext.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<\/item>/g)].map(m=>m[1]),['Newer model','Older site'],'RSS newest-first order');
    const atom=await fetch(base+'/feed.atom');
    assert.equal(atom.status,200);
    assert.match(atom.headers.get('content-type'),/^application\/atom\+xml/);
    assert.equal(atom.headers.get('cache-control'),'public, max-age=300');
    assert.ok(atom.headers.get('etag'));
    const atext=await atom.text();
    assert.match(atext,/<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/);
    assert.ok(atext.includes('<title>Newer model</title>')&&!atext.includes('Hidden draft'));
    assert.ok(!/Private listing|Private status listing/.test(atext),'Atom excludes private listings');
    assert.deepEqual([...atext.matchAll(/<entry>[\s\S]*?<title(?: [^>]*)?>([\s\S]*?)<\/title>[\s\S]*?<\/entry>/g)].map(m=>m[1]),['Newer model','Older site'],'Atom matches RSS order');
    assertAtomRfc4287(atext,'OpenVibe.Directory','https://openvibe.directory/');
    assert.strictEqual(atext, await (await fetch(base+'/feed.atom')).text(), 'Atom is stable between calls');
    const cached=await fetch(base+'/feed.atom',{headers:{'if-none-match':atom.headers.get('etag')}});
    assert.equal(cached.status,304);
    const json=await fetch(base+'/feed.json');
    assert.equal(json.status,200);
    assert.match(json.headers.get('content-type'),/^application\/feed\+json/);
    assert.equal(json.headers.get('cache-control'),'public, max-age=300');
    assert.ok(json.headers.get('etag'));
    const jtext=await json.text();
    const jbody=JSON.parse(jtext);
    assert.equal(jbody.version,'https://jsonfeed.org/version/1.1');
    assert.equal(jbody.title,'OpenVibe.Directory: newest listings');
    assert.equal(jbody.feed_url,'https://openvibe.directory/feed.json');
    assert.equal(jbody.home_page_url,'https://openvibe.directory/');
    assert.equal(jbody.items.length,2);
    assert.equal(jbody.items[0].title,'Newer model');
    assert.equal(jbody.items[1].title,'Older site');
    assert.ok(jbody.items.every(it=>/^https:\/\/openvibe\.directory\/entries\//.test(it.url)));
    assert.ok(!/Hidden draft|Invisible listing|Draft listing|Private listing|Private status listing/.test(jtext),'non-public listings stay out');
    assert.deepEqual(jbody.items.map(it=>it.title),['Newer model','Older site'],'JSON Feed matches RSS/Atom order');
    const cachedJson=await fetch(base+'/feed.json',{headers:{'if-none-match':json.headers.get('etag')}});
    assert.equal(cachedJson.status,304);
    for(const p of ['/','/kinds/sites']){
      const page=await fetch(base+p).then(r=>r.text());
      assert.ok(page.includes('<link rel="alternate" type="application/rss+xml" title="OpenVibe.Directory: newest listings" href="/feed.xml">'),p+' RSS head link');
      assert.ok(page.includes('<link rel="alternate" type="application/atom+xml" title="OpenVibe.Directory: newest listings" href="/feed.atom">'),p+' Atom head link');
      assert.ok(page.includes('<link rel="alternate" type="application/feed+json" title="OpenVibe.Directory: newest listings" href="/feed.json">'),p+' JSON Feed head link');
    }
    const llms=await fetch(base+'/llms.txt').then(r=>r.text());
    assert.ok(llms.includes('Feeds: RSS https://openvibe.directory/feed.xml · Atom https://openvibe.directory/feed.atom · JSON Feed https://openvibe.directory/feed.json'));
  }finally{server.close();}
});

test('feed.xml, feed.atom and feed.json cap at the 50 newest public listings in identical order', async () => {
  const store=createStore({fetchImpl:async()=>({ok:false,status:503})});store.start=()=>{};
  const baseMs=Date.parse('2026-12-01T00:00:00.000Z');
  const pub=(i)=>({kind:'sites',id:`listing-${i}`,slug:`listing-${i}`,name:`Listing ${i}`,description:`About Listing ${i}`,website:'https://example.com/',last_checked:new Date(baseMs+i*60000).toISOString(),sources:[{url:'https://example.com/',checked_at:new Date(baseMs+i*60000).toISOString()}]});
  store.state.entries.set('sites',Array.from({length:55},(_,i)=>pub(i)));
  const server=createApp({store}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const base=`http://127.0.0.1:${server.address().port}`;
    const expected=Array.from({length:50},(_,i)=>`Listing ${54-i}`);
    const rtext=await fetch(base+'/feed.xml').then(r=>r.text());
    const atext=await fetch(base+'/feed.atom').then(r=>r.text());
    const jbody=await fetch(base+'/feed.json').then(r=>r.json());
    const rssTitles=[...rtext.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<\/item>/g)].map(m=>m[1]);
    const atomTitles=[...atext.matchAll(/<entry>[\s\S]*?<title(?: [^>]*)?>([\s\S]*?)<\/title>[\s\S]*?<\/entry>/g)].map(m=>m[1]);
    assert.deepEqual(rssTitles,expected,'RSS keeps newest 50 in order');
    assert.deepEqual(atomTitles,expected,'Atom keeps newest 50 in order');
    assert.deepEqual(jbody.items.map(it=>it.title),expected,'JSON Feed keeps newest 50 in order');
    assert.deepEqual(rssTitles,atomTitles,'RSS and Atom order agree');
    assert.deepEqual(atomTitles,jbody.items.map(it=>it.title),'Atom and JSON order agree');
    assert.ok(!/Listing 4</.test(rtext)&&!/Listing 4</.test(atext)&&!jbody.items.some(it=>it.title==='Listing 4'),'older listings beyond the cap are dropped from every format');
  }finally{server.close();}
});
