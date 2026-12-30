"use strict";
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = n => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(n/100);
const uid = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)+Math.random().toString(36).slice(2);
const isoDay = (date=new Date())=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
const before = days=>{const d=new Date();d.setDate(d.getDate()-days);return isoDay(d)};
const fmtDate=d=>new Date(d+"T12:00:00").toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"});
const clone=x=>JSON.parse(JSON.stringify(x));
const key="storeflow-local-v1";
const fresh=StoreFlowDomain.fresh;
function demo(){
 const items=[["Notebook A5","ST-001","Stationery",6500,3800,42,10],["Ceramic Mug","HM-002","Home & living",19900,11000,6,10],["Cotton Tote Bag","AC-003","Accessories",24900,14000,22,5],["Desk Organizer","HM-004","Home & living",39900,23000,3,8],["Gel Pen Set","ST-005","Stationery",12900,6500,31,10],["Water Bottle","AC-006","Accessories",34900,21000,0,5]];
 const products=items.map(([name,sku,category,price,cost,stock,reorder],i)=>({id:"sample-"+i,name,sku,category,price,cost,stock,reorder}));
 const sales=[2,6,1,4,0,3,0].map((days,i)=>{const p=products[i%products.length]; const q=2+i;return {id:"demo-sale-"+i,customer:["Walk-in","Customer A","Walk-in","Customer B"][i%4],date:before(days),items:[{productId:p.id,name:p.name,sku:p.sku,price:p.price,cost:p.cost,qty:q}],total:p.price*q}});
 return StoreFlowDomain.upgrade({demo:true,products,sales},isoDay());
}
let state=fresh(),revision=0,server=false,token="",storeId="",storesList=[],currentStore=null,currentPage="dashboard",busy=false,filterText="",filterStock="all",toastTimer;
const pages={dashboard:"Overview",inventory:"Inventory",sales:"Sales & billing",purchases:"Purchases",suppliers:"Suppliers",ledger:"Stock history",customers:"Customers",expenses:"Expenses",reports:"Reports",settings:"Settings"};
const readLocal=()=>{try{const raw=JSON.parse(localStorage.getItem(key));return raw&&Array.isArray(raw.products)&&Array.isArray(raw.sales)?StoreFlowDomain.upgrade(raw,isoDay()):demo()}catch{return demo()}};
function toast(msg){$("toast").textContent=msg;$("toast").classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.remove("show"),3500)}
function theme(value){document.documentElement.dataset.theme=value;localStorage.setItem("storeflow-theme",value);$("theme").textContent=value==="dark"?"☼":"☾";$("theme").setAttribute("aria-label",value==="dark"?"Switch to light theme":"Switch to dark theme")}
const API_ORIGIN=window.STOREFLOW_API_ORIGIN||"";
const apiUrl=path=>API_ORIGIN+"/api"+path;
let backendState="connecting",lastBackendContact=0,connectionPromise=null;
function connectionState(next){backendState=next;const el=$("authConnection");if(!el)return;
 el.dataset.state=next;el.replaceChildren();if(next==="connecting"){const spinner=document.createElement("span");spinner.className="connection-spinner";spinner.setAttribute("aria-hidden","true");el.append(spinner," Connecting to your workspace…")}
 else if(next==="ready")el.textContent="Connected securely";else{el.textContent="Couldn't connect to the store service. ";const retry=document.createElement("button");retry.type="button";retry.className="text-button";retry.textContent="Try again";retry.onclick=()=>ensureBackend().catch(()=>{});el.append(retry)}}
