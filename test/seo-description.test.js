'use strict';
// The site describes itself once, and the sentence is the same everywhere: in the head's metadata, in the
// structured data and in the page. The shared helper shortens a description at 160 characters - on a word boundary,
// with an ellipsis - so a description longer than that reaches a crawler cut in half, and the sentence is gone.
// The description is therefore written to fit, and this test holds it there: the metadata carries the whole
// sentence, the shortened form and the full text are the same thing, and the structured data carries it too.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const seo=require('openvibe-shared/seo');
const {createStore}=require('../server/sources');
const {createApp}=require('../server/app');
const {DESCRIPTION}=require('../server/views');

/** The description the head carries. */
const metaDescription=(html)=>{
  const m=html.match(/<meta name="description" content="([^"]*)">/);
  return m?m[1]:null;
};

/** The JSON-LD blocks on a page, parsed. */
const blocks=(html)=>[...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m)=>JSON.parse(m[1]));

test('the metadata carries the site description whole',async()=>{
  const store=createStore({fetchImpl:async()=>({ok:false,status:503})});store.start=()=>{};
  const server=createApp({store}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const base=`http://127.0.0.1:${server.address().port}`;
    const html=await fetch(base+'/').then(r=>r.text());
    const meta=metaDescription(html);
    assert.ok(meta,'the page carries a description');
    // The intended shortened form: the shared helper's own, and the whole sentence.
    assert.equal(meta,seo.clip(DESCRIPTION,160),'the metadata is the shared description in its shortened form');
    assert.equal(meta,DESCRIPTION,'and the sentence is whole: nothing was cut off');
    assert.ok(!meta.includes('…'),'no ellipsis: the sentence was not cut');
    assert.ok(DESCRIPTION.length<=160,'the description fits the 160 characters the plan allows');
    // And the same sentence everywhere else it is read.
    const og=html.match(/<meta property="og:description" content="([^"]*)">/);
    assert.ok(og&&og[1]===DESCRIPTION,'the shared card carries it too');
    const nodes=blocks(html);
    const site=nodes.find(n=>n['@type']==='WebSite');
    const page=nodes.find(n=>n['@type']==='WebPage');
    assert.equal(site.description,DESCRIPTION,'the site node carries the same sentence');
    assert.equal(page.description,DESCRIPTION,'and the page on it does too');
  }finally{server.close();}
});
