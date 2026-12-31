// Runs only against the isolated Preview database. Never uses a real account or sends mail.
"use strict";
const assert=require("node:assert/strict"),crypto=require("node:crypto");
const {database}=require("./serverless/db.cjs");
const {passwordHash,sha,now}=require("./serverless/auth.cjs");
const {createHandler}=require("./serverless/handler.cjs");
const domain=require("./domain.js");
if(process.env.VERCEL_ENV!=="preview"||!process.env.DB_USER?.endsWith(".sf_preview")||process.env.STOREFLOW_SERVERLESS!=="1"){
 console.error("Refusing to run database smoke test outside the isolated preview");process.exit(1);
}
const db=database(),handler=createHandler({getDb:()=>db,development:false});
const nonce=crypto.randomUUID(),ip="preview-smoke-"+nonce;
const accounts=[0,1].map(n=>({id:crypto.randomUUID(),email:"smoke-"+nonce+"-"+n+"@example.invalid",password:crypto.randomBytes(24).toString("hex"),salt:crypto.randomBytes(16).toString("hex")}));
async function call(path,method="GET",body,token,store,expected=200){
 let status,output;
 const res={setHeader(){},set statusCode(value){status=value},end(value){output=JSON.parse(value)}};
 await handler({url:"/api"+path,method,body,headers:{"x-vercel-forwarded-for":ip,...(token?{authorization:"Bearer "+token}:{}),...(store?{"x-store-id":store}:{})}},res);
 assert.equal(status,expected,path+" status");return output;
}
async function cleanup(){
 for(const a of accounts) await db.transaction(async c=>{
  for(const t of ["sf_shifts","sf_audit","sf_members","sf_store_data"])await c.run("DELETE FROM "+t+" WHERE store_id=?",[a.id]);
  await c.run("DELETE FROM sf_stores WHERE store_id=?",[a.id]);
  for(const t of ["sf_sessions","sf_auth_codes","sf_verified_accounts","sf_workspaces","sf_accounts"])await c.run("DELETE FROM "+t+" WHERE account_id=?",[a.id]);
 });
 for(const key of ["login:"+ip,...accounts.map(a=>"login:"+a.email)])await db.run("DELETE FROM sf_serverless_limits WHERE rate_key=?",[sha(key)]);
}
(async()=>{
 try{
  await call("/health");
  for(const a of accounts){
   const hash=await passwordHash(a.password,a.salt);
   await db.transaction(async c=>{
    await c.run("INSERT INTO sf_accounts(account_id,email,salt,password_hash) VALUES (?,?,?,?)",[a.id,a.email,a.salt,hash]);
    await c.run("INSERT INTO sf_workspaces(account_id,revision,state_json) VALUES (?,0,?)",[a.id,JSON.stringify(domain.fresh())]);
    await c.run("INSERT INTO sf_verified_accounts(account_id,verified_at) VALUES (?,?)",[a.id,now()]);
   });
  }
  const [a,b]=accounts;
  await call("/auth/login","POST",{email:a.email,password:"invalid-password-123"},null,null,401);
  const {token:ta}=await call("/auth/login","POST",{email:a.email,password:a.password});
  const {token:tb}=await call("/auth/login","POST",{email:b.email,password:b.password});
  let ws=await call("/workspace","GET",null,ta);
  const state=domain.upsertProduct(ws.state,{id:"smoke-pencil",name:"Synthetic pencil",sku:"SMOKE-PENCIL",category:"Test",price:200,cost:100,stock:10,reorder:1});
  ws=await call("/workspace","PUT",{revision:ws.revision,state},ta);
  assert.equal(ws.state.products.length,1);
  assert.equal((await call("/workspace","GET",null,ta)).state.products[0].id,"smoke-pencil");
  assert.equal((await call("/workspace","GET",null,tb)).state.products.length,0);
  await call("/workspace","GET",null,tb,a.id,403);
  await call("/auth/logout","POST",{},ta);
  await call("/auth/profile","GET",null,ta,null,401);
  await call("/auth/logout","POST",{},tb);
  console.log("PASS isolated TiDB: invalid and valid login, persistence, account isolation, logout.");
 }finally{await cleanup()}
})().then(()=>process.exit(0),e=>{console.error("Preview database smoke test failed:",e.code||e.name);process.exit(1)});