async function checkHealth(){const res=await fetch(apiUrl("/health"),{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(18000)});if(res.ok&&(await res.json().catch(()=>null))?.status==="ok"){lastBackendContact=Date.now();return true}return false}
function ensureBackend(){
 if(backendState==="ready"&&Date.now()-lastBackendContact<9*60*1000)return Promise.resolve();
 if(connectionPromise)return connectionPromise;
 connectionState("connecting");
 connectionPromise=(async()=>{const deadline=Date.now()+125000;
  do{try{if(await checkHealth()){connectionState("ready");return}}catch{}if(Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,3500))}while(Date.now()<deadline);
  connectionState("unavailable");throw Error("Store service is taking longer than expected. Please try again.");
 })().finally(()=>{connectionPromise=null});return connectionPromise;
}
async function api(path,opts={}){
 await ensureBackend();
 let r;try{r=await fetch(apiUrl(path),{signal:AbortSignal.timeout(60000),credentials:"omit",...opts,headers:{"Content-Type":"application/json",...(token?{"Authorization":"Bearer "+token}:{}),...(storeId?{"X-Store-Id":storeId}:{}),...opts.headers}})}
 catch{lastBackendContact=0;connectionState("unavailable");throw Error("Connection interrupted. Check the server and try again.")}
 const body=await r.json().catch(()=>null);
 if(body===null){lastBackendContact=0;connectionState("unavailable");throw Error("The store service is not ready yet. Please try again.")}
 lastBackendContact=Date.now();if(!r.ok){const e=new Error(body.error||"Request failed.");e.status=r.status;throw e}return body;
}
async function persist(next){
 if(busy)throw Error("Another change is being saved. Please wait.");
 busy=true;
 try{if(server){const result=await api("/workspace",{method:"PUT",body:JSON.stringify({revision,state:next})});applyWorkspace(result)}else{localStorage.setItem(key,JSON.stringify(next));state=next}}finally{busy=false}
}
function applyWorkspace(result){revision=result.revision;state=StoreFlowDomain.upgrade(result.state,isoDay());if(result.store){currentStore=result.store;storeId=result.store.id;sessionStorage.setItem("storeflow-store",storeId);updateStoreSelector()}}
async function commit(next,msg){await persist(next);render();toast(msg)}
async function transaction(action,payload,msg){
 if(busy)throw Error("Another change is being saved.");
 if(!server){const next=action==="sale"?StoreFlowDomain.recordSale(state,payload):StoreFlowDomain.recordPurchase(state,payload);await commit(next,msg);return}
 busy=true;
 try{const result=await api("/workspace/operation",{method:"POST",body:JSON.stringify({revision,action,payload})});applyWorkspace(result);render();toast(msg)}
 finally{busy=false}
}
const stockState=StoreFlowDomain.stockState;
function pill(p){return '<span class="pill '+stockState(p)+'">'+({out:"Out of stock",low:"Low stock",ok:"In stock"}[stockState(p)])+'</span>'}
function initials(name){return name.trim().split(/\s+/).slice(0,2).map(s=>s[0]||"").join("").toUpperCase()}
function metric(label,value,caption,icon,extra=""){return '<article class="card metric"><div class="metric-top">'+label+'<span aria-hidden="true" class="metric-icon '+extra+'">'+icon+'</span></div><div class="metric-value">'+value+'</div><div class="metric-foot">'+caption+'</div></article>'}
function head(title,desc,actions=""){return '<div class="page-head"><div><h1>'+title+'</h1><p>'+desc+'</p></div><div class="button-group">'+actions+'</div></div>'}
function btn(label,action,cls="secondary"){return '<button class="btn '+cls+'" data-action="'+action+'">'+label+'</button>'}
function demoNote(){return state.demo?'<div class="demo-note"><span>Sample data is enabled for this local demo.</span><button data-action="clear-demo">Start with an empty store</button></div>':""}
const getSales=(days=7)=>state.sales.filter(s=>s.date>=before(days-1)&&s.date<=isoDay());
const sum=StoreFlowDomain.sum;
const profit=StoreFlowDomain.profit;
function salesChart(){const data=Array.from({length:7},(_,i)=>{const day=before(6-i);return {day,val:sum(state.sales.filter(s=>s.date===day))}});const max=Math.max(10000,...data.map(x=>x.val));const scale=Math.ceil(max/10000)*10000;return '<div class="chart" role="img" aria-label="Sales over the last seven days: '+esc(data.map(x=>fmtDate(x.day)+": "+money(x.val)).join(", "))+'"><div class="axis">'+[1,.75,.5,.25,0].map(v=>'<span>'+money(Math.round(scale*v))+'</span>').join("")+'</div><div class="chart-inner">'+data.map(x=>'<div class="bar-item"><div class="bar-track"><div class="bar" title="'+esc(money(x.val))+'" style="height:'+x.val/scale*100+'%"></div></div><span class="bar-label">'+new Date(x.day+"T12:00:00").toLocaleDateString("en-IN",{weekday:"short"})+'</span></div>').join("")+'</div></div>'}
function salesTable(sales,limit=Infinity){return '<div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th class="num">Items</th><th class="num">Amount</th><th></th></tr></thead><tbody>'+sales.slice().sort((a,b)=>b.date.localeCompare(a.date)).slice(0,limit).map(s=>'<tr><td><strong>#'+esc(s.id.slice(-8).toUpperCase())+'</strong></td><td>'+esc(s.customer)+'</td><td>'+fmtDate(s.date)+'</td><td class="num">'+s.items.reduce((n,x)=>n+x.qty,0)+'</td><td class="num"><strong>'+money(s.total)+'</strong></td><td class="num"><button class="text-button" data-action="receipt" data-id="'+esc(s.id)+'">Receipt</button></td></tr>').join("")+'</tbody></table></div>'+(!sales.length?'<div class="empty">No sales recorded yet.</div>':"")}
function dashboard(){let week=getSales(),alerts=state.products.filter(p=>stockState(p)!=="ok").sort((a,b)=>a.stock-b.stock);return head("Store overview","Track your sales, products and inventory in one place.",btn("＋ Add product","add")+btn("＋ New sale","sale","primary"))+demoNote()+'<div class="metrics">'+metric("Revenue",money(sum(week)),"Last 7 days","₹","green")+metric("Gross profit",money(profit(week)),"Before operating expenses","₹","green")+metric("Products",state.products.length,state.products.reduce((s,p)=>s+p.stock,0)+" units in stock","▤")+metric("Stock alerts",alerts.length,"At or below reorder level","!","amber")+'</div><div class="panel-grid"><section class="card panel"><div class="panel-head"><div><h2>Sales performance</h2><p>Daily revenue · Last 7 days</p></div><button class="text-button" data-action="reports">View report →</button></div>'+salesChart()+'</section><section class="card panel"><div class="panel-head"><div><h2>Stock alerts</h2><p>Products that need restocking</p></div><button class="text-button" data-action="inventory">View all →</button></div>'+ (alerts.length?alerts.slice(0,5).map(p=>'<div class="stock-item"><span class="item-avatar">'+esc(initials(p.name))+'</span><div><div class="item-title">'+esc(p.name)+'</div><div class="item-sub">'+esc(p.sku)+' · Reorder at '+p.reorder+'</div></div><span class="pill '+stockState(p)+'">'+p.stock+' left</span></div>').join(""):'<div class="empty">All products have sufficient stock.</div>')+'</section></div><section class="card table-card"><div class="panel-head"><div><h2>Recent transactions</h2><p>Latest sales and invoices</p></div><button class="text-button" data-action="sales">View all →</button></div>'+salesTable(state.sales,5)+'</section>'}
function inventoryRows(){const query=filterText.toLowerCase().trim();const rows=state.products.filter(p=>(!query||[p.name,p.sku,p.category,p.barcode||""].some(s=>s.toLowerCase().includes(query)))&&(filterStock==="all"||stockState(p)===filterStock));return '<div class="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th class="num">Selling price</th><th class="num">Stock</th><th>Status</th><th class="num">Actions</th></tr></thead><tbody>'+rows.map(p=>'<tr><td><strong>'+esc(p.name)+'</strong><div class="item-sub">'+esc(p.sku)+'</div></td><td>'+esc(p.category)+'</td><td class="num">'+money(p.price)+'</td><td class="num">'+p.stock+'</td><td>'+pill(p)+'</td><td><div class="table-actions"><button class="text-button" data-action="edit" data-id="'+esc(p.id)+'">Edit</button><button class="text-button" data-action="delete" data-id="'+esc(p.id)+'">Delete</button></div></td></tr>').join("")+'</tbody></table></div>'+(!rows.length?'<div class="empty">No matching products.</div>':"")}
function inventory(){return head("Inventory","Manage products, stock, pricing and reorder levels.",btn("Import CSV","import-products")+btn("Export CSV","export-products")+btn("＋ Add product","add","primary"))+demoNote()+'<div class="filters"><input id="search" type="search" aria-label="Search products" placeholder="Search name, SKU, barcode or category" value="'+esc(filterText)+'"><select id="stockFilter" aria-label="Filter stock"><option value="all">All stock levels</option><option value="ok">In stock</option><option value="low">Low stock</option><option value="out">Out of stock</option></select></div><section class="card" id="inventoryRows">'+inventoryRows()+'</section>'}
function sales(){return head("Sales & billing","Record sales, automatically update inventory and view receipts.",btn("Export CSV","export-sales")+(server&&sessionStorage.getItem("sf-sale-draft-"+storeId)?btn("Resume draft","resume-sale"):"")+btn("＋ New sale","sale","primary"))+demoNote()+'<div class="metrics">'+metric("All-time revenue",money(sum(state.sales)),"Recorded sales","₹","green")+metric("Invoices",state.sales.length,"All recorded transactions","▧")+metric("Units sold",state.sales.reduce((n,s)=>n+s.items.reduce((a,x)=>a+x.qty,0),0),"Across all invoices","▤")+(currentStore?.role==="CASHIER"?metric("Workspace","Cashier","Your recorded transactions","▤"):metric("Gross profit",money(profit(state.sales)),"Before expenses","₹","green"))+'</div><section class="card table-card"><div class="panel-head"><h2>All transactions</h2></div>'+salesTable(state.sales)+'</section>'}
function reports(){const week=getSales(),month=getSales(30);const inv=state.products.reduce((n,p)=>n+p.stock*p.cost,0);return head("Reports","Understand your store performance.",btn("Export sales CSV","export-sales"))+demoNote()+'<div class="metrics">'+metric("7-day revenue",money(sum(week)),"Last 7 days","₹","green")+metric("30-day revenue",money(sum(month)),"Last 30 days","₹")+metric("30-day gross profit",money(profit(month)),"Before expenses","₹","green")+metric("Stock at cost",money(inv),"Current inventory","▤")+'</div><div class="panel-grid"><section class="card panel"><div class="panel-head"><div><h2>Daily revenue</h2><p>Last 7 days</p></div></div>'+salesChart()+'</section><section class="card panel"><div class="panel-head"><h2>Top products · 30 days</h2></div>'+topProducts(month)+'</section></div>'}
function topProducts(list){const counts=new Map();list.forEach(s=>s.items.forEach(x=>{const a=counts.get(x.productId)||{name:x.name,qty:0,revenue:0};a.qty+=x.qty;a.revenue+=x.price*x.qty;counts.set(x.productId,a)}));return [...counts.values()].sort((a,b)=>b.revenue-a.revenue).slice(0,5).map(x=>'<div class="stock-item"><span class="item-avatar">'+esc(initials(x.name))+'</span><div><div class="item-title">'+esc(x.name)+'</div><div class="item-sub">'+x.qty+' units sold</div></div><strong style="margin-left:auto">'+money(x.revenue)+'</strong></div>').join("")||'<div class="empty">No sales in this period.</div>'}
function settings(){return head("Settings","Manage this workspace.")+'<div class="settings-list">'+teamSettings()+'<section class="card setting"><div><h3>Appearance</h3><p>Switch between light and dark mode.</p></div>'+btn("Toggle theme","theme")+'</section><section class="card setting"><div><h3>Data storage</h3><p>'+ (server?"Your store is saved to the server under your account.":"Local demo: data is saved in this browser only.")+'</p></div>'+(currentStore?.role==="CASHIER"?"":btn("Download backup","backup")+(server&&currentStore?.role==="OWNER"?btn("Restore backup","restore"):""))+'</section>'+(server?'<section class="card setting"><div><h3>Account</h3><p>Sign out of your private workspace.</p></div>'+btn("Sign out","logout")+'</section>': '<section class="card setting"><div><h3>Sample data</h3><p>Erase the local workspace and start from scratch.</p></div>'+btn("Clear store","clear-demo","danger")+'</section>')+'</div>'}
function route(){const wanted=location.hash.slice(1);currentPage=Object.hasOwn(pages,wanted)?wanted:"dashboard";if(server&&currentStore?.role==="CASHIER"&&!["sales","settings"].includes(currentPage))currentPage="sales";closeNav();render()}
function render(){document.querySelectorAll("[data-page]").forEach(a=>{a.classList.toggle("active",a.dataset.page===currentPage);a.setAttribute("aria-current",a.dataset.page===currentPage?"page":"false")});$("breadcrumb").textContent=pages[currentPage];$("app").innerHTML=({dashboard,inventory,sales,purchases,suppliers,ledger,customers,expenses,reports:businessReports,settings}[currentPage])();if($("stockFilter"))$("stockFilter").value=filterStock;if($("ledgerFilter"))$("ledgerFilter").value=ledgerType}
function closeNav(){$("sidebar").classList.remove("open");$("overlay").classList.remove("show");$("menu").setAttribute("aria-expanded","false")}
function openForm(title,html,onSubmit,submit="Save"){
 $("modalTitle").textContent=title;$("modalBody").innerHTML=html;$("formError").textContent="";$("modalSubmit").textContent=submit;$("modalSubmit").hidden=false;$("cancelModal").textContent="Cancel";$("modalForm").onsubmit=async e=>{e.preventDefault();$("formError").textContent="";$("modalSubmit").disabled=true;try{await onSubmit(new FormData(e.target));$("modal").close()}catch(err){$("formError").textContent=err.message}finally{$("modalSubmit").disabled=false}};if(!$("modal").open)$("modal").showModal()}
