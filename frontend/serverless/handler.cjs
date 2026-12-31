"use strict";
const {ApiError,obj}=require("./validator.cjs"),auth=require("./auth.cjs"),store=require("./store.cjs");
const MAX_BODY=2010000;
const staticAuth=new Map([["register","POST"],["login","POST"],["verify","POST"],["resend","POST"],["forgot","POST"],["reset","POST"],["logout","POST"],["logout-all","POST"],["profile","GET"],["sessions","GET"]]);
function pathFor(req){
 const url=new URL(req.url,"http://localhost");let path=url.pathname.replace(/^\/api(?=\/|$)/,"");
 if(path==="/index"||path==="/index.js"||path==="/"||path===""){let route=req.query?.route??url.searchParams.get("route");if(typeof route==="string")path="/"+route.replace(/^\//,"")}
 if(path.length>200||!/^\/[a-zA-Z0-9/-]+$/.test(path))throw new ApiError(404,"Not found.");return path
}
async function body(req){
 if(!["POST","PUT"].includes(req.method))return {};
 let raw=req.body;
 if(raw===undefined){let size=0,parts=[];for await(const p of req){size+=Buffer.byteLength(p);if(size>MAX_BODY)throw new ApiError(413,"Request is too large.");parts.push(Buffer.from(p))}raw=Buffer.concat(parts).toString("utf8")}
 if(Buffer.isBuffer(raw))raw=raw.toString("utf8");if(typeof raw==="string"){if(Buffer.byteLength(raw)>MAX_BODY)throw new ApiError(413,"Request is too large.");try{raw=raw.length?JSON.parse(raw):{}}catch{throw new ApiError(400,"Invalid JSON.")}}
 if(!obj(raw))throw new ApiError(400,"Expected a JSON object.");if(Buffer.byteLength(JSON.stringify(raw))>MAX_BODY)throw new ApiError(413,"Request is too large.");return raw
}
function createHandler({getDb,env=process.env,development=false}){
 return async function handler(req,res){
 res.setHeader("Content-Type","application/json; charset=utf-8");res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");
 const send=(n,value)=>{res.statusCode=n;res.end(JSON.stringify(value))};
 try{
 const path=pathFor(req),method=req.method,act=path.split("/")[2];
 const db=getDb();
 if(path==="/health"&&method==="GET"){await db.rows("SELECT 1");await db.rows("SELECT 1 FROM sf_serverless_limits LIMIT 0");await db.rows("SELECT 1 FROM sf_accounts LIMIT 0");return send(200,{status:"ok"})}
 const input=await body(req),header=req.headers.authorization;
 if(path.startsWith("/auth/")){
 const valid=path===("/auth/"+act)&&staticAuth.get(act)===method||method==="DELETE"&&/^\/auth\/sessions\/[0-9a-f]{64}$/.test(path);
 if(!valid)throw new ApiError(404,"Not found.");
 // Vercel's platform-generated forwarding header, not arbitrary client-supplied X-Forwarded-For.
 const ip=development?(req.socket?.remoteAddress||"local"):(String(req.headers["x-vercel-forwarded-for"]||"unknown").split(",")[0].trim().slice(0,80));
 return send(path==="/auth/register"?201:200,await auth.route(db,method,path,input,header,ip,env,development))
 }
 if(path==="/workspace"||path.startsWith("/workspace/")||path==="/stores"||path.startsWith("/stores/"))return send(200,await store.route(db,method,path,input,header,req.headers["x-store-id"]));
 throw new ApiError(404,"Not found.")
 }catch(e){if(e instanceof ApiError)return send(e.status,{error:e.message});console.error("StoreFlow API failure",typeof e.code==="string"&&/^[A-Z0-9_]+$/.test(e.code)?e.code:"INTERNAL");return send(503,{error:"StoreFlow is temporarily unavailable. Try again shortly."})}
 }
}
module.exports={createHandler};
