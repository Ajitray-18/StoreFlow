"use strict";
/* Supplier, purchasing and stock ledger UI. The main app supplies the shared
   rendering and persistence helpers when these functions are called. */
let ledgerQuery="",ledgerType="all",supplierQuery="",purchaseQuery="";
function optionalField(label,name,value="",type="text",attrs=""){
  return '<div class="field"><label for="f-'+name+'">'+label+'</label><input id="f-'+name+'" name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></div>';
}
function supplierRows(){
  const q=supplierQuery.trim().toLowerCase();
  const rows=state.suppliers.filter(s=>!q||[s.name,s.contact,s.email,s.phone].some(v=>v.toLowerCase().includes(q)));
  return '<div class="table-wrap"><table><thead><tr><th>Supplier</th><th>Contact</th><th>Account status</th><th class="num">Actions</th></tr></thead><tbody>'+rows.map(s=>'<tr><td><strong>'+esc(s.name)+'</strong><div class="item-sub">'+esc(s.address||"—")+'</div></td><td>'+esc(s.contact||"—")+'<div class="item-sub">'+esc([s.email,s.phone].filter(Boolean).join(" · "))+'</div></td><td><span class="pill '+(s.active?"ok":"out")+'">'+(s.active?"Active":"Archived")+'</span></td><td><div class="table-actions"><button class="text-button" data-action="edit-supplier" data-id="'+esc(s.id)+'">Edit</button><button class="text-button" data-action="toggle-supplier" data-id="'+esc(s.id)+'">'+(s.active?"Archive":"Reactivate")+'</button></div></td></tr>').join("")+'</tbody></table></div>'+(!rows.length?'<div class="empty">No matching suppliers. Add a supplier to start recording purchases.</div>':"");
}
function suppliers(){
  return head("Suppliers","Manage supplier details and archive inactive suppliers.",btn("Export CSV","export-suppliers")+btn("＋ Add supplier","add-supplier","primary"))+demoNote()+'<div class="metrics">'+metric("Active suppliers",state.suppliers.filter(s=>s.active).length,"Available for purchases","▤","green")+metric("Archived suppliers",state.suppliers.filter(s=>!s.active).length,"Historical purchases retained","▤")+metric("Purchase orders",state.purchases.length,"All recorded purchases","▧")+metric("Purchase spend",money(sum(state.purchases)),"All recorded purchases","₹")+'</div><div class="filters"><input id="supplierSearch" type="search" aria-label="Search suppliers" placeholder="Search suppliers" value="'+esc(supplierQuery)+'"></div><section class="card" id="supplierRows">'+supplierRows()+'</section>';
}
function supplierForm(existing){
  const s=existing||{};
  openForm(existing?"Edit supplier":"Add supplier",field("Supplier name","name",s.name||"","text",'maxlength="100"')+'<div class="form-grid">'+optionalField("Contact person","contact",s.contact||"","text",'maxlength="100"')+optionalField("Phone","phone",s.phone||"","tel",'maxlength="40"')+optionalField("Email","email",s.email||"","email",'maxlength="254"')+optionalField("Address","address",s.address||"","text",'maxlength="250"')+'</div>',async f=>{
    const row={id:existing?.id||uid(),name:f.get("name"),contact:f.get("contact"),phone:f.get("phone"),email:f.get("email"),address:f.get("address"),active:existing?.active??true};
    await commit(StoreFlowDomain.upsertSupplier(state,row,existing?.id),existing?"Supplier updated":"Supplier added");
  });
}
function purchaseRows(){
  const q=purchaseQuery.trim().toLowerCase();
  const rows=state.purchases.filter(s=>!q||[s.id,s.supplierName,s.reference].some(x=>x.toLowerCase().includes(q)));
  return '<div class="table-wrap"><table><thead><tr><th>Purchase</th><th>Supplier</th><th>Date</th><th class="num">Units</th><th class="num">Cost</th><th></th></tr></thead><tbody>'+rows.slice(0,100).map(p=>'<tr><td><strong>#'+esc(p.id.slice(-8).toUpperCase())+'</strong><div class="item-sub">'+esc(p.reference||"No supplier reference")+'</div></td><td>'+esc(p.supplierName)+'</td><td>'+fmtDate(p.date)+'</td><td class="num">'+p.items.reduce((n,x)=>n+x.qty,0)+'</td><td class="num"><strong>'+money(p.total)+'</strong></td><td class="num"><button class="text-button" data-action="purchase-detail" data-id="'+esc(p.id)+'">Details</button></td></tr>').join("")+'</tbody></table></div>'+(!rows.length?'<div class="empty">No purchase records yet. Record a purchase to replenish inventory.</div>':rows.length>100?'<p class="empty">Showing the latest 100 matches. Search or export CSV for other records.</p>':"");
}
function purchases(){
  const month=state.purchases.filter(p=>p.date>=before(29)&&p.date<=isoDay());
  return head("Purchases","Receive stock, track supplier invoices and update product costs.",btn("Export CSV","export-purchases")+btn("＋ Record purchase","new-purchase","primary"))+demoNote()+'<div class="metrics">'+metric("Purchase spend",money(sum(month)),"Last 30 days","₹")+metric("Purchases",state.purchases.length,"All recorded purchases","▧")+metric("Units received",month.reduce((n,p)=>n+p.items.reduce((a,x)=>a+x.qty,0),0),"Last 30 days","▤","green")+metric("Active suppliers",state.suppliers.filter(s=>s.active).length,"Available to purchase from","▤")+'</div><div class="filters"><input id="purchaseSearch" type="search" aria-label="Search purchases" placeholder="Search supplier, invoice or purchase ID" value="'+esc(purchaseQuery)+'"></div><section class="card" id="purchaseRows">'+purchaseRows()+'</section>';
}
function purchaseForm(){
  const active=state.suppliers.filter(s=>s.active);
  if(!active.length){toast("Add an active supplier before recording a purchase.");location.hash="suppliers";return}
  if(!state.products.length){toast("Add a product before recording a purchase.");location.hash="inventory";return}
  const purchaseId=uid();
  const options=state.products.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' · '+esc(p.sku)+'</option>').join("");
  const line=()=>'<div class="purchase-line line-item"><div class="field"><label>Product</label><select name="product" aria-label="Purchase product" required>'+options+'</select></div><div class="field"><label>Quantity</label><input name="qty" aria-label="Purchase quantity" type="number" min="1" max="1000000" value="1" required></div><div class="field"><label>Unit cost (₹)</label><input name="cost" aria-label="Purchase unit cost" type="number" min="0" max="10000000" step="0.01" value="'+state.products[0].cost/100+'" required></div><button type="button" class="icon-button remove-line" aria-label="Remove purchase item">×</button></div>';
  openForm("Record purchase",'<p class="sales-note">Receive stock now. Existing unit costs are updated using weighted-average costing.</p><div class="field"><label for="purchaseSupplier">Supplier</label><select id="purchaseSupplier" name="supplier" required>'+active.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join("")+'</select></div>'+optionalField("Supplier invoice reference","reference","","text",'maxlength="100"')+'<div id="purchaseLines">'+line()+'</div><button class="text-button" type="button" id="addPurchaseLine">＋ Add another item</button><div class="total-box"><span>Total cost</span><span id="purchaseTotal">—</span></div>',async f=>{
    const products=f.getAll("product"),quantities=f.getAll("qty"),costs=f.getAll("cost");
    const payload={id:purchaseId,date:isoDay(),supplierId:f.get("supplier"),reference:f.get("reference"),items:products.map((productId,i)=>({productId,qty:quantities[i],cost:Math.round(Number(costs[i])*100)}))};
    await transaction("purchase",payload,"Purchase recorded and stock updated.");
  },"Save purchase");
  const rows=$("purchaseLines");
  const recalc=()=>{$("purchaseTotal").textContent=money([...rows.querySelectorAll(".purchase-line")].reduce((n,row)=>n+(Number(row.querySelector('[name="qty"]').value)||0)*Math.round((Number(row.querySelector('[name="cost"]').value)||0)*100),0))};
  rows.addEventListener("input",recalc);
  rows.addEventListener("change",e=>{if(e.target.name==="product"){const p=state.products.find(x=>x.id===e.target.value);if(p)e.target.closest(".purchase-line").querySelector('[name="cost"]').value=p.cost/100}recalc()});
  rows.addEventListener("click",e=>{if(e.target.closest(".remove-line")&&rows.children.length>1){e.target.closest(".purchase-line").remove();recalc()}});
  $("addPurchaseLine").onclick=()=>{if(rows.children.length<50)rows.insertAdjacentHTML("beforeend",line());recalc()};recalc();
}
function purchaseDetail(id){
  const p=state.purchases.find(x=>x.id===id);if(!p)return;
  openForm("Purchase details",'<article class="receipt"><h2>StoreFlow · Purchase record</h2><p>'+esc(p.supplierName)+' · '+fmtDate(p.date)+'</p><p>Supplier reference: '+esc(p.reference||"—")+'</p><table><thead><tr><th>Product</th><th>Qty</th><th class="num">Amount</th></tr></thead><tbody>'+p.items.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+x.qty+'</td><td class="num">'+money(x.cost*x.qty)+'</td></tr>').join("")+'</tbody></table><div class="total-box"><span>Total cost</span><span>'+money(p.total)+'</span></div></article>',()=>{});
  $("modalSubmit").textContent="Print / Save PDF";$("cancelModal").textContent="Close";$("modalForm").onsubmit=e=>{e.preventDefault();window.print()};
}
const moveLabels={opening:"Opening balance",purchase:"Purchase received",sale:"Sale",adjustment:"Manual adjustment",return:"Sales return"};
function ledgerRows(){
  const q=ledgerQuery.trim().toLowerCase();
  const rows=state.movements.filter(m=>(ledgerType==="all"||m.type===ledgerType)&&(!q||[m.name,m.sku,m.reference,m.reason].some(x=>x.toLowerCase().includes(q))));
  return '<div class="table-wrap"><table><thead><tr><th>Product</th><th>Date</th><th>Movement</th><th class="num">Change</th><th class="num">Balance</th><th>Reference / reason</th></tr></thead><tbody>'+rows.slice(0,200).map(m=>'<tr><td><strong>'+esc(m.name)+'</strong><div class="item-sub">'+esc(m.sku)+'</div></td><td>'+fmtDate(m.date)+'</td><td>'+esc(moveLabels[m.type]||m.type)+'</td><td class="num"><span class="pill '+(m.delta<0?"out":m.delta>0?"ok":"low")+'">'+(m.delta>0?"+":"")+m.delta+'</span></td><td class="num">'+m.balance+'</td><td>'+esc(m.reason||(m.reference?"#"+m.reference.slice(-8).toUpperCase():"—"))+'</td></tr>').join("")+'</tbody></table></div>'+(!rows.length?'<div class="empty">No matching stock movements.</div>':rows.length>200?'<p class="empty">Showing the latest 200 matches. Export all movements using CSV.</p>':"");
}
function ledger(){
  return head("Stock movement history","Review opening balances, sales, incoming stock and manual adjustments.",btn("Export CSV","export-ledger"))+demoNote()+'<div class="filters"><input id="ledgerSearch" type="search" aria-label="Search stock movements" placeholder="Search name, SKU or reference" value="'+esc(ledgerQuery)+'"><select id="ledgerFilter" aria-label="Filter movement type"><option value="all">All movements</option>'+Object.entries(moveLabels).map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join("")+'</select></div><section class="card" id="ledgerRows">'+ledgerRows()+'</section><p class="muted ledger-note">For upgraded workspaces, opening balances reflect stock at the upgrade. Older sale receipts remain available.</p>';
}
async function operationsAction(action,id){
  if(action==="add-supplier")supplierForm();
  else if(action==="edit-supplier"){const s=state.suppliers.find(x=>x.id===id);if(s)supplierForm(s)}
  else if(action==="toggle-supplier"){const s=state.suppliers.find(x=>x.id===id);if(s)confirmAction(s.active?"Archive supplier":"Reactivate supplier",s.active?"Archive "+s.name+"? Historical purchase records will remain.":"Reactivate "+s.name+"?",()=>commit(StoreFlowDomain.upsertSupplier(state,{...s,active:!s.active},s.id),s.active?"Supplier archived":"Supplier reactivated"))}
  else if(action==="new-purchase")purchaseForm();
  else if(action==="purchase-detail")purchaseDetail(id);
  else if(action==="export-suppliers")download("storeflow-suppliers.csv",csv([["Supplier","Contact","Email","Phone","Address","Status"],...state.suppliers.map(s=>[s.name,s.contact,s.email,s.phone,s.address,s.active?"Active":"Archived"])]),"text/csv;charset=utf-8");
  else if(action==="export-purchases")download("storeflow-purchases.csv",csv([["Purchase ID","Date","Supplier","Reference","SKU","Product","Quantity","Unit cost INR","Line total INR"],...state.purchases.flatMap(p=>p.items.map(x=>[p.id,p.date,p.supplierName,p.reference,x.sku,x.name,x.qty,x.cost/100,x.qty*x.cost/100]))]),"text/csv;charset=utf-8");
  else if(action==="export-ledger")download("storeflow-stock-movements.csv",csv([["Movement ID","Date","SKU","Product","Type","Change","Balance","Reference","Reason"],...state.movements.map(m=>[m.id,m.date,m.sku,m.name,moveLabels[m.type],m.delta,m.balance,m.reference,m.reason])]),"text/csv;charset=utf-8");
}