function field(label,name,value="",type="text",attrs=""){return '<div class="field"><label for="f-'+name+'">'+label+'</label><input id="f-'+name+'" name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attrs+' required></div>'}
function productForm(existing){const p=existing||{name:"",sku:"",category:"",price:"",cost:"",stock:0,reorder:5};openForm(existing?"Edit product":"Add product",field("Product name","name",p.name,"text",'maxlength="100"')+'<div class="form-grid">'+field("SKU","sku",p.sku,"text",'maxlength="40"')+field("Category","category",p.category,"text",'maxlength="60"')+optionalField("Barcode / QR code","barcode",p.barcode||"","text",'maxlength="80"')+field("Selling price (₹)","price",p.price===""?"":p.price/100,"number",'min="0" max="10000000" step="0.01"')+field("Cost price (₹)","cost",p.cost===""?"":p.cost/100,"number",'min="0" max="10000000" step="0.01"')+field("Stock quantity","stock",p.stock,"number",'min="0" max="1000000" step="1"')+field("Low-stock threshold","reorder",p.reorder,"number",'min="0" max="1000000" step="1"')+'</div>'+(existing?optionalField("Reason for stock change (required if quantity changes)","reason","","text",'maxlength="160"'):""),async f=>{const product={id:existing?.id||uid(),name:String(f.get("name")).trim(),sku:String(f.get("sku")).trim(),category:String(f.get("category")).trim(),barcode:String(f.get("barcode")||"").trim(),price:Math.round(Number(f.get("price"))*100),cost:Math.round(Number(f.get("cost"))*100),stock:Number(f.get("stock")),reorder:Number(f.get("reorder"))};const next=StoreFlowDomain.upsertProduct(state,product,existing?.id,{date:isoDay(),reason:f.get("reason")});await commit(next,existing?"Product updated":"Product added")})}
function saleForm(resume=false){
 const available=state.products.filter(p=>p.stock>0);if(!available.length){toast("Add or restock a product before recording a sale.");return}
 const draftKey="sf-sale-draft-"+storeId;
 let draft=null;if(resume&&server){try{draft=JSON.parse(sessionStorage.getItem(draftKey))}catch{}}
 const saleId=draft?.id||uid(), options=available.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' · '+money(p.price)+' ('+p.stock+' available)</option>').join("");
 const line=()=>'<div class="line-item"><select aria-label="Product" name="product" required>'+options+'</select><input name="qty" aria-label="Quantity" type="number" min="1" max="1000000" value="1" required><button type="button" class="icon-button remove-line" aria-label="Remove item">×</button></div>';
 const active=state.customers.filter(c=>c.active),customerOptions=active.length?'<div class="field"><label for="saleCustomer">Saved customer (optional)</label><select id="saleCustomer" name="customerId"><option value="">Walk-in / type name</option>'+active.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join("")+'</select></div>':"";
 openForm("New sale",'<p class="sales-note">Stock changes only when the sale is saved. '+(server?"Offline drafts can be reviewed and submitted when you reconnect.":"Local preview data is saved on this device.")+'</p>'+customerOptions+field("Customer name","customer","Walk-in","text",'maxlength="100"')+scanSupport()+'<div id="lines">'+line()+'</div><button type="button" id="addLine" class="text-button">＋ Add another item</button><div class="total-box"><span>Total</span><span id="saleTotal">—</span></div>',async f=>{
 const payload={id:saleId,customer:String(f.get("customer")).trim(),customerId:f.get("customerId")||"",date:isoDay(),items:f.getAll("product").map((productId,i)=>({productId,qty:Number(f.getAll("qty")[i])}))};
 if(server){sessionStorage.setItem(draftKey,JSON.stringify({id:saleId,items:payload.items}));if(!navigator.onLine){render();throw Error("You are offline. Draft saved; review and retry when connected.")}}
 await transaction("sale",payload,"Sale saved and stock updated.");if(server){sessionStorage.removeItem(draftKey);render()}
 },"Record sale");
 const rows=$("lines"),recalc=()=>{$("saleTotal").textContent=money([...rows.querySelectorAll(".line-item")].reduce((n,row)=>n+(state.products.find(x=>x.id===row.querySelector("select").value)?.price||0)*(Number(row.querySelector("input").value)||0),0))};
 const addRow=(product,qty=1)=>{if(rows.children.length>=50){toast("Maximum 50 items.");return}rows.insertAdjacentHTML("beforeend",line());const row=rows.lastElementChild;if(product)row.querySelector("select").value=product;row.querySelector("input").value=qty;recalc()};
 if(draft?.items?.length){rows.innerHTML="";for(const x of draft.items){if(available.some(p=>p.id===x.productId))addRow(x.productId,x.qty)}if(!rows.children.length)addRow()}
 rows.addEventListener("input",recalc);rows.addEventListener("click",e=>{if(e.target.closest(".remove-line")&&rows.children.length>1){e.target.closest(".line-item").remove();recalc()}});
 $("addLine").onclick=()=>addRow();let scanned=false;
 bindScanner(p=>{const match=[...rows.children].find(r=>r.querySelector("select").value===p.id);if(!scanned&&rows.children.length===1&&Number(rows.firstElementChild.querySelector("input").value)===1&&!draft){rows.firstElementChild.querySelector("select").value=p.id;scanned=true;recalc()}else if(match){match.querySelector("input").value=Number(match.querySelector("input").value)+1;recalc()}else addRow(p.id);scanned=true});
 recalc();
}

