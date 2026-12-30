package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.*;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;

final class WorkspaceOperations {
    static String today(){return LocalDate.now(ZoneId.of("Asia/Kolkata")).toString();}
    static ObjectNode upgrade(JsonNode state,ObjectMapper json){
        WorkspaceValidator.require(state.isObject(),"Invalid workspace.");ObjectNode n=state.deepCopy();int v=n.path("schemaVersion").asInt(1);WorkspaceValidator.require(v>=1&&v<=3,"Unsupported workspace version.");
        if(v<2){
            n.putArray("suppliers");n.putArray("purchases");n.putArray("movements");
            for(JsonNode p:n.path("products"))movement(n,(ObjectNode)p,"opening",p.path("stock").longValue(),today(),"","Opening stock at upgrade");
        }
        if(v<3){n.putArray("customers");n.putArray("expenses");}
        n.put("schemaVersion",3);if(!n.has("returns"))n.putArray("returns");return n;
    }
    private static ArrayNode array(ObjectNode n,String k){return (ArrayNode)n.path(k);}
    private static ObjectNode find(JsonNode array,String id){for(JsonNode n:array)if(id.equals(n.path("id").asText()))return (ObjectNode)n;return null;}
    private static void movement(ObjectNode n,ObjectNode p,String type,long delta,String date,String reference,String reason){
        ArrayNode a=array(n,"movements");WorkspaceValidator.require(a.size()<20000,"Stock history limit reached.");
        ObjectNode m=n.objectNode();m.put("id","movement-"+(a.size()+1)).put("productId",p.path("id").asText()).put("name",p.path("name").asText()).put("sku",p.path("sku").asText()).put("type",type).put("delta",delta).put("balance",p.path("stock").longValue()).put("date",date).put("reference",reference).put("reason",reason);
        a.insert(0,m);
    }
    private static String optional(JsonNode n,String key,int max){if(!n.has(key))return "";return WorkspaceValidator.optional(n,key,max).trim();}
    static ObjectNode transact(JsonNode previous,JsonNode input,boolean sale,String actor,ObjectMapper json){
        ObjectNode n=upgrade(previous,json);
        String id=WorkspaceValidator.str(input,"id",80),date=today();
        ArrayNode records=array(n,sale?"sales":"purchases");
        if(find(records,id)!=null)return n; // idempotent repeated request: caller can reload.
        WorkspaceValidator.require(records.size()<10000,"Transaction limit reached.");
        JsonNode raw=input.path("items");
        WorkspaceValidator.require(raw.isArray()&&!raw.isEmpty()&&raw.size()<=50,"Add 1–50 transaction items.");
        Map<String,Long> quantities=new LinkedHashMap<>(),costs=new HashMap<>();
        for(JsonNode x:raw){
            String productId=WorkspaceValidator.str(x,"productId",80);long qty=WorkspaceValidator.integer(x,"qty",1,WorkspaceValidator.MAX_QUANTITY);
            if(!sale){WorkspaceValidator.require(!quantities.containsKey(productId),"Combine repeated purchase items.");costs.put(productId,WorkspaceValidator.integer(x,"cost",0,WorkspaceValidator.MAX_MONEY));}
            quantities.merge(productId,qty,Long::sum);
        }
        ObjectNode record=json.createObjectNode();record.put("id",id).put("date",date).put("actorId",actor);
        if(sale){
            String customerId=optional(input,"customerId",80),customer;
            if(customerId.isBlank())customer=WorkspaceValidator.str(input,"customer",100);
            else{ObjectNode c=find(n.path("customers"),customerId);WorkspaceValidator.require(c!=null&&c.path("active").asBoolean(),"Select an active customer.");customer=c.path("name").asText();record.put("customerId",customerId);}
            record.put("customer",customer);
        }else{
            String supplierId=WorkspaceValidator.str(input,"supplierId",80),ref=optional(input,"reference",100);
            ObjectNode supplier=find(n.path("suppliers"),supplierId);WorkspaceValidator.require(supplier!=null&&supplier.path("active").asBoolean(),"Select an active supplier.");
            for(JsonNode p:records)WorkspaceValidator.require(ref.isBlank()||!supplierId.equals(p.path("supplierId").asText())||!ref.equalsIgnoreCase(p.path("reference").asText()),"This supplier invoice already exists.");
            record.put("supplierId",supplierId).put("supplierName",supplier.path("name").asText()).put("reference",ref);
        }
        ArrayNode items=record.putArray("items");long total=0;
        for(var entry:quantities.entrySet()){
            ObjectNode p=find(n.path("products"),entry.getKey());WorkspaceValidator.require(p!=null,"Product no longer exists.");
            long q=entry.getValue(),stock=p.path("stock").longValue(),oldCost=p.path("cost").longValue();
            WorkspaceValidator.require(q<=WorkspaceValidator.MAX_QUANTITY,"Invalid quantity.");
            ObjectNode line=items.addObject().put("productId",entry.getKey()).put("name",p.path("name").asText()).put("sku",p.path("sku").asText()).put("qty",q);
            if(sale){
                WorkspaceValidator.require(q<=stock,"Not enough stock for "+p.path("name").asText()+".");
                long price=p.path("price").longValue();p.put("stock",stock-q);line.put("price",price).put("cost",oldCost);total+=q*price;
                movement(n,p,"sale",-q,date,id,"");
            }else{
                long cost=costs.get(entry.getKey()),updated=stock+q;
                WorkspaceValidator.require(updated<=WorkspaceValidator.MAX_QUANTITY,"Stock exceeds maximum.");
                p.put("stock",updated).put("cost",Math.round((double)(stock*oldCost+q*cost)/updated));
                line.put("cost",cost);total+=q*cost;movement(n,p,"purchase",q,date,id,"");
            }
            WorkspaceValidator.require(total<=WorkspaceValidator.MAX_SAFE,"Transaction total too large.");
        }
        if(sale){
            long discount=input.has("discount")?WorkspaceValidator.integer(input,"discount",0,total):0;
            String payment=input.has("payment")?WorkspaceValidator.str(input,"payment",12):"UNSPECIFIED";
            WorkspaceValidator.require(Set.of("CASH","UPI","CARD","OTHER","UNSPECIFIED").contains(payment),"Invalid payment method.");
            record.put("discount",discount).put("payment",payment).put("subtotal",total);
            record.put("createdAt",AuthService.now());
            total-=discount;
        }
        record.put("total",total);records.insert(0,record);return n;
    }
    static ObjectNode refund(JsonNode previous,JsonNode input,String actor,ObjectMapper json){
        ObjectNode n=upgrade(previous,json);
        String id=WorkspaceValidator.str(input,"id",80),saleId=WorkspaceValidator.str(input,"saleId",80),reason=WorkspaceValidator.str(input,"reason",160).trim();
        ArrayNode returns=array(n,"returns");
        WorkspaceValidator.require(returns.size()<10000,"Return limit reached.");
        ObjectNode sale=find(n.path("sales"),saleId);WorkspaceValidator.require(sale!=null,"Original receipt not found.");
        for(JsonNode r:returns)WorkspaceValidator.require(!saleId.equals(r.path("saleId").asText()),"This receipt has already been returned.");
        WorkspaceValidator.require(input.path("restock").isBoolean(),"Choose whether items are sellable.");
        boolean restock=input.path("restock").asBoolean();String date=today();
        ObjectNode record=json.createObjectNode().put("id",id).put("saleId",saleId).put("date",date).put("reason",reason)
            .put("restock",restock).put("total",sale.path("total").longValue()).put("actorId",actor);
        ArrayNode items=record.putArray("items");
        for(JsonNode line:sale.path("items")){
            String productId=line.path("productId").asText();long qty=line.path("qty").longValue();
            items.add(line.deepCopy());
            if(restock){
                ObjectNode product=find(n.path("products"),productId);
                WorkspaceValidator.require(product!=null,"A returned product was deleted; use a non-restocking return.");
                long stock=product.path("stock").longValue();
                WorkspaceValidator.require(stock+qty<=WorkspaceValidator.MAX_QUANTITY,"Stock exceeds maximum.");
                long cost=product.path("cost").longValue(),returnedCost=line.path("cost").longValue();
                product.put("stock",stock+qty).put("cost",Math.round((double)(stock*cost+qty*returnedCost)/(stock+qty)));
                movement(n,product,"return",qty,date,id,reason);
            }
        }
        returns.insert(0,record);return n;
    }
    private WorkspaceOperations(){}
}
