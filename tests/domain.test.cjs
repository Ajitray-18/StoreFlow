const {test}=require("node:test");
const assert=require("node:assert/strict");
const d=require("../frontend/domain.js");
const base=()=>({demo:false,products:[],sales:[]});
const product={id:"p1",name:"Notebook",sku:"NB-01",category:"Stationery",price:10000,cost:6000,stock:12,reorder:5};
const withProduct=()=>d.upsertProduct(base(),product);
const sale=(items)=>({id:"sale1",customer:"Walk-in",date:"2026-12-30",items});
test("add and edit without mutating source",()=>{let original=base();let next=d.upsertProduct(original,product);assert.equal(original.products.length,0);assert.equal(next.products[0].stock,12);assert.equal(d.upsertProduct(next,{...product,name:"Notebook Pro"},"p1").products[0].name,"Notebook Pro")});
test("duplicate SKU, invalid and negative quantities rejected",()=>{assert.throws(()=>d.upsertProduct(withProduct(),{...product,id:"p2",sku:"nb-01"}),/SKU/);assert.throws(()=>d.upsertProduct(base(),{...product,stock:-1}),/stock/);assert.throws(()=>d.upsertProduct(base(),{...product,price:1.5}),/price/)});
test("sale deducts inventory and captures price and cost",()=>{let original=withProduct();let next=d.recordSale(original,sale([{productId:"p1",qty:8}]));assert.equal(original.products[0].stock,12);assert.equal(next.products[0].stock,4);assert.equal(next.sales[0].total,80000);assert.equal(d.profit(next.sales),32000);assert.equal(d.sum(next.sales),80000);assert.equal(d.stockState(next.products[0]),"low");assert.equal(next.sales[0].items[0].name,"Notebook")});
test("duplicate cart rows aggregate before stock validation",()=>{let original=withProduct();assert.throws(()=>d.recordSale(original,sale([{productId:"p1",qty:8},{productId:"p1",qty:5}])),/Not enough stock/);assert.equal(original.products[0].stock,12);assert.equal(original.sales.length,0);let result=d.recordSale(original,sale([{productId:"p1",qty:5},{productId:"p1",qty:7}]));assert.equal(result.sales[0].items.length,1);assert.equal(result.products[0].stock,0);assert.equal(d.stockState(result.products[0]),"out")});
test("invalid sale quantities rejected",()=>{for(const q of [0,-1,1.5,"abc"])assert.throws(()=>d.recordSale(withProduct(),sale([{productId:"p1",qty:q}])),/quantity/);assert.throws(()=>d.recordSale(withProduct(),sale([])),/1–50/)});
test("receipt price remains unchanged after product edit",()=>{const sold=d.recordSale(withProduct(),sale([{productId:"p1",qty:1}]));const edited=d.upsertProduct(sold,{...sold.products[0],price:15000},"p1");assert.equal(edited.sales[0].total,10000)});
test("CSV handles quotes and neutralizes formula injection",()=>{assert.equal(d.csv([["a,b",'x"y',"=1+1",42]]),'"a,b","x""y","\'=1+1","42"')});