function receipt(id){const s=state.sales.find(x=>x.id===id);if(!s)return;openForm("Receipt",'<article class="receipt"><h2>StoreFlow · Sales receipt</h2><p>Invoice: #'+esc(s.id.slice(-8).toUpperCase())+'</p><p>'+esc(s.customer)+' · '+fmtDate(s.date)+'</p><table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody>'+s.items.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+x.qty+'</td><td>'+money(x.qty*x.price)+'</td></tr>').join("")+'</tbody></table><div class="total-box"><span>Total</span><span>'+money(s.total)+'</span></div><p class="muted">Sales receipt only; not a GST tax invoice.</p></article>',()=>{});$("modalSubmit").textContent="Print / Save PDF";$("cancelModal").textContent="Close";$("modalForm").onsubmit=e=>{e.preventDefault();window.print()}}
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
const csv=StoreFlowDomain.csv;
function confirmAction(title,message,handler){openForm(title,'<p>'+esc(message)+'</p>',handler,"Confirm")}
async function doAction(e){const el=e.target.closest("[data-action]");if(!el)return;const {action,id}=el.dataset;try{if(action==="retry")location.reload();else if(pages[action])location.hash=action;else if(action==="add")productForm();else if(action==="edit"){const p=state.products.find(x=>x.id===id);if(p)productForm(p)}else if(action==="delete"){const p=state.products.find(x=>x.id===id);if(p)confirmAction("Delete product","Delete "+p.name+"? Stock must be zero. Historical receipts will be preserved.",async()=>{const next=StoreFlowDomain.deleteProduct(state,id);await commit(next,"Product deleted")})}else if(action==="sale")saleForm();else if(action==="resume-sale")saleForm(true);else if(action==="receipt")receipt(id);else if(action==="theme")theme(document.documentElement.dataset.theme==="dark"?"light":"dark");else if(action==="clear-demo")confirmAction("Clear local store","This removes all local products, sales, suppliers, purchases and stock history. Export a backup first if needed.",()=>commit(fresh(),"Store cleared"));else if(action==="backup")download("storeflow-backup-"+isoDay()+".json",JSON.stringify(state,null,2),"application/json");else if(action==="export-products")download("storeflow-products.csv",csv([["Name","SKU","Barcode","Category","Price INR","Cost INR","Stock","Reorder"],...state.products.map(p=>[p.name,p.sku,p.barcode||"",p.category,p.price/100,p.cost/100,p.stock,p.reorder])]),"text/csv;charset=utf-8");else if(action==="export-sales")download("storeflow-sales.csv",csv([["Invoice","Date","Customer","Units","Total INR"],...state.sales.map(s=>[s.id,s.date,s.customer,s.items.reduce((n,x)=>n+x.qty,0),s.total/100])]),"text/csv;charset=utf-8");else if(action==="logout"){await api("/auth/logout",{method:"POST"});token="";sessionStorage.removeItem("storeflow-session");state=fresh();currentStore=null;storeId="";sessionStorage.removeItem("storeflow-store");authScreen()}else if(["add-supplier","edit-supplier","toggle-supplier","new-purchase","purchase-detail","export-suppliers","export-purchases","export-ledger"].includes(action))await operationsAction(action,id);else await advancedAction(action,id)}catch(err){toast(err.message)}}
function authScreen(mode="login",email="",developmentCode=""){
 $("sidebar").hidden=true;document.querySelector("main").style.marginLeft="0";$("storeSelect").hidden=true;
 const register=mode==="register",verify=mode==="verify",reset=mode==="reset",forgot=mode==="forgot";
 const title=register?"Create your StoreFlow account":verify?"Verify your email":reset?"Reset password":forgot?"Recover account":"Sign in to StoreFlow";
 const description=register?"Create a secure account to manage your store.":verify?"Enter the six-digit email code.":reset?"Enter the code and choose a new password.":forgot?"Request a code for your verified account.":"Manage your private store workspace.";
 const fields=field("Email","email",email,"email",'maxlength="254" autocomplete="email"')+(verify||reset?field("Verification code","code",developmentCode,"text",'inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"'):"")+(verify||forgot?"":field(reset?"New password":"Password","password","","password",'minlength="12" maxlength="72" autocomplete="'+(register||reset?"new-password":"current-password")+'"'))+(register?field("Confirm password","confirmPassword","","password",'minlength="12" maxlength="72" autocomplete="new-password"')+'<p class="password-hint muted">Use at least 12 characters. A verification code will be sent to your email.</p>':"");
 const actionText=register?"Create account":verify?"Verify email":reset?"Reset password":forgot?"Send recovery code":"Sign in";
 const links=verify?'<button id="resendCode" class="text-button">Resend verification code</button>':mode==="login"?'<button id="forgotLink" class="text-button">Forgot password?</button><button id="verifyLink" class="text-button">Verify account</button>':'';
 $("app").innerHTML='<section class="card panel auth-card"><div class="auth-brand"><span class="brandmark">S</span><strong>StoreFlow</strong></div><h1>'+title+'</h1><p class="muted auth-description">'+description+'</p><div id="authConnection" class="auth-connection" role="status" aria-live="polite"></div>'+(developmentCode?'<p class="demo-note">Local development code: '+esc(developmentCode)+' (never shown in production)</p>':"")+'<form id="authForm">'+fields+'<p id="authError" class="error" role="alert"></p><button class="btn primary auth-submit" type="submit">'+actionText+'</button></form><div class="auth-links">'+links+'</div><div class="auth-switch">'+(mode==="login"?'<span>New to StoreFlow?</span><button id="registerLink" type="button" class="btn secondary">Create account</button>':'<span>Already have an account?</span><button id="backLogin" type="button" class="btn secondary">Back to sign in</button>')+'</div></section>';
 connectionState(backendState);
 $("authForm").onsubmit=async e=>{e.preventDefault();const form=e.target,f=new FormData(form),button=form.querySelector("button[type=submit]");$("authError").textContent="";
 if(register&&f.get("password")!==f.get("confirmPassword")){$("authError").textContent="Passwords do not match.";return}
 f.delete("confirmPassword");button.disabled=true;button.textContent=register?"Creating account…":verify?"Verifying…":forgot?"Sending code…":reset?"Resetting password…":"Signing in…";
 const links=[...$("app").querySelectorAll(".auth-switch button,.auth-links button")];links.forEach(b=>b.disabled=true);
 try{
 const r=await api("/auth/"+mode,{method:"POST",body:JSON.stringify(Object.fromEntries(f))});
 if(mode==="forgot"){authScreen("reset",f.get("email"),r.developmentCode||"");toast("If eligible, a recovery code was sent.")}
 else if(mode==="reset"){authScreen("login",f.get("email"));toast("Password reset. Sign in with the new password.")}
 else if(r.requiresVerification){authScreen("verify",f.get("email"),r.developmentCode||"")}
 else if(r.token){token=r.token;storeId="";sessionStorage.setItem("storeflow-session",token);await loadAccount();route()}
 }catch(err){if($("authForm")===form)$("authError").textContent=err.message}finally{button.disabled=false;button.textContent=actionText;links.forEach(b=>b.disabled=false)}};
 if($("registerLink"))$("registerLink").onclick=()=>authScreen("register",$("f-email").value);
 if($("forgotLink"))$("forgotLink").onclick=()=>authScreen("forgot",$("f-email").value);
 if($("verifyLink"))$("verifyLink").onclick=()=>authScreen("verify",$("f-email").value);
 if($("backLogin"))$("backLogin").onclick=()=>authScreen("login",$("f-email").value);
 if($("resendCode"))$("resendCode").onclick=async()=>{try{const e=$("f-email").value;const r=await api("/auth/resend",{method:"POST",body:JSON.stringify({email:e})});authScreen("verify",e,r.developmentCode||"");toast("If eligible, a verification code was sent.")}catch(err){$("authError").textContent=err.message}};
}
async function loadAccount(){
 storesList=await api("/stores");
 if(!storesList.some(s=>s.id===storeId))storeId=storesList[0]?.id||"";
 const r=await api("/workspace");applyWorkspace(r);$("sidebar").hidden=false;document.querySelector("main").style.marginLeft="";
 document.querySelector(".sidebar-footer").innerHTML='<span class="status-dot"></span> Private workspace <small>Data saved to your store</small>';updateStoreSelector();
}

