// Run after tests/api.cjs against the isolated local SQL test harness.
"use strict";
const assert=require("node:assert/strict");
const {passwordHash,mailer}=require("../frontend/serverless/auth.cjs");
const {config}=require("../frontend/serverless/db.cjs");
const domain=require("../frontend/domain.js");
const base="http://127.0.0.1:18766/api";
async function call(path,method="GET",body,token,store,expected=200){
 const r=await fetch(base+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(store?{"X-Store-Id":store}:{})},...(body?{body:JSON.stringify(body)}:{})});const json=await r.json();assert.equal(r.status,expected,path+" "+JSON.stringify(json));return json
}
(async()=>{
 // Known independent PBKDF2 test vector (600k iterations, 32 bytes).
 assert.equal(await passwordHash("SyntheticPassword!23","00112233445566778899aabbccddeeff"),"ec02fd6c0b2932f1525b874c758f4e9c0aca3ee59cf6e00ba8422d6b25dc02ce");
 assert.throws(()=>mailer({MAIL_MODE:"local",OTP_SECRET:"x".repeat(32),MAIL_FROM:"nobody@example.invalid"}),/not configured/);
 assert.throws(()=>config({DB_URL:"jdbc:mysql://example.invalid:4000/storeflow?sslMode=DISABLED",DB_USER:"x",DB_PASSWORD:"x"}),/TLS/);
 const email="smoke-"+Date.now()+"@example.invalid",password="SyntheticPassword!23";
 const reg=await call("/auth/register","POST",{email,password},null,null,201);
 const {token}=await call("/auth/verify","POST",{email,code:reg.developmentCode});
 let snap=await call("/workspace","GET",null,token);
 const state=domain.upsertProduct(snap.state,{id:"test-product",name:"Pencil",sku:"pencil",category:"Test",price:200,cost:100,stock:10,reorder:1});
 snap=await call("/workspace","PUT",{revision:snap.revision,state},token);
 snap=await call("/workspace/operation","POST",{revision:snap.revision,action:"sale",payload:{id:"sale",customer:"Walk-in",items:[{productId:"test-product",qty:3}],discount:100,payment:"CASH"}},token);
 assert.equal(snap.state.sales[0].total,500);
 snap=await call("/workspace/operation","POST",{revision:snap.revision,action:"return",payload:{id:"return",saleId:"sale",reason:"Test return",restock:true}},token);
 assert.equal(snap.state.products[0].stock,10);assert.equal(snap.state.returns[0].total,500);
 await call("/workspace/operation","POST",{revision:snap.revision,action:"return",payload:{id:"duplicate",saleId:"sale",reason:"Duplicate return",restock:true}},token,null,400);
 assert.equal((await call("/stores/shifts","POST",{action:"start"},token)).active,true);
 await call("/stores/shifts","POST",{action:"start"},token,null,400);
 assert.equal((await call("/stores/shifts","POST",{action:"end"},token)).active,false);
 const second=await call("/auth/login","POST",{email,password});const sessions=await call("/auth/sessions","GET",null,token);
 assert.equal(sessions.length,2);const other=sessions.find(s=>!s.current);
 await call("/auth/sessions/"+other.id,"DELETE",null,token);await call("/auth/profile","GET",null,second.token,null,401);
 await call("/auth/logout-all","POST",{},token);await call("/auth/profile","GET",null,token,null,401);
 const badEmail="limit-"+Date.now()+"@example.invalid";
 const limited=await call("/auth/register","POST",{email:badEmail,password},null,null,201);
 // Five failed OTP attempts lock the code even across separate API requests.
 const wrong=limited.developmentCode==="111111"?"222222":"111111";
 for(let i=0;i<5;i++)await call("/auth/verify","POST",{email:badEmail,code:wrong},null,null,400);
 await call("/auth/verify","POST",{email:badEmail,code:limited.developmentCode},null,null,400);
 console.log("PASS PBKDF2 compatibility vector, production configuration guards, refund, stock, shifts, session revocation, OTP attempt limit");
})().catch(e=>{console.error(e);process.exit(1)});
