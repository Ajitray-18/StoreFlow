const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../integrations/google-mail/Code.gs'),'utf8');
const secret='0123456789abcdef'.repeat(4),sender='storeflow-test@gmail.com';
function harness(){
 const map={MAIL_SCRIPT_SECRET:secret,MAIL_FROM:sender}, sent=[];let acquired=false,remaining=100,fail=false;
 const context={
   ContentService:{MimeType:{JSON:'json'},createTextOutput:s=>({text:s,setMimeType(){return this;}})},
   PropertiesService:{getScriptProperties:()=>({getProperty:k=>map[k]??null,getProperties:()=>({...map}),deleteProperty:k=>delete map[k],setProperties:o=>Object.assign(map,o)})},
   Utilities:{Charset:{UTF_8:'UTF-8'},DigestAlgorithm:{SHA_256:'SHA_256'},
     base64EncodeWebSafe:bytes=>Buffer.from(bytes).toString('base64url'),
     base64DecodeWebSafe:s=>Buffer.from(s,'base64url'),newBlob:bytes=>({getDataAsString:()=>Buffer.from(bytes).toString('utf8')}),
     computeHmacSha256Signature:(str,key)=>crypto.createHmac('sha256',key).update(str).digest(),
     computeDigest:(_,str)=>crypto.createHash('sha256').update(str).digest()},
   LockService:{getScriptLock:()=>({tryLock:()=>{if(acquired)return false;acquired=true;return true;},hasLock:()=>acquired,releaseLock:()=>{acquired=false}})},
   Session:{getEffectiveUser:()=>({getEmail:()=>sender})},
   MailApp:{getRemainingDailyQuota:()=>remaining,sendEmail:(...args)=>{if(fail)throw Error('provider failure');sent.push(args);remaining--;}}
 };
 vm.createContext(context);vm.runInContext(source,context);
 const req=(override={})=>({v:1,ts:Math.floor(Date.now()/1000),nonce:crypto.randomUUID(),sender,recipient:'test@example.invalid',code:'123456',purpose:'verify',...override});
 const sign=(payload, key=secret)=>{const s=Buffer.from(JSON.stringify(payload)).toString('base64url');return {payload:s,signature:crypto.createHmac('sha256',key).update(s).digest('base64url')};};
 const send=envelope=>JSON.parse(context.doPost({postData:{contents:JSON.stringify(envelope)}}).text);
 return {map,sent,req,sign,send,remaining:n=>remaining=n,fail:state=>fail=state};
}
test('valid signed OTP sends only the fixed StoreFlow message',()=>{const h=harness();assert.equal(h.send(h.sign(h.req())).ok,true);assert.equal(h.sent.length,1);assert.equal(h.sent[0][0],'test@example.invalid');assert.match(h.sent[0][2],/123456/);assert.equal(h.sent[0][1],'Verify your StoreFlow account');assert.equal(h.sent[0][3].name,'StoreFlow');});
test('reset uses a distinct fixed subject',()=>{const h=harness();assert.equal(h.send(h.sign(h.req({purpose:'reset'}))).ok,true);assert.equal(h.sent[0][1],'StoreFlow password recovery');});
test('bad signatures and unrelated requests do not send',()=>{const h=harness();assert.equal(h.send(h.sign(h.req(),'wrong')).ok,false);const s=h.sign(h.req());s.payload=h.sign(h.req({recipient:'other@example.invalid'})).payload;assert.equal(h.send(s).ok,false);assert.equal(h.sent.length,0);});
test('replayed and stale requests do not send twice',()=>{const h=harness();const s=h.sign(h.req());assert.equal(h.send(s).ok,true);assert.equal(h.send(s).ok,false);assert.equal(h.send(h.sign(h.req({ts:Math.floor(Date.now()/1000)-121}))).ok,false);assert.equal(h.sent.length,1);});
test('rejects multiple recipients, wrong sender, arbitrary purposes and invalid code',()=>{const h=harness();for(const override of [{recipient:'a@example.invalid,b@example.invalid'},{sender:'other@gmail.com'},{purpose:'marketing'},{code:'1234'}])assert.equal(h.send(h.sign(h.req(override))).ok,false);assert.equal(h.sent.length,0);});
test('quota and per-recipient cap fail closed',()=>{const h=harness();for(let i=0;i<8;i++)assert.equal(h.send(h.sign(h.req())).ok,true);assert.equal(h.send(h.sign(h.req())).ok,false);h.remaining(0);assert.equal(h.send(h.sign(h.req({recipient:'another@example.invalid'}))).ok,false);assert.equal(h.sent.length,8);});
test('delivery error consumes nonce and never reports success',()=>{const h=harness();const s=h.sign(h.req());h.fail(true);assert.equal(h.send(s).ok,false);h.fail(false);assert.equal(h.send(s).ok,false);assert.equal(h.sent.length,0);});