async function init(){
 if(window.top!==window.self){document.body.replaceChildren(document.createTextNode("Open StoreFlow in its own browser tab."));return}
 theme(localStorage.getItem("storeflow-theme")||"light");$("today").textContent=new Date().toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"});
 $("theme").onclick=()=>theme(document.documentElement.dataset.theme==="dark"?"light":"dark");
 $("menu").onclick=()=>{$("sidebar").classList.toggle("open");$("overlay").classList.toggle("show");$("menu").setAttribute("aria-expanded",String($("sidebar").classList.contains("open")))};
 $("overlay").onclick=closeNav;$("closeModal").onclick=$("cancelModal").onclick=()=>$("modal").close();document.addEventListener("click",doAction);
 $("app").addEventListener("input",e=>{if(e.target.id==="search"){filterText=e.target.value;$("inventoryRows").innerHTML=inventoryRows()}else if(e.target.id==="supplierSearch"){supplierQuery=e.target.value;$("supplierRows").innerHTML=supplierRows()}else if(e.target.id==="purchaseSearch"){purchaseQuery=e.target.value;$("purchaseRows").innerHTML=purchaseRows()}else if(e.target.id==="ledgerSearch"){ledgerQuery=e.target.value;$("ledgerRows").innerHTML=ledgerRows()}else if(e.target.id==="customerSearch"){customerQuery=e.target.value;$("customerRows").innerHTML=customerRows()}else if(e.target.id==="expenseSearch"){expenseQuery=e.target.value;$("expenseRows").innerHTML=expenseRows()}});
 $("app").addEventListener("change",e=>{if(e.target.id==="stockFilter"){filterStock=e.target.value;$("inventoryRows").innerHTML=inventoryRows()}else if(e.target.id==="ledgerFilter"){ledgerType=e.target.value;$("ledgerRows").innerHTML=ledgerRows()}});
 window.addEventListener("hashchange",()=>{if(!server||token)route()});
 $("storeSelect").onchange=async e=>{const previous=storeId;storeId=e.target.value;try{await loadAccount();route();toast("Store switched")}catch(err){storeId=previous;updateStoreSelector();toast(err.message)}};
 $("modal").addEventListener("close",stopScanner);
 if("serviceWorker" in navigator&&location.protocol!=="file:")navigator.serviceWorker.register("sw.js").catch(()=>{});
 // A static production frontend never falls back to a local/demo store.
 if(!API_ORIGIN&&["localhost","127.0.0.1",""].includes(location.hostname)){
  let localPreview=location.protocol==="file:";
  if(!localPreview){try{const r=await fetch(apiUrl("/health"),{cache:"no-store",signal:AbortSignal.timeout(10000)});if(r.status===404)localPreview=true;else if(r.ok&&(await r.json()).status==="ok"){lastBackendContact=Date.now();backendState="ready"}}catch{}}
  if(localPreview){$("sidebar").hidden=false;state=readLocal();route();return}
 }
 server=true;token=sessionStorage.getItem("storeflow-session")||"";storeId=sessionStorage.getItem("storeflow-store")||"";
 if(token){
  try{await ensureBackend();await loadAccount();route();return}
  catch(err){if(err.status===401){token="";sessionStorage.removeItem("storeflow-session")}else{$("app").innerHTML='<section class="card panel auth-card loading-card"><span class="brandmark">S</span><h1>Unable to connect</h1><p class="muted">Your session is preserved. Try connecting again.</p><button class="btn primary" data-action="retry">Retry connection</button></section>';return}}
 }
 authScreen();ensureBackend().catch(()=>{});

}
init().catch(()=>{$("app").textContent="Unable to start StoreFlow. Reload to try again."});
