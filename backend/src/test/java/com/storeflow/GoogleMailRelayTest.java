package com.storeflow;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import static org.junit.jupiter.api.Assertions.*;

class GoogleMailRelayTest {
    private static final String SECRET="0123456789abcdef".repeat(4);
    @Test void signsExactEncodedPayload() throws Exception {
        ObjectMapper json=new ObjectMapper();
        JsonNode env=json.readTree(GoogleMailRelay.envelope(json,SECRET,"project@gmail.com","test@example.invalid","123456","verify",1234,"12345678-1234-1234-1234-123456789012"));
        String payload=env.path("payload").asText();
        Mac mac=Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
        assertEquals(Base64.getUrlEncoder().withoutPadding().encodeToString(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8))),env.path("signature").asText());
        JsonNode req=json.readTree(Base64.getUrlDecoder().decode(payload));
        assertEquals("project@gmail.com",req.path("sender").asText());assertEquals("test@example.invalid",req.path("recipient").asText());
        assertEquals("123456",req.path("code").asText());assertEquals("verify",req.path("purpose").asText());assertEquals(1234,req.path("ts").asLong());
        assertFalse(env.toString().contains(SECRET));
    }
    @Test void rejectsUnsafeConfiguration() {
        assertTrue(GoogleMailRelay.validUrl("https://script.google.com/macros/s/Abc_123/exec"));
        for(String url:new String[]{"http://script.google.com/macros/s/x/exec","https://script.google.com.evil.test/macros/s/x/exec","https://script.google.com/macros/s/x/dev","https://script.google.com/macros/s/x/exec?secret=x","https://script.google.com:444/macros/s/x/exec"})
            assertFalse(GoogleMailRelay.validUrl(url),url);
        assertTrue(GoogleMailRelay.validSecret(SECRET));assertFalse(GoogleMailRelay.validSecret("short"));
        assertTrue(GoogleMailRelay.validSender("project@gmail.com"));assertFalse(GoogleMailRelay.validSender("project@example.invalid"));
    }
}
