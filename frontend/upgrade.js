"use strict";
/* StoreFlow 2.0 workspace additions. No third-party services required. */
const HI={"Overview":"अवलोकन","Inventory":"स्टॉक","Sales & billing":"बिक्री और बिलिंग","Purchases":"खरीद","Suppliers":"आपूर्तिकर्ता","Stock history":"स्टॉक इतिहास","Customers":"ग्राहक","Expenses":"खर्च","Reports":"रिपोर्ट","Settings":"सेटिंग्स","Store overview":"दुकान का अवलोकन","Add product":"उत्पाद जोड़ें","New sale":"नई बिक्री","Search workspace":"खोजें","Notifications":"सूचनाएँ","Help":"सहायता","Sign out":"लॉग आउट","Revenue":"बिक्री आय","Gross profit":"सकल लाभ","Products":"उत्पाद","Stock alerts":"स्टॉक चेतावनी","Sales performance":"बिक्री का प्रदर्शन","Recent transactions":"हाल के लेन-देन","Language":"भाषा"};
let uiLanguage=localStorage.getItem("sf-language")||"en";
const uiText=t=>uiLanguage==="hi"?(HI[t]||t):t;
const isManager=()=>currentStore?.role!=="CASHIER";
const currentPrefs=()=>{try{return JSON.parse(localStorage.getItem("sf-ui-"+(storeId||"local")))||{}}catch{return {}}};
const savePrefs=p=>localStorage.setItem("sf-ui-"+(storeId||"local"),JSON.stringify(p));
function setWorkspaceTools(show){
 $("workspaceTools").hidden=!show;
 $("headerProfile").hidden=!show;
 if(!show)$("headerProfile").textContent="SF";
}
function applyLanguage(){
 document.documentElement.lang=uiLanguage;
 document.querySelectorAll("[data-page]").forEach(a=>{const icon=a.querySelector("span");if(icon)a.replaceChildren(icon,document.createTextNode(uiText(pages[a.dataset.page])))});
 $("breadcrumb").textContent=uiText(pages[currentPage]||"Overview");
 if(uiLanguage==="hi")for(const el of $("app").querySelectorAll("h1,h2,h3,.metric-top,.btn")){
   const target=el.querySelector(".btn-label,.metric-label")||(el.childElementCount===0?el:null);
   if(target&&HI[target.textContent.trim().replace(/^＋ /,"")])target.textContent=uiText(target.textContent.trim().replace(/^＋ /,""));
 }
 $("workspaceSearch").setAttribute("aria-label",uiText("Search workspace"));$("workspaceSearch").title=uiText("Search workspace")+" (Ctrl+K)";
 $("workspaceBell").setAttribute("aria-label",uiText("Notifications"));$("workspaceHelp").setAttribute("aria-label",uiText("Help"));
}
function setupUpgradeUI(){
 $("workspaceSearch").onclick=globalSearch;$("workspaceBell").onclick=notifications;$("workspaceHelp").onclick=helpCenter;$("headerProfile").onclick=()=>{location.hash="settings"};
 document.addEventListener("keydown",e=>{
  if($("sidebar").hidden||$("modal").open||e.target.matches("input,textarea,select,[contenteditable]"))return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){e.preventDefault();globalSearch()}
  else if(e.altKey&&e.key.toLowerCase()==="n"){e.preventDefault();saleForm()}
 });
}
function infoDialog(title,content){openForm(title,content,()=>{});$("modalSubmit").hidden=true;$("cancelModal").textContent="Close"}
function alertsForStore(){
 const low=state.products.filter(p=>p.stock<=p.reorder),expiry=state.products.filter(p=>p.stock>0&&p.expiry&&p.expiry<=isoDay(new Date(Date.now()+30*86400000)));
 return {low,expiry};
}
function notifications(){
 const {low,expiry}=alertsForStore(),today=state.sales.filter(s=>s.date===isoDay()),returns=(state.returns||[]).filter(r=>r.date===isoDay());
 infoDialog("Notifications",'<div class="upgrade-summary"><h3>Today’s sales</h3><p>'+money(sum(today)-sum(returns))+' net revenue from '+today.length+' receipts.</p></div>'+
 (isManager()?'<h3>Low stock ('+low.length+')</h3>'+low.map(p=>'<div class="notice-row"><span>'+esc(p.name)+' · '+p.stock+' left</span><button type="button" class="text-button" data-action="reorder-product" data-id="'+esc(p.id)+'">Review</button></div>').join("")+
 '<h3>Expiry reminders ('+expiry.length+')</h3>'+expiry.map(p=>'<div class="notice-row"><span>'+esc(p.name)+' · '+esc(p.expiry)+'</span><span class="pill '+(p.expiry<isoDay()?"out":"low")+'">'+(p.expiry<isoDay()?"Expired":"Due within 30 days")+'</span></div>').join(""):"")+
 (!low.length&&!expiry.length?'<p class="muted">No stock reminders.</p>':"")+'<p class="muted">These reminders are updated when the workspace loads or changes; no background email is sent.</p>');
}
function helpCenter(){
 infoDialog("StoreFlow help",'<div class="help-list">'+[["Start a store","Use Settings → Store workspace to name your store. Add products and stock in Inventory."],["Record a sale","Open Sales & billing, select products or scan a barcode, choose a payment record, then save. Stock changes after server confirmation."],["Returns","Open the original receipt and record a full return. Only sellable items should be restocked. Actual refunds must be handled separately."],["Purchases","Add a supplier, then record received inventory and purchase cost."],["Keep data safe","Export a backup regularly. Restore only into an empty store."],["Shortcuts","Ctrl/Command + K opens search. Alt + N opens checkout. Escape closes a dialog."],["Connection","If the free backend is sleeping, keep the StoreFlow page open while it starts. Your data remains on the server."]].map(([h,t])=>'<details><summary>'+h+'</summary><p>'+t+'</p></details>').join("")+'</div>');
}
function globalSearch(){
 const pageRows=Object.entries(pages).filter(([id])=>isManager()||["sales","settings"].includes(id)).map(([id,label])=>({label,detail:"Page",action:id}));
 const products=state.products.map(p=>({label:p.name,detail:p.sku,action:isManager()?"search-product":"search-checkout",id:p.id}));
 const receipts=state.sales.map(s=>({label:"#"+s.id.slice(-8).toUpperCase(),detail:s.customer+" · "+s.date,action:"receipt",id:s.id}));
 const more=isManager()?[...state.customers.map(c=>({label:c.name,detail:"Customer",action:"customer-history",id:c.id})),...state.suppliers.map(s=>({label:s.name,detail:"Supplier",action:"edit-supplier",id:s.id}))]:[];
 infoDialog("Search workspace",'<div class="field"><label for="globalQuery">Search pages, products and receipts</label><input autofocus type="search" id="globalQuery" placeholder="Enter name, SKU or invoice"></div><div id="globalResults"></div>');
 const draw=()=>{$("globalResults").innerHTML=[...pageRows,...products,...receipts,...more].filter(x=>(x.label+" "+x.detail).toLowerCase().includes($("globalQuery").value.toLowerCase().trim())).slice(0,30).map(x=>'<button type="button" class="search-result" data-action="'+esc(x.action)+'" data-id="'+esc(x.id||"")+'"><strong>'+esc(x.label)+'</strong><small>'+esc(x.detail)+'</small></button>').join("")||'<p class="empty">No matching results.</p>'};
 $("globalQuery").oninput=draw;$("globalQuery").focus();draw();
}
function receiptReturnButton(s){const returned=(state.returns||[]).find(r=>r.saleId===s.id);return returned?'<div class="upgrade-summary">Returned on '+esc(returned.date)+' · '+money(returned.total)+' · '+esc(returned.reason)+'</div>':isManager()?'<button type="button" class="btn secondary" data-action="return-sale" data-id="'+esc(s.id)+'">Record full return</button>':""}
function returnForm(id){
 const sale=state.sales.find(s=>s.id===id);if(!sale||!isManager())return;
 openForm("Return sale",'<p class="sales-note">Record a full return of '+money(sale.total)+'. This does not transfer money. Original receipt remains in history. Choose whether all items are sellable.</p>'+field("Reason","reason","","text",'maxlength="160"')+'<div class="field"><label for="returnStock">Stock handling</label><select id="returnStock" name="restock"><option value="yes">Restock all items (sellable)</option><option value="no">Do not restock (damaged / unsellable)</option></select></div>',async f=>transaction("return",{id:uid(),saleId:id,reason:f.get("reason"),restock:f.get("restock")==="yes",date:isoDay()},"Return recorded."),"Confirm full return");
}
function profileForm(){
 const p=state.profile||{};
 openForm("Store receipt settings",optionalField("Store phone","phone",p.phone||"","tel",'maxlength="40"')+optionalField("Address","address",p.address||"","text",'maxlength="250"')+optionalField("Receipt footer","receiptFooter",p.receiptFooter||"","text",'maxlength="250"'),async f=>{const next=clone(state);next.profile=Object.fromEntries(f);await commit(next,"Receipt settings saved")});
}
async function securityPanel(){
 const [profile,sessions]=await Promise.all([api("/auth/profile"),api("/auth/sessions")]);
 infoDialog("Account & sessions",'<p class="muted">'+esc(profile.email)+'</p><div class="upgrade-summary"><strong>'+sessions.length+' active session'+(sessions.length===1?"":"s")+'</strong><p>Revoke any session you do not recognize. Sessions expire automatically.</p></div>'+sessions.map(s=>'<div class="notice-row"><div><strong>'+(s.current?"This session":"Other session")+'</strong><div class="item-sub">Expires '+esc(new Date(s.expiresAt*1000).toLocaleString("en-IN"))+'</div></div>'+(s.current?'<span class="pill ok">Current</span>':'<button type="button" class="text-button" data-action="revoke-session" data-id="'+esc(s.id)+'">Revoke</button>')+'</div>').join("")+'<button type="button" class="btn danger" data-action="logout-all">Sign out everywhere</button>');
}
async function shiftPanel(){
 const data=await api("/stores/shifts");
 infoDialog("Staff shifts",'<div class="upgrade-summary"><strong>'+(data.active?"Your shift is open":"No open shift")+'</strong><p>Record attendance without changing sales or inventory.</p></div><button type="button" class="btn primary" data-action="'+(data.active?"end-shift":"start-shift")+'">'+(data.active?"End my shift":"Start my shift")+'</button><div class="table-wrap"><table><thead><tr><th>Employee</th><th>Started</th><th>Ended</th></tr></thead><tbody>'+data.rows.map(r=>'<tr><td>'+esc(r.email)+'</td><td>'+esc(new Date(r.start*1000).toLocaleString("en-IN"))+'</td><td>'+(r.end?esc(new Date(r.end*1000).toLocaleString("en-IN")):"Open")+'</td></tr>').join("")+'</tbody></table></div>');
}
function dashboardSettings(){
 const prefs=currentPrefs();openForm("Customize dashboard",'<label class="check-row"><input type="checkbox" name="chart" '+(prefs.chart!==false?"checked":"")+'> Sales performance chart</label><label class="check-row"><input type="checkbox" name="alerts" '+(prefs.alerts!==false?"checked":"")+'> Stock alerts</label><label class="check-row"><input type="checkbox" name="recent" '+(prefs.recent!==false?"checked":"")+'> Recent sales</label>',f=>{savePrefs({...prefs,chart:f.has("chart"),alerts:f.has("alerts"),recent:f.has("recent")});render()});
}
function analyticsBlock(){
 const day=before(29),sales=state.sales.filter(s=>s.date>=day),returns=(state.returns||[]).filter(r=>r.date>=day);
 const revenue=sum(sales)-sum(returns),returnCost=returns.filter(r=>r.restock).reduce((t,r)=>t+r.items.reduce((n,i)=>n+i.cost*i.qty,0),0),netProfit=profit(sales)-sum(returns)+returnCost;
 const counts=new Map(),hours=Array(24).fill(0);
 for(const s of sales){if(s.createdAt)hours[Number(new Intl.DateTimeFormat("en-GB",{hour:"2-digit",hourCycle:"h23",timeZone:"Asia/Kolkata"}).format(new Date(s.createdAt*1000)))]++;for(const i of s.items){let a=counts.get(i.productId)||{name:i.name,qty:0,revenue:0};a.qty+=i.qty;a.revenue+=i.qty*i.price;counts.set(i.productId,a)}}
 const slow=state.products.filter(p=>p.stock>0&&!(counts.get(p.id)?.qty)).slice(0,6),best=[...counts.values()].sort((a,b)=>b.qty-a.qty).slice(0,5),peak=Math.max(...hours);
 return '<section class="card panel insight-panel"><div class="panel-head"><h2>30-day business insights</h2><span class="pill ok">Calculated from records</span></div><div class="insight-grid"><div><small>Net revenue (after returns)</small><strong>'+money(revenue)+'</strong></div><div><small>Returns recorded</small><strong>'+money(sum(returns))+'</strong></div><div><small>Gross result after returns</small><strong>'+money(netProfit)+'</strong></div><div><small>Busiest hour (IST)</small><strong>'+(peak?String(hours.indexOf(peak)).padStart(2,"0")+":00":"Not enough data")+'</strong></div></div><div class="insight-grid"><div><h3>Top sellers by units</h3>'+best.map(p=>'<div class="notice-row">'+esc(p.name)+' <strong>'+p.qty+'</strong></div>').join("")+(best.length?"":"No recent sales.")+'</div><div><h3>No recorded sales in 30 days</h3>'+slow.map(p=>'<div class="notice-row">'+esc(p.name)+' <strong>'+p.stock+' in stock</strong></div>').join("")+(slow.length?"":"No unsold stocked products.")+'</div></div><p class="muted">Net metrics recognize refunds on the return date. Top sellers use original sales quantities; peak hour uses new timestamped receipts.</p></section>';
}
function decoratePage(){
 const app=$("app"),prefs=currentPrefs();
 $("headerProfile").textContent=(currentStore?.name||"StoreFlow").split(/\s+/).map(x=>x[0]).join("").slice(0,2).toUpperCase();
 const {low,expiry}=alertsForStore();$("notificationCount").textContent=String(isManager()?low.length+expiry.length:0);$("notificationCount").hidden=!(isManager()&&(low.length+expiry.length));
 if(currentPage==="dashboard"){
   const sections=app.querySelectorAll(".panel-grid .panel");if(prefs.chart===false&&sections[0])sections[0].hidden=true;if(prefs.alerts===false&&sections[1])sections[1].hidden=true;if(prefs.recent===false)app.querySelector(".table-card").hidden=true;
   if(!state.products.length&&!prefs.onboarded&&isManager())app.querySelector(".page-head").insertAdjacentHTML("afterend",'<section class="card panel onboarding"><div><h2>Set up your store</h2><p>Start with your first product, then record your first sale.</p><div class="button-group">'+btn("Add first product","add","primary")+btn("Store settings","settings")+'</div></div><button type="button" class="text-button" data-action="dismiss-onboarding">Dismiss</button></section>');
   app.querySelector(".page-head .button-group").insertAdjacentHTML("afterbegin",btn("Customize","custom-dashboard"));
   app.insertAdjacentHTML("beforeend",analyticsBlock());
 }
 if(currentPage==="reports")app.insertAdjacentHTML("beforeend",analyticsBlock());
 if(currentPage==="inventory"&&isManager()){
   app.querySelector(".page-head .button-group").insertAdjacentHTML("beforeend",btn("Restock suggestions","restock-plan"));
   if(expiry.length)app.querySelector(".page-head").insertAdjacentHTML("afterend",'<div class="upgrade-summary">'+expiry.length+' product(s) have a nearest expiry within 30 days or already expired. <button class="text-button" data-action="notifications">Review reminders</button></div>');
 }
 if(currentPage==="settings"){
   app.querySelector(".settings-list").insertAdjacentHTML("beforeend",'<section class="card setting"><div><h3>Language</h3><p>Choose English or Hindi navigation.</p></div><select aria-label="Language" id="uiLanguage"><option value="en">English</option><option value="hi">हिन्दी</option></select></section>'+
    (isManager()?'<section class="card setting"><div><h3>Store receipt details</h3><p>Customize phone, address and receipt footer.</p></div>'+btn("Edit receipt details","receipt-settings")+'</section>':"")+
    (server?'<section class="card setting"><div><h3>Account security</h3><p>View active sessions and revoke access.</p></div>'+btn("Manage sessions","security")+'</section><section class="card setting"><div><h3>Staff shifts</h3><p>Start and end shifts; managers can view staff attendance.</p></div>'+btn("Open shifts","shifts")+'</section>':""));
   $("uiLanguage").value=uiLanguage;$("uiLanguage").onchange=e=>{uiLanguage=e.target.value;localStorage.setItem("sf-language",uiLanguage);render()};
 }
 applyLanguage();
}
async function upgradeAction(action,id){
 if(action==="notifications")notifications();
 else if(action==="custom-dashboard")dashboardSettings();
 else if(action==="dismiss-onboarding"){savePrefs({...currentPrefs(),onboarded:true});render()}
 else if(action==="receipt-settings")profileForm();
 else if(action==="return-sale")returnForm(id);
 else if(action==="security")await securityPanel();
 else if(action==="revoke-session"){await api("/auth/sessions/"+encodeURIComponent(id),{method:"DELETE"});await securityPanel();toast("Session revoked")}
 else if(action==="logout-all")confirmAction("Sign out everywhere","End all active sessions, including this one?",async()=>{await api("/auth/logout-all",{method:"POST"});sessionStorage.removeItem("storeflow-session");sessionStorage.removeItem("storeflow-store");location.reload()});
 else if(action==="shifts")await shiftPanel();
 else if(action==="start-shift"||action==="end-shift"){await api("/stores/shifts",{method:"POST",body:JSON.stringify({action:action==="start-shift"?"start":"end"})});await shiftPanel();toast("Shift updated")}
 else if(action==="search-product"||action==="reorder-product"){const p=state.products.find(p=>p.id===id);if(p){$("modal").close();filterText=p.name;location.hash="inventory";if(currentPage==="inventory")render()}}
 else if(action==="search-checkout"){$("modal").close();saleForm();if($("lines")){$("lines").querySelector("select").value=id;$("lines").dispatchEvent(new Event("input"))}}
 else if(action==="restock-plan"){const {low}=alertsForStore();infoDialog("Restock suggestions",'<p class="muted">Suggested quantities bring stock to twice the configured reorder threshold. Review demand and supplier lead time before ordering.</p>'+low.map(p=>'<div class="notice-row"><span>'+esc(p.name)+' · '+p.stock+' left</span><strong>'+Math.max(1,p.reorder*2-p.stock)+' suggested</strong></div>').join("")+(low.length?"":"No low-stock products."))}
 else return false;
 return true;
}
