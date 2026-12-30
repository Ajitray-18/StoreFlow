/*
 * StoreFlow: project Gmail OTP relay. Deploy as the dedicated Gmail account.
 * Set MAIL_SCRIPT_SECRET (64 hex chars) and MAIL_FROM (the owner Gmail address)
 * in Script Properties -- never in this file. No arbitrary message sending.
 */
function doGet() {
  return reply_(false);
}
function reply_(ok) {
  return ContentService.createTextOutput(JSON.stringify({ok:ok})).setMimeType(ContentService.MimeType.JSON);
}
function same_(a,b) {
  if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length) return false;
  let diff=0;
  for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
function web64_(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/,"");
}
function doPost(e) {
  let lock=null;
  try {
    // Reject unchecked requests before trying to acquire the global lock.
    if(!e||!e.postData||typeof e.postData.contents!=="string"||e.postData.contents.length>4096)return reply_(false);
    const env=JSON.parse(e.postData.contents);
    if(!env||typeof env.payload!=="string"||typeof env.signature!=="string"||
       !/^[A-Za-z0-9_-]{1,3500}$/.test(env.payload)||!/^[A-Za-z0-9_-]{43}$/.test(env.signature))return reply_(false);
    const props=PropertiesService.getScriptProperties();
    const key=props.getProperty("MAIL_SCRIPT_SECRET");
    const sender=props.getProperty("MAIL_FROM");
    if(!key||!/^[a-fA-F0-9]{64}$/.test(key)||!sender||!/@gmail\.com$/i.test(sender))return reply_(false);
    const sig=web64_(Utilities.computeHmacSha256Signature(env.payload,key,Utilities.Charset.UTF_8));
    if(!same_(sig,env.signature))return reply_(false);
    const req=JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(env.payload+"=".repeat((4-env.payload.length%4)%4))).getDataAsString("UTF-8"));
    const now=Math.floor(Date.now()/1000);
    if(!req||req.v!==1||!Number.isInteger(req.ts)||Math.abs(now-req.ts)>120||
      typeof req.nonce!=="string"||!/^[a-f0-9-]{36}$/.test(req.nonce)||
      typeof req.sender!=="string"||req.sender.toLowerCase()!==sender.toLowerCase()||
      typeof req.recipient!=="string"||req.recipient.length>254||
      !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/.test(req.recipient)||
      typeof req.code!=="string"||!/^[0-9]{6}$/.test(req.code)||
      !["verify","reset"].includes(req.purpose))return reply_(false);
    // A project-owned deployment must run as its owner, not as visitors.
    if(Session.getEffectiveUser().getEmail().toLowerCase()!==sender.toLowerCase())return reply_(false);
    lock=LockService.getScriptLock();
    if(!lock.tryLock(5000))return reply_(false);
    const all=props.getProperties(), nonceKey="sf_nonce_"+req.nonce;
    if(all[nonceKey])return reply_(false);
    const day=new Date().toISOString().slice(0,10);
    const countKey="sf_day_"+day;
    const recKey="sf_rec_"+day+"_"+web64_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,req.recipient.toLowerCase()));
    const daily=Number(all[countKey]||0), perRecipient=Number(all[recKey]||0);
    if(daily>=90||perRecipient>=8||MailApp.getRemainingDailyQuota()<1)return reply_(false);
    for(const k of Object.keys(all)){
      if(k.startsWith("sf_nonce_")&&Number(all[k])<now)props.deleteProperty(k);
      if(k.startsWith("sf_day_")&&k!==countKey)props.deleteProperty(k);
      if(k.startsWith("sf_rec_")&&!k.startsWith("sf_rec_"+day+"_"))props.deleteProperty(k);
    }
    // Consume the nonce and allowance before sending, even if the provider fails.
    props.setProperties({[nonceKey]:String(now+300),[countKey]:String(daily+1),[recKey]:String(perRecipient+1)});
    const subject=req.purpose==="reset"?"StoreFlow password recovery":"Verify your StoreFlow account";
    const body="Your StoreFlow verification code is "+req.code+". It expires in 10 minutes. If you did not request this, ignore this email.";
    MailApp.sendEmail(req.recipient,subject,body,{name:"StoreFlow"});
    return reply_(true);
  } catch(e) {
    // Never disclose credentials, recipient, code, request or service error.
    return reply_(false);
  } finally {
    if(lock&&lock.hasLock())lock.releaseLock();
  }
}
