"use strict";
const {isDeepStrictEqual:eq}=require("node:util");
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
const fail=(message)=>{throw new ApiError(400,message)};
const requireThat=(condition,message)=>{if(!condition)fail(message)};
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const has=(x,k)=>obj(x)&&Object.hasOwn(x,k);
const str=(x,k,max)=>{const v=x?.[k];requireThat(typeof v==="string"&&v.trim()&&v.length<=max,"Invalid "+k+".");return v};
const optional=(x,k,max)=>{const v=x?.[k];requireThat(typeof v==="string"&&v.length<=max,"Invalid "+k+".");return v};
const integer=(x,k,min,max)=>{const v=x?.[k];requireThat(Number.isSafeInteger(v)&&v>=min&&v<=max,"Invalid "+k+".");return v};
const array=(x,k,max)=>{const v=x?.[k];requireThat(Array.isArray(v)&&v.length<=max,"Invalid "+k+" (maximum "+max+").");return v};
const date=s=>{requireThat(typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s),"Invalid date.");const d=new Date(s+"T00:00:00Z");requireThat(Number.isFinite(+d)&&d.toISOString().slice(0,10)===s,"Invalid date.")};
const unique=(set,k,msg)=>{requireThat(!set.has(k),msg);set.add(k)};
const MAX_MONEY=1e9,MAX_QUANTITY=1e6,MAX_SAFE=Number.MAX_SAFE_INTEGER;
const payments=new Set(["CASH","UPI","CARD","OTHER","UNSPECIFIED"]);
const keys=(type,ref,id)=>JSON.stringify([type,ref,id]);
const links=(row,type,set)=>{for(const line of row.items)requireThat(set.has(keys(type,row.id,line.productId)),"Transaction is missing a stock movement.")};
function validateItems(row,sale){
 let total=0;const ids=new Set(),items=array(row,"items",50);requireThat(items.length,"A transaction needs 1–50 items.");
 for(const line of items){requireThat(obj(line),"Invalid transaction item.");unique(ids,str(line,"productId",80),"Duplicate transaction item.");str(line,"name",100);str(line,"sku",40);const cost=integer(line,"cost",0,MAX_MONEY),price=sale?integer(line,"price",0,MAX_MONEY):cost;total+=price*integer(line,"qty",1,MAX_QUANTITY);requireThat(Number.isSafeInteger(total),"Transaction total too large.")}
 if(sale){const discount=has(row,"discount")?integer(row,"discount",0,total):0;if(has(row,"subtotal"))requireThat(integer(row,"subtotal",0,MAX_SAFE)===total,"Invalid subtotal.");if(has(row,"payment"))requireThat(payments.has(str(row,"payment",12)),"Invalid payment method.");if(has(row,"createdAt"))integer(row,"createdAt",0,MAX_SAFE);total-=discount}
 requireThat(total===integer(row,"total",0,MAX_SAFE),"Transaction total does not match line items.")
}
function validate(root){
 requireThat(obj(root),"Invalid workspace.");const version=integer(root,"schemaVersion",2,3);requireThat(root.demo===false,"Server workspace cannot contain demo mode.");
 const products=array(root,"products",5000),sales=array(root,"sales",10000),suppliers=array(root,"suppliers",2000),purchases=array(root,"purchases",10000),movements=array(root,"movements",20000);
 const productMap=new Map(),saleMap=new Map(),supplierMap=new Map(),purchaseMap=new Map(),returnMap=new Map(),skus=new Set(),supplierNames=new Set(),supplierRefs=new Set(),customerIds=new Set(),expenseIds=new Set(),returned=new Set();
 function add(map,entry,kind){requireThat(obj(entry),"Invalid "+kind+".");const id=str(entry,"id",80);requireThat(!map.has(id),"Duplicate "+kind+" ID.");map.set(id,entry)}
 for(const p of products){add(productMap,p,"product");const sku=str(p,"sku",40).toLowerCase();unique(skus,sku,"Duplicate SKU or barcode.");if(has(p,"barcode")){const code=optional(p,"barcode",80).toLowerCase();if(code.trim()&&code!==sku)unique(skus,code,"Duplicate SKU or barcode.")}str(p,"name",100);str(p,"category",60);for(const k of ["price","cost"])integer(p,k,0,MAX_MONEY);for(const k of ["stock","reorder"])integer(p,k,0,MAX_QUANTITY);for(const k of ["batch","location"])if(has(p,k))optional(p,k,80);if(has(p,"expiry")){const exp=optional(p,"expiry",10);if(exp.trim())date(exp)}}
 for(const s of suppliers){add(supplierMap,s,"supplier");unique(supplierNames,str(s,"name",100).toLowerCase(),"Duplicate supplier name.");optional(s,"contact",100);optional(s,"phone",40);optional(s,"address",250);const e=optional(s,"email",254);requireThat(!e.trim()||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),"Invalid supplier email.");requireThat(typeof s.active==="boolean","Invalid supplier status.")}
 if(version===3){for(const c of array(root,"customers",5000)){unique(customerIds,str(c,"id",80),"Duplicate customer ID.");str(c,"name",100);optional(c,"phone",40);optional(c,"email",254);optional(c,"notes",250);requireThat(typeof c.active==="boolean","Invalid customer status.")}
 for(const e of array(root,"expenses",10000)){unique(expenseIds,str(e,"id",80),"Duplicate expense ID.");str(e,"category",80);str(e,"description",180);date(str(e,"date",10));integer(e,"amount",1,1e12);requireThat(typeof e.voided==="boolean","Invalid expense status.");requireThat(e.voided===Boolean(optional(e,"voidReason",160).trim()),"Expense void reason does not match status.")}}
 for(const sale of sales){add(saleMap,sale,"sale");str(sale,"customer",100);date(str(sale,"date",10));if(has(sale,"customerId"))requireThat(customerIds.has(str(sale,"customerId",80)),"Sale customer does not exist.");validateItems(sale,true)}
 for(const p of purchases){add(purchaseMap,p,"purchase");const id=str(p,"supplierId",80);str(p,"supplierName",100);date(str(p,"date",10));requireThat(supplierMap.has(id),"Purchase supplier does not exist.");const ref=optional(p,"reference",100);if(ref.trim())unique(supplierRefs,JSON.stringify([id,ref.toLowerCase()]),"Duplicate supplier invoice reference.");validateItems(p,false)}
 if(has(root,"returns"))for(const r of array(root,"returns",10000)){add(returnMap,r,"return");const saleId=str(r,"saleId",80);unique(returned,saleId,"Duplicate return.");const sale=saleMap.get(saleId);requireThat(sale,"Return receipt missing.");date(str(r,"date",10));str(r,"reason",160);str(r,"actorId",80);requireThat(typeof r.restock==="boolean","Invalid restock option.");requireThat(integer(r,"total",0,MAX_SAFE)===sale.total,"Return amount must equal original receipt.");requireThat(eq(r.items,sale.items),"Return items must equal original receipt.")}
 if(has(root,"profile")){requireThat(obj(root.profile),"Invalid store profile.");for(const k of ["phone","address","receiptFooter"])optional(root.profile,k,k==="phone"?40:250)}
 const balances=new Map(),linked=new Set();
 for(let i=movements.length-1;i>=0;i--){const m=movements[i];requireThat(obj(m),"Invalid movement.");requireThat(str(m,"id",80)==="movement-"+(movements.length-i),"Invalid movement order.");const id=str(m,"productId",80),type=str(m,"type",20),ref=optional(m,"reference",100),reason=optional(m,"reason",160);str(m,"name",100);str(m,"sku",40);date(str(m,"date",10));const delta=integer(m,"delta",-MAX_QUANTITY,MAX_QUANTITY),bal=integer(m,"balance",0,MAX_QUANTITY);
 if(type==="opening")requireThat(!balances.has(id)&&delta>=0&&bal===delta&&!ref.trim()&&reason.trim(),"Invalid opening balance.");
 else{requireThat(balances.has(id)&&balances.get(id)+delta===bal,"Stock movement balance does not reconcile.");if(type==="adjustment"){requireThat(delta!==0&&reason.trim()&&!ref.trim(),"Adjustment requires a reason.")}else{const map={sale:saleMap,purchase:purchaseMap,return:returnMap}[type];requireThat(map instanceof Map,"Invalid movement type.");const source=map.get(ref);requireThat(source,"Movement reference does not exist.");if(type==="return")requireThat(source.restock,"Non-restocking return cannot add stock.");requireThat(source.date===m.date,"Movement date does not match record.");const line=source.items.find(x=>x.productId===id);requireThat(line,"Movement product does not match record.");requireThat(delta===(type==="sale"?-line.qty:line.qty),"Movement quantity does not match record.");unique(linked,keys(type,ref,id),"Duplicate movement for transaction item.")}}
 balances.set(id,bal)}
 for(const [id,p] of productMap)requireThat(balances.has(id)&&balances.get(id)===p.stock,"Product stock does not match its movement history.");
 for(const [id,bal] of balances)requireThat(productMap.has(id)||bal===0,"A removed product must have zero stock.");
 for(const p of purchases)links(p,"purchase",linked);for(const r of returnMap.values())if(r.restock)links(r,"return",linked)
}
function appendOnly(old,next,label){requireThat(Array.isArray(old)&&Array.isArray(next)&&next.length>=old.length,label+" cannot be deleted.");const offset=next.length-old.length;for(let i=0;i<old.length;i++)requireThat(eq(old[i],next[i+offset]),label+" history cannot be edited.")}
function validateTransition(old,next){
 if(has(old,"returns"))appendOnly(old.returns,next.returns,"Returns");appendOnly(old.sales,next.sales,"Sales");const v2=old.schemaVersion>=2,priorMoves=v2?old.movements.length:0,added=next.movements.length-priorMoves;
 if(v2){appendOnly(old.purchases,next.purchases,"Purchases");appendOnly(old.movements,next.movements,"Stock movements");const ids=new Set(next.suppliers.map(s=>s.id));for(const s of old.suppliers)requireThat(ids.has(s.id),"Archive suppliers instead of deleting them.")}
 else{const openings=new Map(next.movements.filter(m=>m.type==="opening").map(m=>[m.productId,m.delta]));for(const p of old.products)requireThat(openings.get(p.id)===p.stock,"Opening balance does not match the existing workspace.")}
 if(old.schemaVersion>=3){requireThat(next.schemaVersion>=3,"Cannot downgrade a workspace.");const ids=new Set(next.customers.map(c=>c.id));for(const c of old.customers)requireThat(ids.has(c.id),"Archive customers instead of deleting them.");const expenses=new Map(next.expenses.map(e=>[e.id,e]));for(const e of old.expenses){const n=expenses.get(e.id);requireThat(n,"Expenses cannot be deleted.");for(const k of ["id","date","category","description","amount"])requireThat(eq(n[k],e[k]),"Recorded expenses cannot be edited.");if(e.voided)requireThat(eq(e,n),"Voided expenses cannot be edited.")}}
 const newLinks=new Set(),priorSales=new Set(old.sales.map(s=>s.id)),priorPurchases=new Set(v2?old.purchases.map(p=>p.id):[]);
 for(let i=0;i<added;i++){const m=next.movements[i];if(m.type==="sale"||m.type==="purchase"){requireThat(!(m.type==="sale"?priorSales:priorPurchases).has(m.reference),"Cannot add stock movements to previous transactions.");newLinks.add(keys(m.type,m.reference,m.productId))}}
 for(const sale of next.sales)if(!priorSales.has(sale.id))links(sale,"sale",newLinks);
 for(const p of next.purchases)if(!priorPurchases.has(p.id))links(p,"purchase",newLinks)
}
module.exports={ApiError,requireThat,obj,has,str,optional,integer,array,MAX_MONEY,MAX_QUANTITY,MAX_SAFE,validate,validateTransition,payments};
