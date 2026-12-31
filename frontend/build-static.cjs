// Build a dependency-free frontend for a separate static host.
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const serverless=process.env.STOREFLOW_SERVERLESS==="1";
// A single guarded smoke test exercises real SQL on isolated branch previews only.
if(serverless&&process.env.VERCEL_ENV==="preview"&&process.env.DB_USER?.endsWith(".sf_preview")){
 require("node:child_process").execFileSync(process.execPath,[path.join(__dirname,"preview-db-smoke.cjs")],{stdio:"inherit",timeout:90000});
}
const origin=serverless?null:new URL(process.env.STOREFLOW_API_ORIGIN||"https://storeflow-6fsf.onrender.com");
const local=origin?.protocol==="http:"&&["127.0.0.1","localhost"].includes(origin.hostname);
if(origin&&((origin.protocol!=="https:"&&!local)||origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash))throw Error("Specify the backend HTTPS origin only.");
const out=path.join(__dirname,"dist");
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
for(const file of ["index.html","style.css","domain.js","operations.js","advanced.js","upgrade.js","script.js","sw.js","manifest.webmanifest","icon-192.png","icon-512.png","vendor"])
 fs.cpSync(path.join(__dirname,file),path.join(out,file),{recursive:true});
fs.writeFileSync(path.join(out,"api-config.js"),"window.STOREFLOW_API_ORIGIN = "+JSON.stringify(origin?.origin||"")+";\n");
if(serverless){const sw=path.join(out,"sw.js");fs.writeFileSync(sw,fs.readFileSync(sw,"utf8").replace("storeflow-shell-v3.1.0","storeflow-shell-v3.1-serverless"));}
const p=path.join(out,"index.html");
const policy="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' "+(origin?" "+origin.origin:"")+"; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";
fs.writeFileSync(p,fs.readFileSync(p,"utf8").replace("<head>",'<head>\n<meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="referrer" content="no-referrer">'));
console.log("StoreFlow static frontend built.");

