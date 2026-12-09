'use strict';
// Search Console (12-09): Directory's old legal addresses were 404s and its JSON API was listed as "not indexed" pages.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createStore}=require('../server/sources');
const {createApp}=require('../server/app');
test('old legal addresses move to the network legal pages, and the JSON API says noindex',async()=>{
  const store=createStore({fetchImpl:async()=>({ok:false,status:503})});store.start=()=>{};
  const server=createApp({store}).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base=`http://127.0.0.1:${server.address().port}`;
  try{
    for(const [from,to] of [['/privacy','privacy'],['/terms','tos'],['/tos','tos'],['/dmca','dmca']]){
      const r=await fetch(base+from,{redirect:'manual'});
      assert.equal(r.status,301,from);assert.equal(r.headers.get('location'),`https://openvibe.live/${to}`);
    }
    const api=await fetch(base+'/api/v1/kinds');
    assert.equal(api.headers.get('x-robots-tag'),'noindex');
    const health=await fetch(base+'/api/health');
    assert.equal(health.headers.get('x-robots-tag'),null,'only the data API');
  }finally{server.close();}
});
