/* StoreFlow business logic. Shared by the browser and Node's unit tests. */
const StoreFlowDomain = (() => {
  "use strict";
  const clone = x => JSON.parse(JSON.stringify(x));
  const text = (value, max) => {
    const s = String(value ?? "").trim();
    if (!s || s.length > max) throw Error("Fill all text fields within their allowed length.");
    return s;
  };
  const optionalText = (value, max) => {
    const s=String(value??"").trim();
    if(s.length>max)throw Error("Text exceeds its allowed length.");
    return s;
  };
  const whole = (value, min, max, label) => {
    if (!Number.isSafeInteger(value) || value < min || value > max) throw Error("Invalid " + label + ".");
    return value;
  };
  const today = () => { const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-"); };
  const day = value => {
    const s=text(value,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(s))throw Error("Invalid date.");
    const date=new Date(s+"T00:00:00Z");
    if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==s)throw Error("Invalid date.");
    return s;
  };
  const stockState = p => p.stock === 0 ? "out" : p.stock <= p.reorder ? "low" : "ok";
  const fresh = () => ({schemaVersion:3,demo:false,products:[],sales:[],suppliers:[],purchases:[],movements:[],customers:[],expenses:[],returns:[]});
  function movement(next,p,type,delta,date,reference,reason) {
    if(next.movements.length>=20000)throw Error("Stock history has reached its limit.");
    next.movements.unshift({id:"movement-"+(next.movements.length+1),productId:p.id,name:p.name,sku:p.sku,type,delta,balance:p.stock,date:day(date),reference:optionalText(reference,100),reason:optionalText(reason,160)});
  }
  // A v1 workspace starts a new ledger from its existing stock, not a fabricated
  // history of earlier sales. Existing records are preserved unchanged.
  function upgrade(state,date=today()){
    const next=clone(state);if(!Array.isArray(next.returns))next.returns=[];
    if(next.schemaVersion===2||next.schemaVersion===3){
      if(!["products","sales","suppliers","purchases","movements"].every(k=>Array.isArray(next[k])))throw Error("Invalid workspace.");
      if(next.schemaVersion===2){next.schemaVersion=3;next.customers=[];next.expenses=[];}
      if(!Array.isArray(next.customers)||!Array.isArray(next.expenses))throw Error("Invalid workspace.");
      return next;
    }
    if(next.schemaVersion!==undefined && next.schemaVersion!==1)throw Error("Unsupported workspace version.");
    if(!Array.isArray(next.products)||!Array.isArray(next.sales))throw Error("Invalid workspace.");
    next.schemaVersion=3;next.suppliers=[];next.purchases=[];next.movements=[];next.customers=[];next.expenses=[];
    for(const p of next.products)movement(next,p,"opening",p.stock,date,"","Opening stock at upgrade");
    return next;
  }
  function upsertProduct(state, raw, existingId, options={}) {
    const date=options.date||today();
    const p = {
      id: text(raw.id, 80), name: text(raw.name, 100), sku: text(raw.sku, 40), category: text(raw.category, 60), barcode:optionalText(raw.barcode,80),batch:optionalText(raw.batch,80),expiry:raw.expiry?day(raw.expiry):"",location:optionalText(raw.location,80),
      price: whole(raw.price, 0, 1e9, "selling price"), cost: whole(raw.cost, 0, 1e9, "cost price"),
      stock: whole(raw.stock, 0, 1e6, "stock quantity"), reorder: whole(raw.reorder, 0, 1e6, "reorder level")
    };
    const next = upgrade(state,date);
    if(next.products.some(x => x.id !== p.id && [x.sku,x.barcode].filter(Boolean).some(code=>[p.sku,p.barcode].filter(Boolean).some(v=>v.toLowerCase()===code.toLowerCase()))))throw Error("This SKU or barcode already exists.");
    if(existingId) {
      const previous=next.products.find(x=>x.id===existingId);
      if(p.id!==existingId||!previous)throw Error("Product no longer exists.");
      if(p.stock!==previous.stock){
        const reason=optionalText(options.reason,160);
        if(!reason)throw Error("Enter a reason for the stock adjustment.");
        movement(next,p,"adjustment",p.stock-previous.stock,date,"",reason);
      }
      next.products=next.products.map(x=>x.id===existingId?p:x);
    } else {
      if(next.products.some(x=>x.id===p.id)||next.movements.some(x=>x.productId===p.id))throw Error("Duplicate product ID.");
      if(next.products.length>=5000)throw Error("Maximum 5,000 products.");
      next.products.push(p);movement(next,p,"opening",p.stock,date,"","Opening stock");
    }
    return next;
  }
  function deleteProduct(state,id){
    const next=upgrade(state), p=next.products.find(x=>x.id===id);
    if(!p)throw Error("Product no longer exists.");
    if(p.stock!==0)throw Error("Adjust stock to zero before deleting this product.");
    next.products=next.products.filter(x=>x.id!==id);
    return next;
  }
  function recordSale(state,input) {
    const date=day(input.date),next=upgrade(state,date),counts=new Map();
    if(!input.items.length||input.items.length>50)throw Error("Add 1–50 sale items.");
    if(next.sales.length>=10000)throw Error("Maximum 10,000 sales.");
    const id=text(input.id,80),customerId=optionalText(input.customerId,80);
    const linked=customerId?next.customers.find(c=>c.id===customerId&&c.active):null;
    if(customerId&&!linked)throw Error("Select an active customer.");
    const customer=linked?linked.name:text(input.customer,100);
    if(next.sales.some(x=>x.id===id))throw Error("Duplicate invoice ID.");
    for(const row of input.items){
      const qty=whole(Number(row.qty),1,1e6,"quantity"),productId=text(row.productId,80);
      counts.set(productId,(counts.get(productId)||0)+qty);
    }
    const items=[];let total=0;
    for(const [productId,qty] of counts){
      const p=next.products.find(x=>x.id===productId);
      if(!p||qty>p.stock)throw Error("Not enough stock for "+(p?.name||"this item")+".");
      p.stock-=qty;
      items.push({productId:p.id,name:p.name,sku:p.sku,price:p.price,cost:p.cost,qty});
      total=whole(total+p.price*qty,0,Number.MAX_SAFE_INTEGER,"sale total");
      movement(next,p,"sale",-qty,date,id,"");
    }
    const discount=whole(Number(input.discount??0),0,total,"discount"),payment=input.payment||"UNSPECIFIED";
    if(!["CASH","UPI","CARD","OTHER","UNSPECIFIED"].includes(payment))throw Error("Invalid payment method.");
    next.sales.unshift({id,customer,...(customerId?{customerId}:{}),date,items,subtotal:total,discount,payment,createdAt:Math.floor(Date.now()/1000),total:total-discount});
    return next;
  }
  function refundSale(state,input){
    const next=upgrade(state),id=text(input.id,80),saleId=text(input.saleId,80),reason=text(input.reason,160),date=day(input.date);
    const sale=next.sales.find(s=>s.id===saleId);
    if(!sale||next.returns.some(r=>r.id===id||r.saleId===saleId))throw Error("Receipt is missing or has already been returned.");
    if(typeof input.restock!=="boolean")throw Error("Select a restock option.");
    if(input.restock)for(const line of sale.items){
      const p=next.products.find(p=>p.id===line.productId);if(!p)throw Error("Returned product is no longer in inventory.");
      const total=whole(p.stock+line.qty,0,1e6,"stock quantity");
      p.cost=Math.round((p.cost*p.stock+line.cost*line.qty)/total);p.stock=total;
      movement(next,p,"return",line.qty,date,id,reason);
    }
    next.returns.unshift({id,saleId,reason,date,restock:input.restock,total:sale.total,items:clone(sale.items),actorId:"local-demo"});return next;
  }
  function upsertSupplier(state,raw,existingId){
    const next=upgrade(state);
    const s={id:text(raw.id,80),name:text(raw.name,100),contact:optionalText(raw.contact,100),email:optionalText(raw.email,254),phone:optionalText(raw.phone,40),address:optionalText(raw.address,250),active:raw.active!==false};
    if(s.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email))throw Error("Enter a valid supplier email.");
    if(next.suppliers.some(x=>x.id!==s.id&&x.name.toLowerCase()===s.name.toLowerCase()))throw Error("A supplier with this name already exists.");
    if(existingId){
      if(s.id!==existingId||!next.suppliers.some(x=>x.id===existingId))throw Error("Supplier no longer exists.");
      next.suppliers=next.suppliers.map(x=>x.id===existingId?s:x);
    }else{
      if(next.suppliers.length>=2000)throw Error("Maximum 2,000 suppliers.");
      if(next.suppliers.some(x=>x.id===s.id))throw Error("Duplicate supplier ID.");
      next.suppliers.push(s);
    }
    return next;
  }
  function recordPurchase(state,input){
    const date=day(input.date),next=upgrade(state,date);
    const id=text(input.id,80),supplierId=text(input.supplierId,80),ref=optionalText(input.reference,100);
    const supplier=next.suppliers.find(x=>x.id===supplierId&&x.active);
    if(!supplier)throw Error("Select an active supplier.");
    if(next.purchases.length>=10000)throw Error("Maximum 10,000 purchases.");
    if(next.purchases.some(x=>x.id===id))throw Error("Duplicate purchase ID.");
    if(ref&&next.purchases.some(x=>x.supplierId===supplierId&&x.reference.toLowerCase()===ref.toLowerCase()))throw Error("This supplier invoice has already been recorded.");
    if(!Array.isArray(input.items)||!input.items.length||input.items.length>50)throw Error("Add 1–50 purchase items.");
    const counts=new Map();
    for(const row of input.items){
      const productId=text(row.productId,80),qty=whole(Number(row.qty),1,1e6,"quantity"),cost=whole(row.cost,0,1e9,"unit cost");
      if(counts.has(productId))throw Error("Combine repeated products into one purchase line.");
      counts.set(productId,{qty,cost});
    }
    const items=[];let total=0;
    for(const [productId,{qty,cost}] of counts){
      const p=next.products.find(x=>x.id===productId);
      if(!p)throw Error("A product no longer exists.");
      const newStock=whole(p.stock+qty,0,1e6,"stock quantity");
      // Weighted average cost in integer paise, rounded to the nearest paise.
      // Products without existing stock take the new purchase cost.
      p.cost=Math.round((p.stock*p.cost+qty*cost)/newStock);
      p.stock=newStock;
      items.push({productId:p.id,name:p.name,sku:p.sku,qty,cost});
      total=whole(total+qty*cost,0,Number.MAX_SAFE_INTEGER,"purchase total");
      movement(next,p,"purchase",qty,date,id,"");
    }
    next.purchases.unshift({id,supplierId,supplierName:supplier.name,reference:ref,date,items,total});
    return next;
  }
  function upsertCustomer(state,raw,existingId){
    const next=upgrade(state);
    const c={id:text(raw.id,80),name:text(raw.name,100),phone:optionalText(raw.phone,40),email:optionalText(raw.email,254),notes:optionalText(raw.notes,250),active:raw.active!==false};
    if(c.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email))throw Error("Enter a valid customer email.");
    if(existingId){if(c.id!==existingId||!next.customers.some(x=>x.id===existingId))throw Error("Customer no longer exists.");next.customers=next.customers.map(x=>x.id===existingId?c:x)}
    else{if(next.customers.length>=5000||next.customers.some(x=>x.id===c.id))throw Error("Customer limit or duplicate ID.");next.customers.push(c)}
    return next;
  }
  function recordExpense(state,raw){
    const next=upgrade(state),e={id:text(raw.id,80),date:day(raw.date),category:text(raw.category,80),description:text(raw.description,180),amount:whole(raw.amount,1,1e12,"expense amount"),voided:false,voidReason:""};
    if(next.expenses.length>=10000||next.expenses.some(x=>x.id===e.id))throw Error("Expense limit or duplicate ID.");
    next.expenses.unshift(e);return next;
  }
  function voidExpense(state,id,reason){
    const next=upgrade(state),e=next.expenses.find(x=>x.id===id);
    if(!e||e.voided)throw Error("Expense is missing or already voided.");
    e.voidReason=text(reason,160);e.voided=true;return next;
  }
  function findProduct(state,code){
    const q=String(code??"").trim().toLowerCase();
    return q?state.products.find(p=>[p.sku,p.barcode].filter(Boolean).some(x=>x.toLowerCase()===q)):undefined;
  }
  const expenseTotal=arr=>arr.filter(e=>!e.voided).reduce((n,e)=>n+e.amount,0);
  const sum = arr => arr.reduce((a,s) => a + s.total,0);
  const profit = arr => arr.reduce((a,s) => a + s.items.reduce((b,x) => b + (x.price - x.cost) * x.qty,0)-(s.discount||0),0);
  function csv(rows) {
    return rows.map(row => row.map(v => {
      let x=String(v??"");
      if (/^[\s]*[=+@-]/.test(x) && typeof v === "string") x="'"+x;
      return '"'+x.replace(/"/g,'""')+'"';
    }).join(",")).join("\r\n");
  }
  function parseCsv(input){
    if(typeof input!=="string"||input.length>1000000)throw Error("Choose a CSV under 1 MB.");
    const rows=[];let row=[],field="",quoted=false,closed=false;
    const source=input.replace(/^\uFEFF/,"");
    const push=()=>{row.push(field);field="";closed=false};
    const end=()=>{push();if(row.some(x=>x.trim()!==""))rows.push(row);row=[]};
    for(let i=0;i<source.length;i++){const c=source[i];if(quoted){if(c==='"'){if(source[i+1]==='"'){field+='"';i++}else{quoted=false;closed=true}}else field+=c;continue}
      if(c===","){push();continue}if(c==="\r"||c==="\n"){if(c==="\r"&&source[i+1]==="\n")i++;end();continue}
      if(c==='"'&&field===""&&!closed){quoted=true;continue}if(closed||c==='"')throw Error("Malformed CSV quoting.");
      field+=c;
    }
    if(quoted)throw Error("Unclosed CSV quote.");if(field!==""||row.length||closed)end();return rows;
  }
  function importProducts(state,csvText,idFactory,date=today()){
    const rows=parseCsv(csvText);if(rows.length<2||rows.length>501)throw Error("Provide 1–500 product rows.");
    const header=rows.shift().map(x=>x.trim().toLowerCase());
    for(const required of ["name","sku","category","price inr","cost inr","stock","reorder"])if(!header.includes(required))throw Error("Missing CSV column: "+required);
    const get=(r,key)=>r[header.indexOf(key)]??"";
    const amount=v=>{const s=v.trim();if(!/^\d+(?:\.\d{1,2})?$/.test(s))throw Error("Enter a valid INR amount.");return Math.round(Number(s)*100)};
    const qty=v=>{if(!/^\d+$/.test(v.trim()))throw Error("Use a whole number for stock and reorder.");return Number(v.trim())};
    let next=upgrade(state,date);
    for(let i=0;i<rows.length;i++){const r=rows[i];try{if(r.length!==header.length)throw Error("Wrong column count.");next=upsertProduct(next,{id:idFactory(),name:get(r,"name"),sku:get(r,"sku"),barcode:get(r,"barcode"),batch:get(r,"batch"),expiry:get(r,"nearest expiry"),location:get(r,"location"),category:get(r,"category"),price:amount(get(r,"price inr")),cost:amount(get(r,"cost inr")),stock:qty(get(r,"stock")),reorder:qty(get(r,"reorder"))},null,{date});}catch(e){throw Error("CSV row "+(i+2)+": "+e.message)}}
    return next;
  }
  return {fresh,upgrade,upsertProduct,deleteProduct,recordSale,refundSale,upsertSupplier,recordPurchase,upsertCustomer,recordExpense,voidExpense,findProduct,expenseTotal,parseCsv,importProducts,stockState,sum,profit,csv};
})();
if (typeof module !== "undefined" && module.exports) module.exports = StoreFlowDomain;
