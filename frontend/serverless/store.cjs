"use strict";
const {randomUUID}=require("node:crypto");
const domain=require("../domain.js");
const V=require("./validator.cjs"),{ApiError,requireThat:check,str,integer,optional,has,MAX_SAFE,MAX_MONEY,MAX_QUANTITY}=V;
const {now,account}=require("./auth.cjs");
const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const ok={status:"ok"},EMPTY=JSON.stringify(domain.fresh());
const arrays=["products","sales","suppliers","purchases","movements","customers","expenses","returns"];
const field=(s,k)=>s?.[k]??[];
function upgrade(s){try{check(V.obj(s),"Invalid workspace.");if(has(s,"returns"))check(Array.isArray(s.returns),"Invalid returns.");return domain.upgrade(s,today())}catch(e){if(e instanceof ApiError)throw e;throw new ApiError(400,"Invalid workspace.")}}
async function ensureDefault(c,user){
 if(!(await c.rows("SELECT store_id FROM sf_stores WHERE store_id=?",[user])).length)
 await c.run("INSERT INTO sf_stores(store_id,owner_id,name,is_default) VALUES (?,?,?,1) ON DUPLICATE KEY UPDATE store_id=store_id",[user,user,"My Store"])
}
async function access(c,user,requested,lock=false){
 await ensureDefault(c,user);const id=requested?.trim()?requested:user;
 if(lock)await c.rows("SELECT store_id FROM sf_stores WHERE store_id=? FOR UPDATE",[id]);
 const [row]=await c.rows("SELECT s.store_id,s.owner_id,s.name,s.is_default,CASE WHEN s.owner_id=? THEN 'OWNER' ELSE m.role_name END AS access_role FROM sf_stores s LEFT JOIN sf_members m ON m.store_id=s.store_id AND m.account_id=? WHERE s.store_id=? AND (s.owner_id=? OR m.account_id IS NOT NULL)",[user,user,id,user]);
 if(!row||!["OWNER","MANAGER","CASHIER"].includes(row.access_role))throw new ApiError(403,"You do not have access to this store.");
 return {id:row.store_id,name:row.name,role:row.access_role,defaultStore:Number(row.is_default)===1,owner:row.owner_id}
}
function owner(s){if(s.role!=="OWNER")throw new ApiError(403,"Only the store owner can perform this action.")}
function manager(s){if(s.role!=="OWNER"&&s.role!=="MANAGER")throw new ApiError(403,"This action requires manager or owner access.")}
async function snapshot(c,s){const [row]=await c.rows(s.defaultStore?"SELECT revision,state_json FROM sf_workspaces WHERE account_id=?":"SELECT revision,state_json FROM sf_store_data WHERE store_id=?",[s.id]);if(!row)throw new ApiError(503,"Workspace is not available.");return {revision:Number(row.revision),state:JSON.parse(row.state_json)}}
function response(s,actor,snap){const state=upgrade(snap.state);if(s.role==="CASHIER"){for(const p of state.products)p.cost=0;state.sales=state.sales.filter(x=>x.actorId===actor);for(const sale of state.sales)for(const line of sale.items)line.cost=0;const own=new Set(state.sales.map(x=>x.id));state.returns=state.returns.filter(x=>own.has(x.saleId));for(const r of state.returns)for(const line of r.items)line.cost=0;for(const k of ["suppliers","purchases","movements","customers","expenses"])state[k]=[]}
 return {revision:snap.revision,state,store:{id:s.id,name:s.name,role:s.role}}}
