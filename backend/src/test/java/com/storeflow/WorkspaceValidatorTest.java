package com.storeflow;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class WorkspaceValidatorTest {
    private JsonNode fixtures() throws Exception {
        try(var stream=getClass().getResourceAsStream("/validator-fixtures.json")){
            return new ObjectMapper().readTree(stream);
        }
    }
    @Test void frontendGeneratedWorkspacesAndTransitionsAreValid() throws Exception {
        JsonNode f=fixtures();
        String[] steps={"empty","original","supplied","purchased","sold","adjusted","deleted"};
        for(int i=0;i<steps.length;i++){
            JsonNode current=f.path(steps[i]);assertDoesNotThrow(()->WorkspaceValidator.validate(current));
            if(i>0){JsonNode previous=f.path(steps[i-1]);assertDoesNotThrow(()->WorkspaceValidator.validateTransition(previous,current));}
        }
        assertDoesNotThrow(()->WorkspaceValidator.validate(f.path("upgraded")));
        assertDoesNotThrow(()->WorkspaceValidator.validateTransition(f.path("legacy"),f.path("upgraded")));
    }
    @Test void inconsistentRecordsAndHistoryRewritesAreRejected() throws Exception {
        JsonNode f=fixtures();
        ObjectNode wrong=f.path("upgraded").deepCopy();
        ((ObjectNode)wrong.path("products").get(0)).put("stock",11);
        ((ObjectNode)wrong.path("movements").get(0)).put("delta",11).put("balance",11);
        assertThrows(ApiException.class,()->WorkspaceValidator.validateTransition(f.path("legacy"),wrong));
        ObjectNode bad=f.path("purchased").deepCopy();
        ((ObjectNode)bad.path("products").get(0)).put("stock",99);
        assertThrows(ApiException.class,()->WorkspaceValidator.validate(bad));
        ObjectNode tampered=f.path("sold").deepCopy();
        ((ObjectNode)tampered.path("purchases").get(0)).put("supplierName","Changed history");
        assertThrows(ApiException.class,()->WorkspaceValidator.validateTransition(f.path("purchased"),tampered));
        ObjectNode missingSale=f.path("purchased").deepCopy();missingSale.set("sales",f.path("sold").path("sales"));
        assertThrows(ApiException.class,()->WorkspaceValidator.validateTransition(f.path("purchased"),missingSale));
        ObjectNode tamperedMove=f.path("sold").deepCopy();
        ((ObjectNode)tamperedMove.path("movements").get(1)).put("reason","altered movement");
        assertThrows(ApiException.class,()->WorkspaceValidator.validateTransition(f.path("purchased"),tamperedMove));
    }
}
