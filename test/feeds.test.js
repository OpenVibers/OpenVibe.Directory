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
    assert.ok(!/Hidden draft|Invisible listing|Draft listing/.test(rtext),'non-public listings stay out');
    const atom=await fetch(base+'/feed.atom');
    assert.equal(atom.status,200);
    assert.match(atom.headers.get('content-type'),/^application\/atom\+xml/);
    assert.equal(atom.headers.get('cache-control'),'public, max-age=300');
    assert.ok(atom.headers.get('etag'));
    const atext=await atom.text();
    assert.match(atext,/<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/);
    assert.ok(atext.includes('<title>Newer model</title>')&&!atext.includes('Hidden draft'));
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
    assert.ok(!/Hidden draft|Invisible listing|Draft listing/.test(jtext),'non-public listings stay out');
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