async function audit(c,s,actor,action){await c.run("INSERT INTO sf_audit(audit_id,store_id,actor_id,action_name,created_at) VALUES (?,?,?,?,?)",[randomUUID(),s.id,actor,action,now()])}
function revision(old,data){if(old.revision!==integer(data,"revision",0,MAX_SAFE-1))throw new ApiError(409,"The store changed in another tab. Reload before saving.")}
async function save(c,s,actor,old,next,action,restore=false){
 V.validate(next);if(!restore)V.validateTransition(old.state,next);const serialized=JSON.stringify(next);if(serialized.length>2e6)throw new ApiError(413,"Workspace exceeds 2 MB. Export and archive it before adding more data.");
 const changed=await c.run(s.defaultStore?"UPDATE sf_workspaces SET state_json=?,revision=revision+1 WHERE account_id=? AND revision=?":"UPDATE sf_store_data SET state_json=?,revision=revision+1 WHERE store_id=? AND revision=?",[serialized,s.id,old.revision]);if(changed!==1)throw new ApiError(409,"The store changed in another tab. Reload before saving.");await audit(c,s,actor,action);return response(s,actor,{revision:old.revision+1,state:next})
}
function transact(previous,action,payload,actor){
 const state=upgrade(previous),id=str(payload,"id",80),date=today();let next;
 const opt=(k,max)=>has(payload,k)?optional(payload,k,max).trim():"";
 try{
 if(action==="return"){check(state.returns.length<10000,"Return limit reached.");const saleId=str(payload,"saleId",80),reason=str(payload,"reason",160).trim();check(typeof payload.restock==="boolean","Choose whether items are sellable.");next=domain.refundSale(state,{id,saleId,reason,date,restock:payload.restock});next.returns[0].actorId=actor}
 else{
 const items=V.array(payload,"items",50);check(items.length,"Add 1–50 transaction items.");const safe=items.map(x=>({productId:str(x,"productId",80),qty:integer(x,"qty",1,MAX_QUANTITY),...(action==="purchase"?{cost:integer(x,"cost",0,MAX_MONEY)}:{})}));
 if(action==="sale"){const customerId=opt("customerId",80),customer=customerId?"":str(payload,"customer",100),discount=has(payload,"discount")?integer(payload,"discount",0,MAX_SAFE):0,payment=has(payload,"payment")?str(payload,"payment",12):"UNSPECIFIED";check(V.payments.has(payment),"Invalid payment method.");next=domain.recordSale(state,{id,date,customer,customerId,discount,payment,items:safe});next.sales[0].actorId=actor}
 else{next=domain.recordPurchase(state,{id,date,supplierId:str(payload,"supplierId",80),reference:opt("reference",100),items:safe});next.purchases[0].actorId=actor}
 }
 }catch(e){if(e instanceof ApiError)throw e;throw new ApiError(400,e.message||"Invalid transaction.")}
 return next
}
async function shifts(c,s,actor){
 const rows=await c.rows("SELECT h.shift_id,a.email,h.started_at,h.ended_at,h.account_id FROM sf_shifts h JOIN sf_accounts a ON a.account_id=h.account_id WHERE h.store_id=?"+(s.role==="CASHIER"?" AND h.account_id=?":"")+" ORDER BY h.started_at DESC LIMIT 100",s.role==="CASHIER"?[s.id,actor]:[s.id]);
 const [r]=await c.rows("SELECT COUNT(*) AS total FROM sf_shifts WHERE store_id=? AND account_id=? AND ended_at=0",[s.id,actor]);return {rows:rows.map(x=>({id:x.shift_id,email:x.email,start:Number(x.started_at),end:Number(x.ended_at),mine:x.account_id===actor})),active:Number(r.total)>0}
}
async function route(db,method,path,data,header,store){
 return db.transaction(async c=>{
 const actor=await account(c,header);
 if(path==="/stores"){await ensureDefault(c,actor);
 if(method==="GET")return (await c.rows("SELECT s.store_id,s.name,CASE WHEN s.owner_id=? THEN 'OWNER' ELSE m.role_name END AS access_role FROM sf_stores s LEFT JOIN sf_members m ON m.store_id=s.store_id AND m.account_id=? WHERE s.owner_id=? OR m.account_id IS NOT NULL ORDER BY s.name",[actor,actor,actor])).map(x=>({id:x.store_id,name:x.name,role:x.access_role}));
 if(method==="POST"){await c.rows("SELECT account_id FROM sf_accounts WHERE account_id=? FOR UPDATE",[actor]);const name=str(data,"name",100).trim(),[r]=await c.rows("SELECT COUNT(*) AS total FROM sf_stores WHERE owner_id=?",[actor]);check(Number(r.total)<20,"Maximum 20 owned stores.");const id=randomUUID();await c.run("INSERT INTO sf_stores(store_id,owner_id,name,is_default) VALUES (?,?,?,0)",[id,actor,name]);await c.run("INSERT INTO sf_store_data(store_id,revision,state_json) VALUES (?,0,?)",[id,EMPTY]);await audit(c,{id},actor,"Store created");return {id,name,role:"OWNER"}}
 }
 const s=await access(c,actor,store,method!=="GET");
 if(path==="/workspace"&&method==="GET")return response(s,actor,await snapshot(c,s));
 if(path==="/workspace"&&method==="PUT"){manager(s);const old=await snapshot(c,s);revision(old,data);const next=data.state;check(V.obj(next),"Invalid workspace.");for(const k of ["sales","purchases","returns"])check(field(next,k).length===field(old.state,k).length,"Record sales and purchases through the transaction API.");return save(c,s,actor,old,next,"Workspace updated")}
 if(path==="/workspace/operation"&&method==="POST"){const old=await snapshot(c,s),action=str(data,"action",20);check(["sale","purchase","return"].includes(action),"Invalid transaction action.");if(action!=="sale")manager(s);const payload=data.payload,id=str(payload,"id",80),kind={sale:"sales",purchase:"purchases",return:"returns"}[action],row=field(old.state,kind).find(x=>x.id===id);if(row){if(row.actorId!==actor)throw new ApiError(409,"Transaction ID already exists.");return response(s,actor,old)}
 revision(old,data);return save(c,s,actor,old,transact(old.state,action,payload,actor),{sale:"Sale recorded",purchase:"Purchase recorded",return:"Return recorded"}[action])}
 if(path==="/workspace/restore"&&method==="POST"){owner(s);const old=await snapshot(c,s);revision(old,data);for(const k of arrays)check(!field(old.state,k).length,"Restore is allowed only into an empty store.");check(V.obj(data.state)&&data.state.demo===false,"Select a real workspace backup, not demo data.");return save(c,s,actor,old,upgrade(data.state),"Backup restored",true)}
 if(path==="/stores/name"&&method==="PUT"){owner(s);const name=str(data,"name",100).trim();await c.run("UPDATE sf_stores SET name=? WHERE store_id=?",[name,s.id]);await audit(c,s,actor,"Store renamed");return {name}}
 if(path==="/stores/members"){
 owner(s);
 if(method==="GET")return (await c.rows("SELECT a.account_id,a.email,m.role_name FROM sf_members m JOIN sf_accounts a ON a.account_id=m.account_id WHERE m.store_id=? ORDER BY a.email",[s.id])).map(r=>({id:r.account_id,email:r.email,role:r.role_name}));
 if(method==="POST"){const e=str(data,"email",254).trim().toLowerCase(),role=str(data,"role",12);check(["MANAGER","CASHIER"].includes(role),"Choose manager or cashier.");const [a]=await c.rows("SELECT a.account_id FROM sf_accounts a JOIN sf_verified_accounts v ON v.account_id=a.account_id WHERE a.email=?",[e]);check(a,"Employee must register and verify their own StoreFlow account first.");check(a.account_id!==actor,"The owner already has access.");const old=await c.rows("SELECT account_id FROM sf_members WHERE store_id=? AND account_id=?",[s.id,a.account_id]);if(old.length)await c.run("UPDATE sf_members SET role_name=? WHERE store_id=? AND account_id=?",[role,s.id,a.account_id]);else{const [r]=await c.rows("SELECT COUNT(*) AS total FROM sf_members WHERE store_id=?",[s.id]);check(Number(r.total)<100,"Maximum 100 employees per store.");await c.run("INSERT INTO sf_members(store_id,account_id,role_name) VALUES (?,?,?)",[s.id,a.account_id,role])}await audit(c,s,actor,"Employee access updated");return ok}
 }
 if(method==="DELETE"&&/^\/stores\/members\/[0-9a-f-]{36}$/.test(path)){owner(s);await c.run("DELETE FROM sf_members WHERE store_id=? AND account_id=?",[s.id,path.split("/").pop()]);await audit(c,s,actor,"Employee access removed");return ok}
 if(method==="GET"&&path==="/stores/audit"){manager(s);return (await c.rows("SELECT a.action_name,a.created_at,u.email FROM sf_audit a LEFT JOIN sf_accounts u ON u.account_id=a.actor_id WHERE a.store_id=? ORDER BY a.created_at DESC LIMIT 100",[s.id])).map(r=>({action:r.action_name,time:Number(r.created_at),actor:r.email??"Unknown"}))}
 if(path==="/stores/shifts"){if(method==="GET")return shifts(c,s,actor);if(method==="POST"){const action=str(data,"action",10);check(["start","end"].includes(action),"Invalid shift action.");const [r]=await c.rows("SELECT COUNT(*) AS total FROM sf_shifts WHERE store_id=? AND account_id=? AND ended_at=0",[s.id,actor]);const active=Number(r.total);if(action==="start"){check(!active,"You already have an open shift.");await c.run("INSERT INTO sf_shifts(shift_id,store_id,account_id,started_at,ended_at) VALUES (?,?,?,?,0)",[randomUUID(),s.id,actor,now()])}else{check(active===1,"No open shift found.");await c.run("UPDATE sf_shifts SET ended_at=? WHERE store_id=? AND account_id=? AND ended_at=0",[now(),s.id,actor])}await audit(c,s,actor,action==="start"?"Shift started":"Shift ended");return shifts(c,s,actor)}}
 throw new ApiError(404,"Not found.")
 })
}
module.exports={route,transact,upgrade};
