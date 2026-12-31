// Isolated synthetic-data harness only. Never loads production credentials.
"use strict";
const {DatabaseSync}=require("node:sqlite");
const {createServer}=require("node:http");
const fs=require("node:fs"),path=require("node:path");
const {createHandler}=require("../frontend/serverless/handler.cjs");
const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON");
for(const name of ["schema.sql","serverless-rate-limit.sql"])db.exec(fs.readFileSync(path.join(__dirname,"../backend/src/main/resources",name),"utf8"));
function sql(s){
 return s.replace(/ FOR UPDATE$/,"")
 .replace("ON DUPLICATE KEY UPDATE hits=hits+1","ON CONFLICT(rate_key,window_start) DO UPDATE SET hits=hits+1")
 .replace("ON DUPLICATE KEY UPDATE store_id=store_id","ON CONFLICT(store_id) DO NOTHING")
 .replace("DELETE FROM sf_serverless_limits WHERE window_start<? LIMIT 500","DELETE FROM sf_serverless_limits WHERE rowid IN (SELECT rowid FROM sf_serverless_limits WHERE window_start<? LIMIT 500)");
}
const client={async rows(s,p=[]){return db.prepare(sql(s)).all(...p)},async run(s,p=[]){return Number(db.prepare(sql(s)).run(...p).changes)}};
let tail=Promise.resolve();
const database={...client,transaction(fn){const work=tail.then(async()=>{db.exec("BEGIN IMMEDIATE");try{const result=await fn(client);db.exec("COMMIT");return result}catch(e){db.exec("ROLLBACK");throw e}});tail=work.catch(()=>{});return work}};
const handler=createHandler({getDb:()=>database,env:{},development:true});
const server=createServer(handler);
server.listen(18766,"127.0.0.1",()=>console.log("Local synthetic serverless API ready"));
