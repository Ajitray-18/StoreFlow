package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;

@Service
class StoreService {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final AuthService auth;
    private record Store(String id,String owner,String name,boolean defaultStore,String role){}
    private record Snapshot(long revision,JsonNode state){}
    StoreService(JdbcTemplate db,ObjectMapper json,AuthService auth){this.db=db;this.json=json;this.auth=auth;}
    private void ensureDefault(String user){
        if(db.queryForObject("SELECT COUNT(*) FROM sf_stores WHERE store_id=?",Integer.class,user)==0){
            try{db.update("INSERT INTO sf_stores(store_id,owner_id,name,is_default) VALUES (?,?,?,1)",user,user,"My Store");}
            catch(DataIntegrityViolationException ex){if(db.queryForObject("SELECT COUNT(*) FROM sf_stores WHERE store_id=?",Integer.class,user)==0)throw ex;}
        }
    }
    private Store access(String user,String requested){
        ensureDefault(user);String id=requested==null||requested.isBlank()?user:requested;
        List<Store> rows=db.query("""
            SELECT s.store_id,s.owner_id,s.name,s.is_default,
            CASE WHEN s.owner_id=? THEN 'OWNER' ELSE m.role_name END AS access_role
            FROM sf_stores s LEFT JOIN sf_members m ON m.store_id=s.store_id AND m.account_id=?
            WHERE s.store_id=? AND (s.owner_id=? OR m.account_id IS NOT NULL)
            """,(r,i)->new Store(r.getString(1),r.getString(2),r.getString(3),r.getInt(4)==1,r.getString(5)),user,user,id,user);
        if(rows.isEmpty())throw new ApiException(403,"You do not have access to this store.");return rows.get(0);
    }
    private void owner(Store s){if(!s.role().equals("OWNER"))throw new ApiException(403,"Only the store owner can perform this action.");}
    private void manager(Store s){if(s.role().equals("CASHIER"))throw new ApiException(403,"This action requires manager or owner access.");}
    private Snapshot snapshot(Store s){
        String sql=s.defaultStore()?"SELECT revision,state_json FROM sf_workspaces WHERE account_id=?":"SELECT revision,state_json FROM sf_store_data WHERE store_id=?";
        return db.queryForObject(sql,(r,i)->{
            try{return new Snapshot(r.getLong(1),json.readTree(r.getString(2)));}catch(Exception ex){throw new IllegalStateException("Stored workspace unreadable",ex);}
        },s.id());
    }
    private void audit(Store s,String actor,String action){db.update("INSERT INTO sf_audit(audit_id,store_id,actor_id,action_name,created_at) VALUES (?,?,?,?,?)",UUID.randomUUID().toString(),s.id(),actor,action,AuthService.now());}
    private Map<String,Object> response(Store s,String actor,Snapshot snap){
        ObjectNode state=WorkspaceOperations.upgrade(snap.state(),json);
        if(s.role().equals("CASHIER")){
            for(JsonNode p:state.path("products"))((ObjectNode)p).put("cost",0);
            ArrayNode receipts=json.createArrayNode();
            for(JsonNode sale:state.path("sales"))if(actor.equals(sale.path("actorId").asText())){
                ObjectNode safe=sale.deepCopy();for(JsonNode x:safe.path("items"))((ObjectNode)x).put("cost",0);receipts.add(safe);
            }
            state.set("sales",receipts);
            Set<String> ownSales=new HashSet<>();for(JsonNode sale:receipts)ownSales.add(sale.path("id").asText());
            ArrayNode safeReturns=json.createArrayNode();
            for(JsonNode r:state.path("returns"))if(ownSales.contains(r.path("saleId").asText())){
                ObjectNode safe=r.deepCopy();for(JsonNode x:safe.path("items"))((ObjectNode)x).put("cost",0);safeReturns.add(safe);
            }
            state.set("returns",safeReturns);
            for(String k:List.of("suppliers","purchases","movements","customers","expenses"))state.putArray(k);
        }
        return Map.of("revision",snap.revision(),"state",state,"store",Map.of("id",s.id(),"name",s.name(),"role",s.role()));
    }
    private void checkRevision(Snapshot old,long rev){if(old.revision()!=rev)throw new ApiException(409,"The store changed in another tab. Reload before saving.");}
    private Map<String,Object> save(Store s,String actor,Snapshot old,JsonNode next,String action,boolean restored){
        WorkspaceValidator.validate(next);if(!restored)WorkspaceValidator.validateTransition(old.state(),next);
        String serialized=next.toString();if(serialized.length()>2_000_000)throw new ApiException(413,"Workspace exceeds 2 MB. Export and archive it before adding more data.");
        String sql=s.defaultStore()?"UPDATE sf_workspaces SET state_json=?,revision=revision+1 WHERE account_id=? AND revision=?":"UPDATE sf_store_data SET state_json=?,revision=revision+1 WHERE store_id=? AND revision=?";
        if(db.update(sql,serialized,s.id(),old.revision())!=1)throw new ApiException(409,"The store changed in another tab. Reload before saving.");
        audit(s,actor,action);
        return response(s,actor,new Snapshot(old.revision()+1,next));
    }
    public Map<String,Object> read(String header,String store){String actor=auth.account(header);Store s=access(actor,store);return response(s,actor,snapshot(s));}
    @Transactional public Map<String,Object> update(String header,String store,JsonNode data){
        String actor=auth.account(header);Store s=access(actor,store);manager(s);Snapshot old=snapshot(s);
        checkRevision(old,WorkspaceValidator.integer(data,"revision",0,WorkspaceValidator.MAX_SAFE-1));
        JsonNode next=data.path("state");
        WorkspaceValidator.require(next.path("sales").size()==old.state().path("sales").size()&&next.path("purchases").size()==old.state().path("purchases").size()&&next.path("returns").size()==old.state().path("returns").size(),"Record sales and purchases through the transaction API.");
        return save(s,actor,old,next,"Workspace updated",false);
    }
    @Transactional public Map<String,Object> operation(String header,String store,JsonNode data){
        String actor=auth.account(header);Store s=access(actor,store);Snapshot old=snapshot(s);
        String action=WorkspaceValidator.str(data,"action",20);boolean sale=action.equals("sale"),refund=action.equals("return");
        WorkspaceValidator.require(sale||refund||action.equals("purchase"),"Invalid transaction action.");if(!sale)manager(s);
        JsonNode payload=data.path("payload");String id=WorkspaceValidator.str(payload,"id",80);
        for(JsonNode row:old.state().path(sale?"sales":refund?"returns":"purchases"))if(id.equals(row.path("id").asText())){
            if(!actor.equals(row.path("actorId").asText()))throw new ApiException(409,"Transaction ID already exists.");
            return response(s,actor,old);
        }
        checkRevision(old,WorkspaceValidator.integer(data,"revision",0,WorkspaceValidator.MAX_SAFE-1));
        ObjectNode next=refund?WorkspaceOperations.refund(old.state(),payload,actor,json):WorkspaceOperations.transact(old.state(),payload,sale,actor,json);
        return save(s,actor,old,next,sale?"Sale recorded":refund?"Return recorded":"Purchase recorded",false);
    }
    @Transactional public Map<String,Object> restore(String header,String store,JsonNode data){
        String actor=auth.account(header);Store s=access(actor,store);owner(s);Snapshot old=snapshot(s);
        checkRevision(old,WorkspaceValidator.integer(data,"revision",0,WorkspaceValidator.MAX_SAFE-1));
        for(String key:List.of("products","sales","purchases","movements","suppliers","customers","expenses","returns"))
            WorkspaceValidator.require(old.state().path(key).isEmpty(),"Restore is allowed only into an empty store.");
        JsonNode uploaded=data.path("state");WorkspaceValidator.require(uploaded.isObject()&&!uploaded.path("demo").asBoolean(),"Select a real workspace backup, not demo data.");
        ObjectNode next=WorkspaceOperations.upgrade(uploaded,json);
        return save(s,actor,old,next,"Backup restored",true);
    }
    public List<Map<String,Object>> stores(String header){
        String actor=auth.account(header);ensureDefault(actor);
        return db.query("""
            SELECT s.store_id,s.name,CASE WHEN s.owner_id=? THEN 'OWNER' ELSE m.role_name END
            FROM sf_stores s LEFT JOIN sf_members m ON m.store_id=s.store_id AND m.account_id=?
            WHERE s.owner_id=? OR m.account_id IS NOT NULL ORDER BY s.name
            """,(r,i)->Map.of("id",r.getString(1),"name",r.getString(2),"role",r.getString(3)),actor,actor,actor);
    }
    @Transactional public Map<String,Object> createStore(String header,JsonNode data){
        String actor=auth.account(header);ensureDefault(actor);String name=WorkspaceValidator.str(data,"name",100).trim();
        WorkspaceValidator.require(db.queryForObject("SELECT COUNT(*) FROM sf_stores WHERE owner_id=?",Integer.class,actor)<20,"Maximum 20 owned stores.");
        String id=UUID.randomUUID().toString();
        db.update("INSERT INTO sf_stores(store_id,owner_id,name,is_default) VALUES (?,?,?,0)",id,actor,name);
        db.update("INSERT INTO sf_store_data(store_id,revision,state_json) VALUES (?,0,?)",id,WorkspaceValidator.EMPTY);
        Store s=new Store(id,actor,name,false,"OWNER");audit(s,actor,"Store created");return Map.of("id",id,"name",name,"role","OWNER");
    }
    @Transactional public Map<String,Object> rename(String header,String store,JsonNode data){
        String actor=auth.account(header);Store s=access(actor,store);owner(s);String name=WorkspaceValidator.str(data,"name",100).trim();
        db.update("UPDATE sf_stores SET name=? WHERE store_id=?",name,s.id());audit(s,actor,"Store renamed");return Map.of("name",name);
    }
    public List<Map<String,Object>> members(String header,String store){
        String actor=auth.account(header);Store s=access(actor,store);owner(s);
        return db.query("SELECT a.account_id,a.email,m.role_name FROM sf_members m JOIN sf_accounts a ON a.account_id=m.account_id WHERE m.store_id=? ORDER BY a.email",(r,i)->Map.of("id",r.getString(1),"email",r.getString(2),"role",r.getString(3)),s.id());
    }
    @Transactional public Map<String,Object> member(String header,String store,JsonNode input){
        String actor=auth.account(header);Store s=access(actor,store);owner(s);
        String email=WorkspaceValidator.str(input,"email",254).trim().toLowerCase(Locale.ROOT),role=WorkspaceValidator.str(input,"role",12);
        WorkspaceValidator.require(Set.of("MANAGER","CASHIER").contains(role),"Choose manager or cashier.");
        List<String> ids=db.query("SELECT a.account_id FROM sf_accounts a JOIN sf_verified_accounts v ON v.account_id=a.account_id WHERE a.email=?",(r,i)->r.getString(1),email);
        WorkspaceValidator.require(!ids.isEmpty(),"Employee must register and verify their own StoreFlow account first.");
        String id=ids.get(0);WorkspaceValidator.require(!id.equals(actor),"The owner already has access.");
        if(db.update("UPDATE sf_members SET role_name=? WHERE store_id=? AND account_id=?",role,s.id(),id)==0){
            WorkspaceValidator.require(db.queryForObject("SELECT COUNT(*) FROM sf_members WHERE store_id=?",Integer.class,s.id())<100,"Maximum 100 employees per store.");
            db.update("INSERT INTO sf_members(store_id,account_id,role_name) VALUES (?,?,?)",s.id(),id,role);
        }
        audit(s,actor,"Employee access updated");return Map.of("status","ok");
    }
    @Transactional public Map<String,Object> removeMember(String header,String store,String member){
        String actor=auth.account(header);Store s=access(actor,store);owner(s);db.update("DELETE FROM sf_members WHERE store_id=? AND account_id=?",s.id(),member);
        audit(s,actor,"Employee access removed");return Map.of("status","ok");
    }
    public List<Map<String,Object>> auditLog(String header,String store){
        String actor=auth.account(header);Store s=access(actor,store);manager(s);
        return db.query("SELECT a.action_name,a.created_at,u.email FROM sf_audit a LEFT JOIN sf_accounts u ON u.account_id=a.actor_id WHERE a.store_id=? ORDER BY a.created_at DESC LIMIT 100",(r,i)->Map.of("action",r.getString(1),"time",r.getLong(2),"actor",Objects.toString(r.getString(3),"Unknown")),s.id());
    }
    public Map<String,Object> shifts(String header,String store){
        String actor=auth.account(header);Store s=access(actor,store);
        String sql="SELECT h.shift_id,a.email,h.started_at,h.ended_at,h.account_id FROM sf_shifts h JOIN sf_accounts a ON a.account_id=h.account_id WHERE h.store_id=?";
        List<Map<String,Object>> rows=db.query(sql+(s.role().equals("CASHIER")?" AND h.account_id=?":"")+" ORDER BY h.started_at DESC LIMIT 100",
            (r,i)->Map.<String,Object>of("id",r.getString(1),"email",r.getString(2),"start",r.getLong(3),"end",r.getLong(4),"mine",actor.equals(r.getString(5))),
            s.role().equals("CASHIER")?new Object[]{s.id(),actor}:new Object[]{s.id()});
        boolean active=db.queryForObject("SELECT COUNT(*) FROM sf_shifts WHERE store_id=? AND account_id=? AND ended_at=0",Integer.class,s.id(),actor)>0;
        return Map.of("rows",rows,"active",active);
    }
    @Transactional public Map<String,Object> shift(String header,String store,JsonNode body){
        String actor=auth.account(header);Store s=access(actor,store);
        String action=WorkspaceValidator.str(body,"action",10);WorkspaceValidator.require(Set.of("start","end").contains(action),"Invalid shift action.");
        // Serialize shift changes for this store; stock revisions are independent.
        db.queryForObject("SELECT store_id FROM sf_stores WHERE store_id=? FOR UPDATE",String.class,s.id());
        int active=db.queryForObject("SELECT COUNT(*) FROM sf_shifts WHERE store_id=? AND account_id=? AND ended_at=0",Integer.class,s.id(),actor);
        if(action.equals("start")){
            WorkspaceValidator.require(active==0,"You already have an open shift.");
            db.update("INSERT INTO sf_shifts(shift_id,store_id,account_id,started_at,ended_at) VALUES (?,?,?,?,0)",UUID.randomUUID().toString(),s.id(),actor,AuthService.now());
        }else{
            WorkspaceValidator.require(active==1,"No open shift found.");
            db.update("UPDATE sf_shifts SET ended_at=? WHERE store_id=? AND account_id=? AND ended_at=0",AuthService.now(),s.id(),actor);
        }
        audit(s,actor,action.equals("start")?"Shift started":"Shift ended");return shifts(header,store);
    }
    void health(){db.queryForObject("SELECT 1", Integer.class);}
}
