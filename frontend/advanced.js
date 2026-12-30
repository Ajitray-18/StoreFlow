"use strict";
let customerQuery="",expenseQuery="",activeScanner=null;
const customerSales=id=>state.sales.filter(s=>s.customerId===id);
function customerRows(){
 const q=customerQuery.trim().toLowerCase(),rows=state.customers.filter(c=>[c.name,c.phone,c.email].some(v=>v.toLowerCase().includes(q)));
 return '<div class="table-wrap"><table><thead><tr><th>Customer</th><th>Contact</th><th>Status</th><th class="num">Sales</th><th class="num">Total spend</th><th></th></tr></thead><tbody>'+rows.map(c=>{const sales=customerSales(c.id);return '<tr><td><strong>'+esc(c.name)+'</strong></td><td>'+esc(c.phone||"—")+'<div class="item-sub">'+esc(c.email)+'</div></td><td><span class="pill '+(c.active?"ok":"out")+'">'+(c.active?"Active":"Archived")+'</span></td><td class="num">'+sales.length+'</td><td class="num">'+money(sum(sales))+'</td><td><div class="table-actions"><button class="text-button" data-action="customer-history" data-id="'+esc(c.id)+'">History</button><button class="text-button" data-action="edit-customer" data-id="'+esc(c.id)+'">Edit</button><button class="text-button" data-action="toggle-customer" data-id="'+esc(c.id)+'">'+(c.active?"Archive":"Reactivate")+'</button></div></td></tr>'}).join("")+'</tbody></table></div>'+(!rows.length?'<div class="empty">No matching customers.</div>':"");
}
function customers(){return head("Customers","Maintain customer records and view linked sales.",btn("Export CSV","export-customers")+btn("＋ Add customer","add-customer","primary"))+demoNote()+'<div class="filters"><input id="customerSearch" type="search" aria-label="Search customers" placeholder="Search name, email or phone" value="'+esc(customerQuery)+'"></div><section class="card" id="customerRows">'+customerRows()+'</section>'}
function customerForm(existing){
 const c=existing||{};
 openForm(existing?"Edit customer":"Add customer",field("Customer name","name",c.name||"","text",'maxlength="100"')+'<div class="form-grid">'+optionalField("Phone","phone",c.phone||"","tel",'maxlength="40"')+optionalField("Email","email",c.email||"","email",'maxlength="254"')+'</div>'+optionalField("Notes","notes",c.notes||"","text",'maxlength="250"'),async f=>{
  await commit(StoreFlowDomain.upsertCustomer(state,{id:existing?.id||uid(),name:f.get("name"),phone:f.get("phone"),email:f.get("email"),notes:f.get("notes"),active:existing?.active??true},existing?.id),existing?"Customer updated":"Customer added");
 });
}
function expenseRows(){
 const q=expenseQuery.trim().toLowerCase(),rows=state.expenses.filter(e=>[e.category,e.description,e.date].some(v=>v.toLowerCase().includes(q)));
 return '<div class="table-wrap"><table><thead><tr><th>Description</th><th>Category</th><th>Date</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead><tbody>'+rows.map(e=>'<tr><td><strong>'+esc(e.description)+'</strong>'+(e.voided?'<div class="item-sub">'+esc(e.voidReason)+'</div>':"")+'</td><td>'+esc(e.category)+'</td><td>'+fmtDate(e.date)+'</td><td class="num">'+money(e.amount)+'</td><td><span class="pill '+(e.voided?"out":"ok")+'">'+(e.voided?"Voided":"Recorded")+'</span></td><td>'+(e.voided?"—":'<button class="text-button" data-action="void-expense" data-id="'+esc(e.id)+'">Void</button>')+'</td></tr>').join("")+'</tbody></table></div>'+(!rows.length?'<div class="empty">No expenses recorded.</div>':"");
}
function expenses(){
 const total=StoreFlowDomain.expenseTotal(state.expenses),month=state.expenses.filter(e=>e.date>=before(29)&&e.date<=isoDay());
 return head("Expenses","Track operating expenses separately from inventory purchases.",btn("Export CSV","export-expenses")+btn("＋ Add expense","add-expense","primary"))+demoNote()+'<div class="metrics">'+metric("Total expenses",money(total),"Excludes voided records","₹")+metric("30-day expenses",money(StoreFlowDomain.expenseTotal(month)),"Last 30 days","₹")+metric("Recorded expenses",state.expenses.filter(e=>!e.voided).length,"Active records","▤")+metric("Voided records",state.expenses.filter(e=>e.voided).length,"Retained for history","!")+'</div><div class="filters"><input id="expenseSearch" type="search" aria-label="Search expenses" placeholder="Search category, description or date" value="'+esc(expenseQuery)+'"></div><section id="expenseRows" class="card">'+expenseRows()+'</section>'
}
function expenseForm(){openForm("Record expense",field("Description","description","","text",'maxlength="180"')+field("Category","category","","text",'maxlength="80"')+'<div class="form-grid">'+field("Date","date",isoDay(),"date",'max="'+isoDay()+'"')+field("Amount (₹)","amount","","number",'min="0.01" max="10000000000" step="0.01"')+'</div>',async f=>{await commit(StoreFlowDomain.recordExpense(state,{id:uid(),description:f.get("description"),category:f.get("category"),date:f.get("date"),amount:Math.round(Number(f.get("amount"))*100)}),"Expense recorded")})}
function businessReports(){
 const week=getSales(),month=getSales(30),expenses=state.expenses.filter(e=>e.date>=before(29)&&e.date<=isoDay()),gross=profit(month),ex=StoreFlowDomain.expenseTotal(expenses),spend=sum(state.purchases.filter(p=>p.date>=before(29)&&p.date<=isoDay())),average=Math.round(sum(week)/7);
 return head("Reports","Revenue, gross profit, operating expenses and inventory value.",btn("Export report CSV","export-report"))+demoNote()+'<div class="metrics">'+metric("30-day revenue",money(sum(month)),"Recorded sales · before returns","₹","green")+metric("Gross profit",money(gross),"Before returns · revenue less captured item costs","₹")+metric("Operating expenses",money(ex),"Last 30 days","₹","amber")+metric("Operating result",money(gross-ex),"Before returns, taxes and other adjustments","₹")+'</div><div class="metrics">'+metric("Stock at cost",money(state.products.reduce((n,p)=>n+p.stock*p.cost,0)),"Current inventory","▤")+metric("Purchase spend",money(spend),"Last 30 days; not deducted twice","₹")+metric("7-day daily average",money(average),"Historical daily sales","₹")+metric("7-day baseline",money(average*7),"Simple projection, not a guarantee","₹")+'</div><div class="panel-grid"><section class="card panel"><div class="panel-head"><div><h2>Daily revenue</h2><p>Last 7 days</p></div></div>'+salesChart()+'</section><section class="card panel"><div class="panel-head"><h2>Top products · 30 days</h2></div>'+topProducts(month)+'</section></div>';
}
function updateStoreSelector(){
 if(!server||!currentStore)return;
 $("storeLabel").textContent=currentStore.name;$("storeRole").textContent=currentStore.role==="OWNER"?"Store owner":currentStore.role==="MANAGER"?"Manager":"Cashier";
 $("storeSelect").hidden=false;$("storeSelect").innerHTML=storesList.map(s=>'<option value="'+esc(s.id)+'" '+(s.id===currentStore.id?"selected":"")+'>'+esc(s.name)+' · '+esc(s.role.toLowerCase())+'</option>').join("");
 document.querySelectorAll("[data-page]").forEach(a=>{const restricted=currentStore.role==="CASHIER"&&!["sales","settings"].includes(a.dataset.page);a.hidden=restricted;a.style.display=restricted?"none":""});
}
function teamSettings(){
 if(!server||!currentStore)return "";
 const owner=currentStore.role==="OWNER", manager=currentStore.role!=="CASHIER";
 return '<section class="card setting"><div><h3>Store workspace</h3><p>'+esc(currentStore.name)+' · '+esc(currentStore.role.toLowerCase())+'</p></div><div class="button-group">'+btn("Create store","create-store")+(owner?btn("Rename store","rename-store")+btn("Manage team","manage-team"):"")+(manager?btn("Activity log","audit"):"")+'</div></section>';
}
async function showTeam(){
 const members=await api("/stores/members");
 openForm("Store employees",'<p class="sales-note">Employees must register and verify their own account first. Managers can manage inventory and records; cashiers can record sales and see only their own receipts.</p>'+field("Employee account email","email","","email",'maxlength="254"')+'<div class="field"><label for="memberRole">Role</label><select id="memberRole" name="role"><option value="CASHIER">Cashier</option><option value="MANAGER">Manager</option></select></div><div class="table-wrap"><table><thead><tr><th>Email</th><th>Role</th><th></th></tr></thead><tbody>'+members.map(m=>'<tr><td>'+esc(m.email)+'</td><td>'+esc(m.role)+'</td><td><button type="button" class="text-button" data-action="remove-member" data-id="'+esc(m.id)+'">Remove</button></td></tr>').join("")+'</tbody></table></div>',async f=>{await api("/stores/members",{method:"POST",body:JSON.stringify({email:f.get("email"),role:f.get("role")})});toast("Employee access updated.");},"Save employee access")
}
async function showAudit(){
 const rows=await api("/stores/audit");
 openForm("Activity log",'<div class="table-wrap"><table><thead><tr><th>Activity</th><th>Account</th><th>Date</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.action)+'</td><td>'+esc(r.actor)+'</td><td>'+esc(new Date(r.time*1000).toLocaleString("en-IN"))+'</td></tr>').join("")+'</tbody></table></div>'+(!rows.length?'<div class="empty">No activity yet.</div>':""),()=>{});
 $("modalSubmit").hidden=true;$("cancelModal").textContent="Close";
}
function showRestore(){
 openForm("Restore backup",'<p class="sales-note">Import is permitted only into an empty server store. Choose a backup from the same application. Do not upload demo data or unrelated files.</p><div class="field"><label for="backupFile">Backup JSON file</label><input id="backupFile" type="file" accept=".json,application/json" required></div>',async()=>{
 const file=$("backupFile").files[0];if(!file||file.size>2000000)throw Error("Choose a JSON backup under 2 MB.");
 let uploaded;try{uploaded=JSON.parse(await file.text())}catch{throw Error("Invalid JSON file.")}
 if(!server)throw Error("Restore is available in an empty server store.");
 const result=await api("/workspace/restore",{method:"POST",body:JSON.stringify({revision,state:uploaded})});applyWorkspace(result);render();toast("Backup restored");
 },"Restore backup");
}
async function advancedAction(action,id){
 if(action==="add-customer")customerForm();
 else if(action==="edit-customer"){const c=state.customers.find(x=>x.id===id);if(c)customerForm(c);}
 else if(action==="toggle-customer"){const c=state.customers.find(x=>x.id===id);if(c)confirmAction(c.active?"Archive customer":"Reactivate customer",c.active?"Archive "+c.name+"? Historical sales remain.":"Reactivate "+c.name+"?",()=>commit(StoreFlowDomain.upsertCustomer(state,{...c,active:!c.active},id),"Customer status updated"))}
 else if(action==="customer-history"){const c=state.customers.find(x=>x.id===id);if(c){openForm("Customer sales · "+c.name,salesTable(customerSales(id)),()=>{});$("modalSubmit").hidden=true;$("cancelModal").textContent="Close"}}
 else if(action==="add-expense")expenseForm();
 else if(action==="void-expense"){openForm("Void expense",'<p class="sales-note">The original expense remains in history but is excluded from operating expense totals.</p>'+field("Reason","reason","","text",'maxlength="160"'),f=>commit(StoreFlowDomain.voidExpense(state,id,f.get("reason")),"Expense voided"),"Void expense")}
 else if(action==="export-customers")download("storeflow-customers.csv",csv([["Customer","Phone","Email","Status","Sales","Spend INR"],...state.customers.map(c=>[c.name,c.phone,c.email,c.active?"Active":"Archived",customerSales(c.id).length,sum(customerSales(c.id))/100])]),"text/csv;charset=utf-8");
 else if(action==="export-expenses")download("storeflow-expenses.csv",csv([["Date","Category","Description","Amount INR","Status","Reason"],...state.expenses.map(e=>[e.date,e.category,e.description,e.amount/100,e.voided?"Voided":"Recorded",e.voidReason])]),"text/csv;charset=utf-8");
 else if(action==="export-report"){const month=getSales(30),ex=StoreFlowDomain.expenseTotal(state.expenses.filter(e=>e.date>=before(29)&&e.date<=isoDay()));download("storeflow-report.csv",csv([["Period","Revenue before returns INR","Gross profit before returns INR","Operating expenses INR","Operating result before returns INR"],["Last 30 days",sum(month)/100,profit(month)/100,ex/100,(profit(month)-ex)/100]]),"text/csv;charset=utf-8")}
 else if(action==="create-store")openForm("Create store",field("Store name","name","","text",'maxlength="100"'),async f=>{const s=await api("/stores",{method:"POST",body:JSON.stringify({name:f.get("name")})});storeId=s.id;await loadAccount();route();toast("Store created")});
 else if(action==="rename-store")openForm("Rename store",field("Store name","name",currentStore.name,"text",'maxlength="100"'),async f=>{await api("/stores/name",{method:"PUT",body:JSON.stringify({name:f.get("name")})});await loadAccount();render();toast("Store renamed")});
 else if(action==="manage-team")await showTeam();
 else if(action==="remove-member")confirmAction("Remove employee access","Remove this employee from the current store? Existing transaction records remain.",async()=>{await api("/stores/members/"+encodeURIComponent(id),{method:"DELETE"});toast("Employee removed.");});
 else if(action==="audit")await showAudit();
 else if(action==="restore")showRestore();
 else if(action==="import-products")openForm("Import products from CSV",'<p class="sales-note">Add up to 500 new products in one import. Existing SKUs or barcodes are rejected; nothing is saved if any row is invalid.</p><button type="button" class="text-button" data-action="csv-template">Download CSV template</button><div class="field"><label for="productsCsv">Product CSV file</label><input type="file" id="productsCsv" accept=".csv,text/csv" required></div>',async()=>{const file=$("productsCsv").files[0];if(!file||file.size>1000000)throw Error("Choose a CSV under 1 MB.");const next=StoreFlowDomain.importProducts(state,await file.text(),uid,isoDay());await commit(next,"Products imported.");},"Import products");
 else if(action==="csv-template")download("storeflow-product-template.csv",csv([["Name","SKU","Barcode","Category","Price INR","Cost INR","Stock","Reorder"],["Example Notebook","EXAMPLE-001","","Stationery",100,60,10,3]]),"text/csv;charset=utf-8");
}
function scanSupport(){
 return '<div class="scan-tools"><input id="scanCode" type="text" placeholder="Scan or type SKU / barcode" aria-label="SKU or barcode" autocomplete="off"><button type="button" class="btn secondary" id="scanAdd">Add code</button><button type="button" class="btn secondary" id="scanCamera">Camera</button></div><div id="scanPreview" hidden><video id="scanVideo" playsinline muted></video><button type="button" id="stopScan" class="text-button">Stop camera</button></div>';
}
function stopScanner(){if(activeScanner){const old=activeScanner;activeScanner=null;try{old.controls?.stop()}catch{}old.stream.getTracks().forEach(t=>t.stop());}if($("scanPreview"))$("scanPreview").hidden=true;}
function bindScanner(add){
 const input=$("scanCode");if(!input)return;
 const submit=()=>{const p=StoreFlowDomain.findProduct(state,input.value);if(!p){toast("No product matches that SKU or barcode.");return}if(p.stock<1){toast("Product is out of stock.");return}add(p);input.value="";input.focus()};
 $("scanAdd").onclick=submit;input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();submit()}});
 $("stopScan").onclick=stopScanner;
 $("scanCamera").onclick=async()=>{
  if(!navigator.mediaDevices?.getUserMedia||(!("BarcodeDetector" in window)&&!window.ZXingBrowser?.BrowserMultiFormatReader)){toast("Camera decoding is unavailable. Use a keyboard scanner or type the code.");return}
  try{
   stopScanner();const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
   if(!$("modal").open){stream.getTracks().forEach(t=>t.stop());return}
   const video=$("scanVideo");$("scanPreview").hidden=false;activeScanner={stream};
   const found=value=>{if(activeScanner?.stream!==stream)return;input.value=value;stopScanner();submit()};
   if(window.ZXingBrowser?.BrowserMultiFormatReader){
     const reader=new ZXingBrowser.BrowserMultiFormatReader();
     const controls=await reader.decodeFromStream(stream,video,result=>{if(result)found(result.getText())});
     if(activeScanner?.stream===stream)activeScanner.controls=controls;else controls.stop();
   }else{
     const detector=new BarcodeDetector();video.srcObject=stream;await video.play();
     const loop=async()=>{if(activeScanner?.stream!==stream)return;try{const results=await detector.detect(video);if(results.length){found(results[0].rawValue);return}}catch{}if(activeScanner?.stream===stream)setTimeout(loop,250)};loop();
   }
  }catch{stopScanner();toast("Camera access failed. Use a keyboard scanner or type the code.")}

 };
}