const supplier={id:"s1",name:"Notebook Supply",email:"sales@example.invalid",contact:"Sales desk",phone:"",address:"",active:true};
const supplyState=()=>d.upsertSupplier(withProduct(),supplier);
const purchase=(items,reference="REF-001")=>({id:"purchase1",supplierId:"s1",reference,date:"2026-12-30",items});
test("legacy upgrade preserves sales and establishes opening balances",()=>{
  const legacy={demo:false,products:[product],sales:[{id:"old",date:"2026-12-01",total:10000,customer:"Walk-in",items:[]}]};
  const next=d.upgrade(legacy,"2026-12-30");
  assert.equal(next.schemaVersion,3);assert.equal(next.movements.length,1);
  assert.equal(next.movements[0].delta,12);assert.equal(next.movements[0].type,"opening");
  assert.deepEqual(next.sales,legacy.sales);assert.equal(legacy.schemaVersion,undefined);
  assert.deepEqual(d.upgrade(next),next);
});
test("purchase updates stock weighted cost and ledger atomically",()=>{
  const original=supplyState();
  const next=d.recordPurchase(original,purchase([{productId:"p1",qty:8,cost:8000}]));
  assert.equal(original.products[0].stock,12);assert.equal(original.products[0].cost,6000);
  assert.equal(next.products[0].stock,20);assert.equal(next.products[0].cost,6800);
  assert.equal(next.purchases[0].total,64000);assert.equal(next.movements[0].delta,8);
  assert.equal(next.movements[0].balance,20);assert.equal(next.movements[0].reference,"purchase1");
});
test("purchase rejects duplicate invoices, archived suppliers, and repeated products",()=>{
  const original=supplyState(), rows=[{productId:"p1",qty:2,cost:6000}];
  const next=d.recordPurchase(original,purchase(rows));
  assert.throws(()=>d.recordPurchase(next,{...purchase(rows,"ref-001"),id:"purchase2"}),/already been recorded/);
  const archived=d.upsertSupplier(original,{...supplier,active:false},"s1");
  assert.throws(()=>d.recordPurchase(archived,purchase(rows)),/active supplier/);
  assert.throws(()=>d.recordPurchase(original,purchase([...rows,...rows])),/repeated products/);
});
test("supplier duplicates rejected; purchase keeps historical supplier name",()=>{
  const original=supplyState();
  assert.throws(()=>d.upsertSupplier(original,{...supplier,id:"s2",name:"notebook supply"}),/already exists/);
  const purchased=d.recordPurchase(original,purchase([{productId:"p1",qty:1,cost:5000}]));
  const changed=d.upsertSupplier(purchased,{...supplier,name:"New Supplier Name"},"s1");
  assert.equal(changed.purchases[0].supplierName,"Notebook Supply");
});
test("purchase rejects stock overflow and invalid unit cost",()=>{
  const state=supplyState();
  assert.throws(()=>d.recordPurchase(state,purchase([{productId:"p1",qty:1000000,cost:1}])),/stock quantity/);
  assert.throws(()=>d.recordPurchase(state,purchase([{productId:"p1",qty:1,cost:-1}])),/unit cost/);
  assert.throws(()=>d.recordPurchase(state,purchase([{productId:"missing",qty:1,cost:1}])),/no longer exists/);
  assert.equal(state.purchases.length,0);assert.equal(state.products[0].stock,12);
});
test("new sales use updated purchase cost but old sales preserve captured cost",()=>{
  const sold=d.recordSale(supplyState(),sale([{productId:"p1",qty:2}]));
  const restocked=d.recordPurchase(sold,purchase([{productId:"p1",qty:10,cost:8000}]));
  const next=d.recordSale(restocked,{...sale([{productId:"p1",qty:1}]),id:"sale2"});
  assert.equal(next.sales[0].items[0].cost,7000);assert.equal(next.sales[1].items[0].cost,6000);
  assert.equal(next.products[0].stock,19);assert.equal(next.movements[0].balance,19);
});
test("stock adjustments require reasons and preserve chronology; deletion requires zero stock",()=>{
  const original=withProduct();
  assert.throws(()=>d.upsertProduct(original,{...product,stock:4},"p1"),/reason for the stock adjustment/);
  assert.throws(()=>d.deleteProduct(original,"p1"),/zero/);
  const adjusted=d.upsertProduct(original,{...product,stock:0},"p1",{date:"2026-12-30",reason:"Physical stock correction"});
  assert.equal(adjusted.movements[0].delta,-12);assert.equal(adjusted.movements[0].balance,0);
  assert.equal(adjusted.movements[0].reason,"Physical stock correction");
  assert.equal(d.deleteProduct(adjusted,"p1").products.length,0);
  assert.equal(d.deleteProduct(adjusted,"p1").movements.length,2);
});
test("invalid calendar dates do not create transaction records",()=>{
  assert.throws(()=>d.recordPurchase(supplyState(),{...purchase([{productId:"p1",qty:1,cost:1}]),date:"2026-02-30"}),/Invalid date/);
});

