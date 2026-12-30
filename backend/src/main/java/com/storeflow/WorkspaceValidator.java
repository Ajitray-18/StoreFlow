package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.LocalDate;
import java.util.*;

/** Structural, accounting and append-only history checks for the owner's
 * versioned workspace. This is not a substitute for a normalized POS ledger. */
final class WorkspaceValidator {
    static final long MAX_MONEY = 1_000_000_000L;
    static final int MAX_QUANTITY = 1_000_000;
    static final long MAX_SAFE = 9_007_199_254_740_991L;
    static final String EMPTY = "{\"schemaVersion\":3,\"demo\":false,\"products\":[],\"sales\":[],\"suppliers\":[],\"purchases\":[],\"movements\":[],\"customers\":[],\"expenses\":[]}";

    static void validate(JsonNode root) {
        require(root != null && root.isObject(), "Invalid workspace.");
        long version=integer(root,"schemaVersion",2,3);
        require(root.path("demo").isBoolean() && !root.path("demo").booleanValue(), "Server workspace cannot contain demo mode.");
        JsonNode products = array(root,"products",5000), sales = array(root,"sales",10000);
        JsonNode suppliers = array(root,"suppliers",2000), purchases = array(root,"purchases",10000), movements = array(root,"movements",20000);
        Map<String,JsonNode> productMap = new HashMap<>(), saleMap = new HashMap<>(), supplierMap = new HashMap<>(), purchaseMap = new HashMap<>();
        Set<String> skus = new HashSet<>(), supplierNames = new HashSet<>(), supplierReferences = new HashSet<>();
        for (JsonNode p : products) {
            require(p.isObject(), "Invalid product.");
            require(productMap.put(str(p,"id",80),p)==null,"Duplicate product ID.");
            String sku=str(p,"sku",40).toLowerCase(Locale.ROOT);
            require(skus.add(sku),"Duplicate SKU or barcode.");
            if(p.has("barcode")){String barcode=optional(p,"barcode",80).toLowerCase(Locale.ROOT);if(!barcode.isBlank()&&!barcode.equals(sku))require(skus.add(barcode),"Duplicate SKU or barcode.");}
            str(p,"name",100); str(p,"category",60);
            integer(p,"price",0,MAX_MONEY); integer(p,"cost",0,MAX_MONEY);
            integer(p,"stock",0,MAX_QUANTITY); integer(p,"reorder",0,MAX_QUANTITY);
            if(p.has("batch"))optional(p,"batch",80);
            if(p.has("expiry")){String expiry=optional(p,"expiry",10);if(!expiry.isBlank())validDate(expiry);}
            if(p.has("location"))optional(p,"location",80);
        }
        for (JsonNode s : suppliers) {
            require(s.isObject(),"Invalid supplier.");
            require(supplierMap.put(str(s,"id",80),s)==null,"Duplicate supplier ID.");
            require(supplierNames.add(str(s,"name",100).toLowerCase(Locale.ROOT)),"Duplicate supplier name.");
            optional(s,"contact",100); optional(s,"phone",40); optional(s,"address",250);
            String email=optional(s,"email",254);
            require(email.isBlank()||email.matches("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$"),"Invalid supplier email.");
            require(s.path("active").isBoolean(),"Invalid supplier status.");
        }
        Set<String> customerIds=new HashSet<>(),expenseIds=new HashSet<>();
        if(version==3){
            for(JsonNode c:array(root,"customers",5000)){
                require(customerIds.add(str(c,"id",80)),"Duplicate customer ID.");str(c,"name",100);optional(c,"phone",40);optional(c,"email",254);optional(c,"notes",250);require(c.path("active").isBoolean(),"Invalid customer status.");
            }
            for(JsonNode e:array(root,"expenses",10000)){
                require(expenseIds.add(str(e,"id",80)),"Duplicate expense ID.");str(e,"category",80);str(e,"description",180);date(e);integer(e,"amount",1,1_000_000_000_000L);
                require(e.path("voided").isBoolean(),"Invalid expense status.");String reason=optional(e,"voidReason",160);require(e.path("voided").asBoolean()==!reason.isBlank(),"Expense void reason does not match status.");
            }
        }
        for (JsonNode sale : sales) {
            require(sale.isObject(),"Invalid sale.");
            require(saleMap.put(str(sale,"id",80),sale)==null,"Duplicate sale ID.");
            str(sale,"customer",100); date(sale);if(sale.has("customerId"))require(customerIds.contains(str(sale,"customerId",80)),"Sale customer does not exist.");
            validateItems(sale,true);
        }
        for (JsonNode p : purchases) {
            require(p.isObject(),"Invalid purchase.");
            require(purchaseMap.put(str(p,"id",80),p)==null,"Duplicate purchase ID.");
            String supplierId=str(p,"supplierId",80); str(p,"supplierName",100); date(p);
            require(supplierMap.containsKey(supplierId),"Purchase supplier does not exist.");
            String ref=optional(p,"reference",100);
            if(!ref.isBlank())require(supplierReferences.add(supplierId+"\n"+ref.toLowerCase(Locale.ROOT)),"Duplicate supplier invoice reference.");
            validateItems(p,false);
        }
        Map<String,JsonNode> returnMap=new HashMap<>();Set<String> returnedSales=new HashSet<>();
        if(root.has("returns"))for(JsonNode r:array(root,"returns",10000)){
            String id=str(r,"id",80),saleId=str(r,"saleId",80);
            require(returnMap.put(id,r)==null&&returnedSales.add(saleId),"Duplicate return.");
            JsonNode sale=saleMap.get(saleId);require(sale!=null,"Return receipt missing.");
            date(r);str(r,"reason",160);str(r,"actorId",80);require(r.path("restock").isBoolean(),"Invalid restock option.");
            require(integer(r,"total",0,MAX_SAFE)==sale.path("total").longValue(),"Return amount must equal original receipt.");
            require(r.path("items").equals(sale.path("items")),"Return items must equal original receipt.");
        }
        if(root.has("profile")){
            JsonNode p=root.path("profile");require(p.isObject(),"Invalid store profile.");
            for(String k:List.of("phone","address","receiptFooter"))optional(p,k,k.equals("phone")?40:250);
        }
        // Walk the newest-first ledger in chronological order, ensuring every
        // product starts with an opening balance and never has negative stock.
        Map<String,Long> balances=new HashMap<>();
        Set<String> linked=new HashSet<>();
        for(int i=movements.size()-1;i>=0;i--){
            JsonNode m=movements.get(i);
            require(m.isObject(),"Invalid movement.");
            require(str(m,"id",80).equals("movement-"+(movements.size()-i)),"Invalid movement order.");
            String id=str(m,"productId",80), type=str(m,"type",20);
            str(m,"name",100);str(m,"sku",40);date(m);
            String ref=optional(m,"reference",100), reason=optional(m,"reason",160);
            long delta=integer(m,"delta",-MAX_QUANTITY,MAX_QUANTITY), balance=integer(m,"balance",0,MAX_QUANTITY);
            if(type.equals("opening")){
                require(!balances.containsKey(id)&&delta>=0&&balance==delta&&ref.isBlank()&&!reason.isBlank(),"Invalid opening balance.");
            } else {
                require(balances.containsKey(id)&&balances.get(id)+delta==balance,"Stock movement balance does not reconcile.");
                if(type.equals("adjustment")){
                    require(delta!=0&&!reason.isBlank()&&ref.isBlank(),"Adjustment requires a reason.");
                } else {
                    require(Set.of("sale","purchase","return").contains(type),"Invalid movement type.");
                    JsonNode source=(type.equals("sale")?saleMap:type.equals("purchase")?purchaseMap:returnMap).get(ref);
                    require(source!=null,"Movement reference does not exist.");
                    if(type.equals("return"))require(source.path("restock").asBoolean(),"Non-restocking return cannot add stock.");
                    require(source.path("date").asText().equals(m.path("date").asText()),"Movement date does not match record.");
                    JsonNode line=findLine(source,id);
                    require(line!=null,"Movement product does not match record.");
                    long qty=line.path("qty").longValue();
                    require(delta==(type.equals("sale")?-qty:qty),"Movement quantity does not match record.");
                    require(linked.add(linkKey(type,ref,id)),"Duplicate movement for transaction item.");
                }
            }
            balances.put(id,balance);
        }
        for(Map.Entry<String,JsonNode> e:productMap.entrySet())
            require(balances.containsKey(e.getKey())&&balances.get(e.getKey())==e.getValue().path("stock").longValue(),"Product stock does not match its movement history.");
        for(Map.Entry<String,Long> e:balances.entrySet())
            require(productMap.containsKey(e.getKey())||e.getValue()==0,"A removed product must have zero stock.");
        for(JsonNode p:purchases)requireLinks(p,"purchase",linked);
        for(JsonNode r:returnMap.values())if(r.path("restock").asBoolean())requireLinks(r,"return",linked);
    }
    static void validateTransition(JsonNode old,JsonNode next){
        if(old.has("returns"))appendOnly(old.path("returns"),next.path("returns"),"Returns");
        // All prior sale receipts are preserved, including v1 receipts.
        appendOnly(old.path("sales"),next.path("sales"),"Sales");
        boolean v2=old.path("schemaVersion").asInt()>=2;
        int priorMoves=v2?old.path("movements").size():0;
        int added=next.path("movements").size()-priorMoves;
        if(v2){
            appendOnly(old.path("purchases"),next.path("purchases"),"Purchases");
            appendOnly(old.path("movements"),next.path("movements"),"Stock movements");
            Set<String> newIds=new HashSet<>();
            for(JsonNode s:next.path("suppliers"))newIds.add(s.path("id").asText());
            for(JsonNode s:old.path("suppliers"))require(newIds.contains(s.path("id").asText()),"Archive suppliers instead of deleting them.");
        } else {
            Map<String,Long> opening=new HashMap<>();
            for(JsonNode m:next.path("movements"))if(m.path("type").asText().equals("opening"))opening.put(m.path("productId").asText(),m.path("delta").longValue());
            for(JsonNode p:old.path("products")){
                String id=p.path("id").asText();
                require(opening.containsKey(id)&&opening.get(id)==p.path("stock").longValue(),"Opening balance does not match the existing workspace.");
            }
        }
        if(old.path("schemaVersion").asInt()>=3){
            require(next.path("schemaVersion").asInt()>=3,"Cannot downgrade a workspace.");
            Set<String> ids=new HashSet<>();for(JsonNode c:next.path("customers"))ids.add(c.path("id").asText());
            for(JsonNode c:old.path("customers"))require(ids.contains(c.path("id").asText()),"Archive customers instead of deleting them.");
            Map<String,JsonNode> newExpenses=new HashMap<>();for(JsonNode e:next.path("expenses"))newExpenses.put(e.path("id").asText(),e);
            for(JsonNode e:old.path("expenses")){
                JsonNode n=newExpenses.get(e.path("id").asText());require(n!=null,"Expenses cannot be deleted.");
                for(String k:List.of("id","date","category","description","amount"))require(n.path(k).equals(e.path(k)),"Recorded expenses cannot be edited.");
                if(e.path("voided").asBoolean())require(e.equals(n),"Voided expenses cannot be edited.");
            }
        }
        Set<String> newLinks=new HashSet<>(), priorSaleIds=new HashSet<>(), priorPurchaseIds=new HashSet<>();
        for(JsonNode s:old.path("sales"))priorSaleIds.add(s.path("id").asText());
        if(v2)for(JsonNode p:old.path("purchases"))priorPurchaseIds.add(p.path("id").asText());
        for(int i=0;i<added;i++){
            JsonNode m=next.path("movements").get(i);
            String type=m.path("type").asText(),ref=m.path("reference").asText();
            if(type.equals("sale")){
                require(!priorSaleIds.contains(ref),"Cannot add stock movements to previous sales.");
                newLinks.add(linkKey(type,ref,m.path("productId").asText()));
            }else if(type.equals("purchase")){
                require(!priorPurchaseIds.contains(ref),"Cannot add stock movements to previous purchases.");
                newLinks.add(linkKey(type,ref,m.path("productId").asText()));
            }
        }
        for(JsonNode sale:next.path("sales"))if(!priorSaleIds.contains(sale.path("id").asText()))requireLinks(sale,"sale",newLinks);
        for(JsonNode p:next.path("purchases"))if(!priorPurchaseIds.contains(p.path("id").asText()))requireLinks(p,"purchase",newLinks);
    }
    private static String linkKey(String type,String ref,String id){return type+"\n"+ref.length()+":"+ref+id;}
    private static JsonNode findLine(JsonNode source,String id){
        for(JsonNode line:source.path("items"))if(line.path("productId").asText().equals(id))return line;
        return null;
    }
    private static void requireLinks(JsonNode record,String type,Set<String> links){
        for(JsonNode line:record.path("items"))require(links.contains(linkKey(type,record.path("id").asText(),line.path("productId").asText())),"Transaction is missing a stock movement.");
    }
    private static void appendOnly(JsonNode old,JsonNode next,String label){
        require(old.isArray()&&next.isArray()&&next.size()>=old.size(),label+" cannot be deleted.");
        int offset=next.size()-old.size();
        for(int i=0;i<old.size();i++)require(old.get(i).equals(next.get(i+offset)),label+" history cannot be edited.");
    }
    private static void validateItems(JsonNode record,boolean sale){
        JsonNode items=array(record,"items",50);
        require(!items.isEmpty(),"A transaction needs 1–50 items.");
        long total=0;Set<String> lineIds=new HashSet<>();
        for(JsonNode x:items){
            require(x.isObject(),"Invalid transaction item.");
            require(lineIds.add(str(x,"productId",80)),"Duplicate transaction item.");
            str(x,"name",100);str(x,"sku",40);
            long cost=integer(x,"cost",0,MAX_MONEY);
            long price=sale?integer(x,"price",0,MAX_MONEY):cost;
            long qty=integer(x,"qty",1,MAX_QUANTITY);
            total+=price*qty;require(total<=MAX_SAFE,"Transaction total too large.");
        }
        if(sale){
            long discount=record.has("discount")?integer(record,"discount",0,total):0;
            if(record.has("subtotal"))require(integer(record,"subtotal",0,MAX_SAFE)==total,"Invalid subtotal.");
            if(record.has("payment"))require(Set.of("CASH","UPI","CARD","OTHER","UNSPECIFIED").contains(str(record,"payment",12)),"Invalid payment method.");
            if(record.has("createdAt"))integer(record,"createdAt",0,MAX_SAFE);
            total-=discount;
        }
        require(total==integer(record,"total",0,MAX_SAFE),"Transaction total does not match line items.");
    }
    private static JsonNode array(JsonNode node,String key,int max){
        JsonNode a=node.path(key);require(a.isArray()&&a.size()<=max,"Invalid "+key+" (maximum "+max+").");return a;
    }
    private static void date(JsonNode node){
        validDate(str(node,"date",10));
    }
    private static void validDate(String s){
        require(s.matches("\\d{4}-\\d{2}-\\d{2}"),"Invalid date.");
        try{LocalDate.parse(s);}catch(Exception ex){throw new ApiException(400,"Invalid date.");}
    }
    static String str(JsonNode node,String key,int max){
        JsonNode val=node.path(key);
        require(val.isTextual()&&!val.textValue().isBlank()&&val.textValue().length()<=max,"Invalid "+key+".");
        return val.textValue();
    }
    static String optional(JsonNode node,String key,int max){
        JsonNode val=node.path(key);require(val.isTextual()&&val.textValue().length()<=max,"Invalid "+key+".");return val.textValue();
    }
    static long integer(JsonNode node,String key,long min,long max){
        JsonNode val=node.path(key);
        require(val.isIntegralNumber()&&val.canConvertToLong()&&val.longValue()>=min&&val.longValue()<=max,"Invalid "+key+".");
        return val.longValue();
    }
    static void require(boolean condition,String message){if(!condition)throw new ApiException(400,message);}
    private WorkspaceValidator(){}
}
