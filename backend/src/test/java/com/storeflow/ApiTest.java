package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:storeflowtest;MODE=MySQL;DB_CLOSE_DELAY=-1","storeflow.frontend.origin=https://storeflow-ui.example.invalid"})
@AutoConfigureMockMvc
class ApiTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    private String register(String email) throws Exception {
        String res=mvc.perform(post("/api/auth/register").contentType("application/json")
                .content("{\"email\":\""+email+"\",\"password\":\"test-password-123\"}"))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.requiresVerification").value(true)).andReturn().getResponse().getContentAsString();
        String code=json.readTree(res).get("developmentCode").asText();
        String verified=mvc.perform(post("/api/auth/verify").contentType("application/json").content("{\"email\":\""+email+"\",\"code\":\""+code+"\"}"))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return "Bearer "+json.readTree(verified).get("token").asText();
    }
    private ObjectNode initial() throws Exception {
        return (ObjectNode)json.readTree("""
            {"schemaVersion":3,"demo":false,
             "products":[{"id":"p1","name":"Pencil","sku":"P-1","category":"Stationery","price":1000,"cost":500,"stock":5,"reorder":2}],
             "sales":[],"suppliers":[],"purchases":[],"customers":[],"expenses":[],
             "movements":[{"id":"movement-1","productId":"p1","name":"Pencil","sku":"P-1","type":"opening","delta":5,"balance":5,"date":"2026-12-30","reference":"","reason":"Opening stock"}]}
            """);
    }
    private ResultActions save(String token,long revision,JsonNode state) throws Exception {
        ObjectNode request=json.createObjectNode();request.put("revision",revision);request.set("state",state);
        return mvc.perform(put("/api/workspace").header("Authorization",token).contentType("application/json").content(request.toString()));
    }
    private ResultActions operation(String token,long revision,String action,String payload)throws Exception{
        return mvc.perform(post("/api/workspace/operation").header("Authorization",token).contentType("application/json")
        .content("{\"revision\":"+revision+",\"action\":\""+action+"\",\"payload\":"+payload+"}"));
    }
    @Test void corsAllowsOnlyConfiguredFrontend() throws Exception {
        mvc.perform(options("/api/workspace").header("Origin","https://storeflow-ui.example.invalid")
                .header("Access-Control-Request-Method","PUT")
                .header("Access-Control-Request-Headers","authorization,content-type,x-store-id"))
            .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin","https://storeflow-ui.example.invalid"));
        mvc.perform(get("/api/health").header("Origin","https://storeflow-ui.example.invalid"))
            .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin","https://storeflow-ui.example.invalid"));
        mvc.perform(options("/api/workspace").header("Origin","https://untrusted.example.invalid")
                .header("Access-Control-Request-Method","PUT"))
            .andExpect(status().isForbidden());
        mvc.perform(get("/api/workspace").header("Origin","https://storeflow-ui.example.invalid"))
            .andExpect(status().isUnauthorized());
    }
    @Test void accountsAreIsolatedAndRevisionPreventsLostUpdates() throws Exception {
        String a=register("a@example.invalid"), b=register("b@example.invalid");
        mvc.perform(get("/api/workspace")).andExpect(status().isUnauthorized());
        save(a,0,initial()).andExpect(status().isOk()).andExpect(jsonPath("$.revision").value(1));
        mvc.perform(get("/api/workspace").header("Authorization",a)).andExpect(jsonPath("$.state.products[0].name").value("Pencil"));
        mvc.perform(get("/api/workspace").header("Authorization",b)).andExpect(jsonPath("$.state.products.length()").value(0));
        save(a,0,initial()).andExpect(status().isConflict());
        mvc.perform(post("/api/auth/logout").header("Authorization",a)).andExpect(status().isOk());
        mvc.perform(get("/api/workspace").header("Authorization",a)).andExpect(status().isUnauthorized());
    }
    @Test void malformedOrUnreconciledInventoryRejected() throws Exception {
        String a=register("c@example.invalid");
        ObjectNode invalid=initial();((ObjectNode)invalid.path("products").get(0)).put("stock",-1);
        save(a,0,invalid).andExpect(status().isBadRequest());
        ((ObjectNode)invalid.path("products").get(0)).put("stock",6);
        save(a,0,invalid).andExpect(status().isBadRequest());
    }
    @Test void purchaseCalculatesCostAndHistoryCannotBeRewritten() throws Exception {
        String a=register("purchase@example.invalid");ObjectNode state=initial();
        ((ArrayNode)state.path("suppliers")).add(json.readTree("""
            {"id":"s1","name":"Supplier","contact":"","phone":"","email":"","address":"","active":true}
            """));
        save(a,0,state).andExpect(status().isOk());
        String payload="""
            {"id":"purchase1","supplierId":"s1","reference":"INV-001","items":[{"productId":"p1","qty":5,"cost":600}]}
            """;
        String response=operation(a,1,"purchase",payload).andExpect(status().isOk()).andExpect(jsonPath("$.state.products[0].stock").value(10)).andExpect(jsonPath("$.state.products[0].cost").value(550)).andReturn().getResponse().getContentAsString();
        ObjectNode saved=(ObjectNode)json.readTree(response).path("state");((ObjectNode)saved.path("purchases").get(0)).put("supplierName","Changed");
        save(a,2,saved).andExpect(status().isBadRequest());
    }
    @Test void legacyOpeningBalanceMustMatchStoredStock() throws Exception {
        String email="legacy@example.invalid", a=register(email);
        ObjectNode upgrade=initial(),legacy=json.createObjectNode();legacy.put("demo",false);legacy.set("products",upgrade.path("products").deepCopy());legacy.putArray("sales");
        db.update("UPDATE sf_workspaces SET state_json=? WHERE account_id=(SELECT account_id FROM sf_accounts WHERE email=?)",legacy.toString(),email);
        ObjectNode wrong=upgrade.deepCopy();((ObjectNode)wrong.path("products").get(0)).put("stock",4);((ObjectNode)wrong.path("movements").get(0)).put("delta",4).put("balance",4);
        save(a,0,wrong).andExpect(status().isBadRequest());save(a,0,upgrade).andExpect(status().isOk());
    }
    @Test void newSaleRequiresServerOperation() throws Exception {
        String a=register("sale@example.invalid");ObjectNode state=initial();save(a,0,state).andExpect(status().isOk());
        ((ArrayNode)state.path("sales")).add(json.readTree("""
            {"id":"sale1","customer":"Walk-in","date":"2026-12-30","total":2000,
             "items":[{"productId":"p1","name":"Pencil","sku":"P-1","price":1000,"cost":500,"qty":2}]}
            """));
        save(a,1,state).andExpect(status().isBadRequest());
        operation(a,1,"sale","{\"id\":\"sale1\",\"customer\":\"Walk-in\",\"items\":[{\"productId\":\"p1\",\"qty\":2,\"price\":1}]}")
            .andExpect(status().isOk()).andExpect(jsonPath("$.state.products[0].stock").value(3)).andExpect(jsonPath("$.state.sales[0].total").value(2000));
    }
    @Test void discountsFullReturnsAndSessions() throws Exception {
        String a=register("upgrades@example.invalid");
        save(a,0,initial()).andExpect(status().isOk());
        operation(a,1,"sale","""
            {"id":"discount1","customer":"Walk-in","discount":250,"payment":"UPI","items":[{"productId":"p1","qty":2}]}
            """).andExpect(status().isOk()).andExpect(jsonPath("$.state.sales[0].subtotal").value(2000))
            .andExpect(jsonPath("$.state.sales[0].total").value(1750)).andExpect(jsonPath("$.state.products[0].stock").value(3));
        String payload="""
            {"id":"return1","saleId":"discount1","reason":"Unopened goods","restock":true}
            """;
        operation(a,2,"return",payload).andExpect(status().isOk()).andExpect(jsonPath("$.state.products[0].stock").value(5))
            .andExpect(jsonPath("$.state.returns[0].total").value(1750)).andExpect(jsonPath("$.state.sales[0].total").value(1750));
        operation(a,3,"return",payload.replace("return1","return2")).andExpect(status().isBadRequest());
        operation(a,2,"return",payload).andExpect(status().isOk()).andExpect(jsonPath("$.revision").value(3));
        String second=mvc.perform(post("/api/auth/login").contentType("application/json").content("""
            {"email":"upgrades@example.invalid","password":"test-password-123"}
            """)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String other="Bearer "+json.readTree(second).path("token").asText();
        mvc.perform(get("/api/auth/sessions").header("Authorization",a)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
        mvc.perform(post("/api/auth/logout-all").header("Authorization",a)).andExpect(status().isOk());
        mvc.perform(get("/api/workspace").header("Authorization",other)).andExpect(status().isUnauthorized());
    }
    @Test void employeeShiftStartEnd() throws Exception {
        String a=register("shift@example.invalid");
        mvc.perform(post("/api/stores/shifts").header("Authorization",a).contentType("application/json").content("{\"action\":\"start\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.active").value(true));
        mvc.perform(post("/api/stores/shifts").header("Authorization",a).contentType("application/json").content("{\"action\":\"start\"}"))
            .andExpect(status().isBadRequest());
        mvc.perform(post("/api/stores/shifts").header("Authorization",a).contentType("application/json").content("{\"action\":\"end\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.active").value(false));
    }
    @Test void healthAndFrontendAvailable() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ok"));
        mvc.perform(get("/index.html")).andExpect(status().isOk());mvc.perform(get("/operations.js")).andExpect(status().isOk());mvc.perform(get("/advanced.js")).andExpect(status().isOk());
    }
}