test("barcode matches SKU or barcode; duplicates across codes rejected",()=>{
 const state=d.upsertProduct(base(),{...product,barcode:"8901234567890"});
 assert.equal(d.findProduct(state,"8901234567890").id,"p1");assert.equal(d.findProduct(state,"nb-01").id,"p1");
 assert.throws(()=>d.upsertProduct(state,{...product,id:"p2",sku:"8901234567890",barcode:"other"}),/SKU or barcode/);
});
test("saved customer linked to sale; historical name preserved",()=>{
 const customer={id:"c1",name:"Customer A",email:"a@example.invalid",phone:"",notes:"",active:true};
 const state=d.upsertCustomer(withProduct(),customer);
 const sold=d.recordSale(state,{...sale([{productId:"p1",qty:1}]),customerId:"c1"});
 assert.equal(sold.sales[0].customer,"Customer A");assert.equal(sold.sales[0].customerId,"c1");
 const renamed=d.upsertCustomer(sold,{...customer,name:"New Name",active:false},"c1");
 assert.equal(renamed.sales[0].customer,"Customer A");
 assert.throws(()=>d.recordSale(renamed,{...sale([{productId:"p1",qty:1}]),id:"sale2",customerId:"c1"}),/active customer/);
});
test("expense amount and void history are correct",()=>{
 const state=d.recordExpense(withProduct(),{id:"e1",date:"2026-12-30",category:"Utilities",description:"Electricity",amount:120000});
 assert.equal(d.expenseTotal(state.expenses),120000);
 const next=d.voidExpense(state,"e1","Duplicate entry");
 assert.equal(d.expenseTotal(next.expenses),0);assert.equal(next.expenses[0].amount,120000);assert.equal(next.expenses[0].voidReason,"Duplicate entry");
 assert.throws(()=>d.voidExpense(next,"e1","Another reason"),/already voided/);
 assert.throws(()=>d.recordExpense(state,{id:"e2",date:"2026-12-30",category:"Utilities",description:"Invalid",amount:-1}),/amount/);
});
test("CSV import supports quoted values, is atomic, and rejects duplicate SKU",()=>{
 let i=0;const make=()=> "csv-"+(++i);
 const text='Name,SKU,Barcode,Category,Price INR,Cost INR,Stock,Reorder\r\n"Notebook, Large",N-2,890123,Stationery,99.50,50,12,5\r\n';
 const original=base(),next=d.importProducts(original,text,make,"2026-12-30");
 assert.equal(next.products[0].price,9950);assert.equal(next.products[0].name,"Notebook, Large");assert.equal(original.products.length,0);
 assert.throws(()=>d.importProducts(next,text,make),/already exists/);
 assert.throws(()=>d.importProducts(original,text+'Invalid,N-3,,Stationery,4.005,2,1,1',make),/CSV row/);
 assert.equal(original.products.length,0);
});

test("discount and payment are validated and preserve subtotal",()=>{
 const d=require("../frontend/domain.js");const stock=d.upsertProduct(d.fresh(),{id:"discount-p",name:"Pen",sku:"DIS-1",category:"Stationery",price:1000,cost:400,stock:4,reorder:1,batch:"B-1",expiry:"2027-01-01"},null);
 const args={id:"disc",customer:"Walk-in",date:"2026-12-30",items:[{productId:"discount-p",qty:2}],discount:500,payment:"UPI"};
 const next=d.recordSale(stock,args);
 assert.equal(next.sales[0].total,1500);assert.equal(next.sales[0].subtotal,2000);assert.equal(next.sales[0].payment,"UPI");assert.equal(d.profit(next.sales),700);
 assert.throws(()=>d.recordSale(stock,{...args,discount:2001}));assert.throws(()=>d.recordSale(stock,{...args,payment:"invalid"}));
 const returned=d.refundSale(next,{id:"r1",saleId:"disc",date:"2026-12-30",reason:"Customer return",restock:true});
 assert.equal(returned.products[0].stock,4);assert.equal(returned.returns[0].total,1500);assert.equal(returned.movements[0].type,"return");assert.deepEqual(returned.sales,next.sales);
 assert.throws(()=>d.refundSale(returned,{id:"r2",saleId:"disc",date:"2026-12-30",reason:"Duplicate",restock:true}));
 const damaged=d.refundSale(next,{id:"r3",saleId:"disc",date:"2026-12-30",reason:"Damaged",restock:false});assert.equal(damaged.products[0].stock,2);
});
