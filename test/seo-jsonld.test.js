'use strict';
// The directory's home page describes the site in the shared shape every OpenVibe site uses: one @id, one publisher (the
// network's Organization) and the page that is part of it. The SearchAction names the site's own search, which exists
// (/search?q=), because a rule that names a route nobody can fetch is worse than none.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createStore}=require('../server/sources');
const {createApp}=require('../server/app');

/** The JSON-LD blocks on a page, parsed. */
const blocks=(html)=>[...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m)=>JSON.parse(m[1]));

test('the home page describes the site and the page on it',async()=>{
  const store=createStore({fetchImpl:async()=>({ok:false,status:503})});store.start=()=>{};
  const server=createApp({store}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const base=`http://127.0.0.1:${server.address().port}`;
    const html=await fetch(base+'/').then(r=>r.text());
    const nodes=blocks(html);
    const site=nodes.find(n=>n['@type']==='WebSite');
    assert.ok(site,'the home page carries the WebSite node');
    assert.equal(site['@id'],'https://openvibe.directory#site');
    assert.equal(site.name,'OpenVibe.Directory');
    assert.equal(site.url,'https://openvibe.directory');
    assert.deepEqual(site.publisher,{'@id':'https://openvibe.network/#org'},'the shared publisher');
    // The search the rule names is a route this site serves.
    const action=site.potentialAction;
    assert.ok(action,'the site has a search action');
    assert.equal(action['@type'],'SearchAction');
    assert.equal(action.target.urlTemplate,'https://openvibe.directory/search?q={search_term_string}');
    const found=await fetch(base+'/search?q=book').then(r=>r.text());
    assert.match(found,/Search directory/,'and the route the rule names answers');
    // One OpenVibe across the network: a page with a WebSite and no Organization gets the shared one - and only one.
    const orgs=nodes.filter(n=>n['@type']==='Organization');
    assert.equal(orgs.length,1,'the shared Organization is on the page, once');
    assert.equal(orgs[0]['@id'],'https://openvibe.network/#org');
    // And the page that is part of the site.
    const page=nodes.find(n=>n['@type']==='WebPage');
    assert.ok(page,'and the page that is part of it');
    assert.deepEqual(page.isPartOf,{'@id':'https://openvibe.directory#site'});
  }finally{server.close();}
});
