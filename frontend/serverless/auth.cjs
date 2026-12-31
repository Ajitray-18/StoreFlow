"use strict";
const crypto=require("node:crypto");
const {promisify}=require("node:util");
const {ApiError,str,requireThat}=require("./validator.cjs");
const pbd=promisify(crypto.pbkdf2),now=()=>Math.floor(Date.now()/1000),random=n=>crypto.randomBytes(n).toString("hex"),sha=x=>crypto.createHash("sha256").update(x,"utf8").digest("hex");
const passwordHash=async(p,s)=> (await pbd(p,Buffer.from(s,"hex"),600000,32,"sha256")).toString("hex");
const same=(a,b)=>typeof a==="string"&&typeof b==="string"&&Buffer.byteLength(a)===Buffer.byteLength(b)&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const DUMMY=random(16),generic={message:"If this account is eligible, a code has been sent."},invalid=()=>new ApiError(400,"Invalid or expired verification code.");
function mailer(env,development=false){
 if(development)return {local:true,secret:"local-test-only-secret-never-used-in-production",send:async()=>{}};
 const secret=env.OTP_SECRET,mode=env.MAIL_MODE||"google-script",sender=env.MAIL_FROM;
 if(!secret||secret.length<32||!sender)throw new ApiError(503,"Email service is not configured.");
 if(mode!=="google-script"&&mode!=="https")throw new ApiError(503,"Email service is not configured.");
 let relay;
 if(mode==="google-script"){try{relay=new URL(env.MAIL_SCRIPT_URL)}catch{}if(!relay||relay.protocol!=="https:"||relay.host!=="script.google.com"||relay.username||relay.password||relay.search||relay.hash||!/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(relay.pathname)||!/^([a-fA-F0-9]{64})$/.test(env.MAIL_SCRIPT_SECRET||"")||! /^[^\s@]+@gmail\.com$/i.test(sender))throw new ApiError(503,"Email service is not configured.")}
 if(mode==="https"&&!env.EMAIL_API_KEY)throw new ApiError(503,"Email service is not configured.");
 return {local:false,secret,async send(email,code,purpose){try{
 if(mode==="google-script"){
 const payload=Buffer.from(JSON.stringify({v:1,ts:now(),nonce:crypto.randomUUID(),sender,recipient:email,code,purpose})).toString("base64url");
 const signature=crypto.createHmac("sha256",env.MAIL_SCRIPT_SECRET).update(payload).digest("base64url");
 let r=await fetch(relay,{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({payload,signature}),redirect:"manual",signal:AbortSignal.timeout(25000)});
 if([302,303].includes(r.status)){const loc=new URL(r.headers.get("location"));if(loc.protocol!=="https:"||loc.host!=="script.googleusercontent.com"||loc.username||loc.password)throw Error("invalid redirect");r=await fetch(loc,{headers:{Accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(12000)})}
 if(r.status!==200)throw Error("relay unavailable");const body=await r.text();if(body.length>2048||JSON.parse(body).ok!==true)throw Error("relay unavailable")
 }else{const r=await fetch("https://api.brevo.com/v3/smtp/email",{method:"POST",headers:{"Content-Type":"application/json","api-key":env.EMAIL_API_KEY},body:JSON.stringify({sender:{email:sender,name:"StoreFlow"},to:[{email}],subject:purpose==="reset"?"StoreFlow password recovery":"Verify your StoreFlow account",textContent:"Your StoreFlow verification code is "+code+". It expires in 10 minutes."}),redirect:"error",signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error("email unavailable")}
 }catch{throw new ApiError(503,"Email delivery is temporarily unavailable. Try again later.")}}}
}
function email(data){const e=str(data,"email",254).trim().toLowerCase();requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),"Enter a valid email.");return e}
function password(data){const p=str(data,"password",72);requireThat(p.length>=12,"Use at least 12 password characters.");return p}
function tokenHash(header){if(typeof header!=="string"||!/^Bearer [0-9a-f]{64}$/.test(header))throw new ApiError(401,"Sign in required.");return sha(header.slice(7))}
async function account(db,header){const r=await db.rows("SELECT s.account_id FROM sf_sessions s JOIN sf_verified_accounts v ON v.account_id=s.account_id WHERE s.token_hash=? AND s.expires_at>?",[tokenHash(header),now()]);if(!r.length)throw new ApiError(401,"Session expired. Sign in again.");return r[0].account_id}
async function find(db,email,lock=false){return (await db.rows("SELECT account_id,email,salt,password_hash FROM sf_accounts WHERE email=?"+(lock?" FOR UPDATE":""),[email]))[0]}
async function verified(db,id){return !!(await db.rows("SELECT account_id FROM sf_verified_accounts WHERE account_id=?",[id]))[0]}
async function session(db,id){await db.run("DELETE FROM sf_sessions WHERE account_id=? AND expires_at<=?",[id,now()]);const token=random(32);await db.run("INSERT INTO sf_sessions(token_hash,account_id,expires_at) VALUES (?,?,?)",[sha(token),id,now()+86400]);return {token}}
async function limit(db,key,max){
 const bucket=Math.floor(now()/900)*900,hashed=sha(key);
 const hits=await db.transaction(async c=>{
 await c.run("INSERT INTO sf_serverless_limits(rate_key,window_start,hits) VALUES (?,?,1) ON DUPLICATE KEY UPDATE hits=hits+1",[hashed,bucket]);
 const [r]=await c.rows("SELECT hits FROM sf_serverless_limits WHERE rate_key=? AND window_start=? FOR UPDATE",[hashed,bucket]);return Number(r.hits)});
 if(hits>max)throw new ApiError(429,"Too many requests. Try again later.");
 // Probabilistic, bounded cleanup keeps the table compact without a scheduled job.
 if(crypto.randomInt(128)===0)await db.run("DELETE FROM sf_serverless_limits WHERE window_start<? LIMIT 500",[bucket-3600]).catch(()=>{});
}
async function issue(db,a,purpose,mail){
 const n=now(),[old]=await db.rows("SELECT sent_at FROM sf_auth_codes WHERE account_id=? AND purpose=?",[a.account_id,purpose]);if(old&&Number(old.sent_at)>n-60)throw new ApiError(429,"Wait 60 seconds before requesting another code.");
 const code=String(crypto.randomInt(1000000)).padStart(6,"0"),hash=sha(mail.secret+"\n"+a.account_id+"\n"+purpose+"\n"+code);
 await db.run("DELETE FROM sf_auth_codes WHERE account_id=? AND purpose=?",[a.account_id,purpose]);await db.run("INSERT INTO sf_auth_codes(account_id,purpose,code_hash,expires_at,sent_at,attempts) VALUES (?,?,?,?,?,0)",[a.account_id,purpose,hash,n+600,n]);
 await mail.send(a.email,code,purpose);
 return {requiresVerification:true,expiresIn:600,...(mail.local?{developmentCode:code}:{})}
}
async function consume(c,a,purpose,code,mail){
 if(!a||!/^\d{6}$/.test(code))return false;const [row]=await c.rows("SELECT code_hash,expires_at,sent_at,attempts FROM sf_auth_codes WHERE account_id=? AND purpose=? FOR UPDATE",[a.account_id,purpose]);if(!row||Number(row.expires_at)<=now()||Number(row.attempts)>=5)return false;
 if(!same(row.code_hash,sha(mail.secret+"\n"+a.account_id+"\n"+purpose+"\n"+code))){await c.run("UPDATE sf_auth_codes SET attempts=attempts+1 WHERE account_id=? AND purpose=? AND code_hash=? AND attempts<5",[a.account_id,purpose,row.code_hash]);return false}
 return await c.run("DELETE FROM sf_auth_codes WHERE account_id=? AND purpose=? AND code_hash=? AND expires_at>? AND attempts<5",[a.account_id,purpose,row.code_hash,now()])===1
}
const EMPTY=JSON.stringify(require("../domain.js").fresh());
async function route(db,method,path,data,header,ip,env,development){
 const action=path.split("/")[2],mail=()=>mailer(env,development);
 if(method==="POST"&&action==="register"){
 await limit(db,"register:"+ip,15);const e=email(data),p=password(data),salt=random(16),hash=await passwordHash(p,salt),id=crypto.randomUUID(),m=mail();
 try{return await db.transaction(async c=>{await c.run("INSERT INTO sf_accounts(account_id,email,salt,password_hash) VALUES (?,?,?,?)",[id,e,salt,hash]);await c.run("INSERT INTO sf_workspaces(account_id,revision,state_json) VALUES (?,0,?)",[id,EMPTY]);return issue(c,{account_id:id,email:e},"verify",m)})}catch(err){if(["ER_DUP_ENTRY","SQLITE_CONSTRAINT_UNIQUE"].includes(err.code)||/UNIQUE constraint failed: sf_accounts.email/.test(err.message))throw new ApiError(409,"Unable to create this account. Try signing in or requesting verification.");throw err}
 }
 if(method==="POST"&&action==="login"){
 const e=email(data),p=password(data);await limit(db,"login:"+ip,30);await limit(db,"login:"+e,15);
 return db.transaction(async c=>{const a=await find(c,e,true),hash=await passwordHash(p,a?.salt||DUMMY);if(!a||!same(hash,a.password_hash))throw new ApiError(401,"Invalid email or password.");
 if(!await verified(c,a.account_id))return {requiresVerification:true};return session(c,a.account_id)})
 }
 if(method==="POST"&&["resend","forgot"].includes(action)){
 const e=email(data),purpose=action==="resend"?"verify":"reset",m=mail();await limit(db,purpose+":"+ip,20);await limit(db,purpose+":"+e,5);
 return db.transaction(async c=>{const a=await find(c,e,true);if(!a||(purpose==="verify"?await verified(c,a.account_id):!await verified(c,a.account_id)))return generic;try{const result=await issue(c,a,purpose,m);return m.local?result:generic}catch(err){if(err.status===429)return generic;throw err}})
 }
 if(method==="POST"&&["verify","reset"].includes(action)){
 const e=email(data),code=str(data,"code",6),p=action==="reset"?password(data):null,m=mail();await limit(db,"attempt-"+action+":"+ip,30);await limit(db,"attempt-"+action+":"+e,15);
 const result=await db.transaction(async c=>{const a=await find(c,e,true);if(!await consume(c,a,action==="verify"?"verify":"reset",code,m))return null;
 if(action==="verify"){if(!await verified(c,a.account_id))await c.run("INSERT INTO sf_verified_accounts(account_id,verified_at) VALUES (?,?)",[a.account_id,now()]);return session(c,a.account_id)}
 const salt=random(16);await c.run("UPDATE sf_accounts SET salt=?,password_hash=? WHERE account_id=?",[salt,await passwordHash(p,salt),a.account_id]);await c.run("DELETE FROM sf_sessions WHERE account_id=?",[a.account_id]);return {status:"ok"}});
 if(!result)throw invalid();return result
 }
 if(method==="POST"&&path==="/auth/logout"){await db.run("DELETE FROM sf_sessions WHERE token_hash=?",[tokenHash(header)]);return {status:"ok"}}
 const id=await account(db,header);
 if(method==="GET"&&path==="/auth/profile"){const [row]=await db.rows("SELECT email FROM sf_accounts WHERE account_id=?",[id]);return {email:row.email}}
 if(method==="GET"&&path==="/auth/sessions"){return (await db.rows("SELECT token_hash,expires_at FROM sf_sessions WHERE account_id=? AND expires_at>? ORDER BY expires_at DESC",[id,now()])).map(r=>({id:sha("session-id:"+r.token_hash),current:same(r.token_hash,tokenHash(header)),expiresAt:Number(r.expires_at)}))}
 if(method==="DELETE"&&/^\/auth\/sessions\/[0-9a-f]{64}$/.test(path)){const target=path.split("/").pop();for(const r of await db.rows("SELECT token_hash FROM sf_sessions WHERE account_id=?",[id]))if(same(sha("session-id:"+r.token_hash),target)&&!same(r.token_hash,tokenHash(header)))await db.run("DELETE FROM sf_sessions WHERE account_id=? AND token_hash=?",[id,r.token_hash]);return {status:"ok"}}
 if(method==="POST"&&path==="/auth/logout-all"){await db.run("DELETE FROM sf_sessions WHERE account_id=?",[id]);return {status:"ok"}}
 throw new ApiError(404,"Not found.")
}
module.exports={route,account,now,passwordHash,sha,mailer,tokenHash};
