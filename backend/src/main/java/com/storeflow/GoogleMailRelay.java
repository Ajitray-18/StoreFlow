package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import javax.crypto.Mac;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;

/** Narrow, signed HTTPS transport for a project-owned Apps Script MailApp relay. */
final class GoogleMailRelay {
    private static final Logger LOG = LoggerFactory.getLogger(GoogleMailRelay.class);
    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final String UNAVAILABLE = "Email delivery is temporarily unavailable. Try again later.";
    private GoogleMailRelay(){}

    static boolean validUrl(String value) {
        try {
            URI uri = URI.create(value);
            return "https".equals(uri.getScheme()) && "script.google.com".equals(uri.getHost())
                && uri.getPort()==-1 && uri.getUserInfo()==null && uri.getRawQuery()==null
                && uri.getFragment()==null && uri.getPath().matches("/macros/s/[A-Za-z0-9_-]+/exec");
        } catch(Exception ex){return false;}
    }
    static boolean validSecret(String value){return value!=null && value.matches("[a-fA-F0-9]{64}");}
    static boolean validSender(String value){return value!=null && value.matches("(?i)^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@gmail\\.com$");}

    static String envelope(ObjectMapper json,String secret,String from,String recipient,String code,String purpose,
                           long timestamp,String nonce) throws Exception {
        if(!validSecret(secret)||!validSender(from)||!code.matches("[0-9]{6}")||
            !("verify".equals(purpose)||"reset".equals(purpose))) throw new IllegalArgumentException("Invalid relay request");
        String payload=B64.encodeToString(json.writeValueAsBytes(Map.of(
            "v",1,"ts",timestamp,"nonce",nonce,"sender",from,"recipient",recipient,"code",code,"purpose",purpose)));
        Mac mac=Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
        String signature=B64.encodeToString(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        return json.writeValueAsString(Map.of("payload",payload,"signature",signature));
    }

    // Diagnostic messages contain only fixed reason categories and HTTP status codes.
    // Never log response bodies, exception messages, URLs, addresses, signatures, or OTPs.
    private static ApiException unavailable(String reason) {
        LOG.warn("StoreFlow Gmail relay: {}",reason);
        return new ApiException(503,UNAVAILABLE);
    }

    static void send(HttpClient client,ObjectMapper json,String url,String key,String from,String recipient,String code,String purpose){
        if(!validUrl(url))throw unavailable("invalid deployment URL");
        String stage="signing request";
        try{
            String body=envelope(json,key,from,recipient,code,purpose,Instant.now().getEpochSecond(),UUID.randomUUID().toString());
            HttpRequest post=HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(25))
                .header("Content-Type","application/json").header("Accept","application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
            stage="sending signed request";
            HttpResponse<String> response=client.send(post,HttpResponse.BodyHandlers.ofString());
            // ContentService returns a one-time content URL. Never forward the OTP or signature there.
            if(response.statusCode()==302||response.statusCode()==303){
                stage="validating Google content redirect";
                URI redirect=URI.create(response.headers().firstValue("Location").orElseThrow());
                if(!"https".equals(redirect.getScheme())||!"script.googleusercontent.com".equals(redirect.getHost())
                    ||redirect.getUserInfo()!=null||redirect.getPort()!=-1)throw unavailable("unexpected redirect; check web-app access");
                stage="retrieving Google content response";
                response=client.send(HttpRequest.newBuilder(redirect).timeout(Duration.ofSeconds(12))
                    .header("Accept","application/json").GET().build(),HttpResponse.BodyHandlers.ofString());
            }
            if(response.statusCode()!=200)throw unavailable("Google endpoint returned HTTP "+response.statusCode());
            if(response.body().length()>2048)throw unavailable("unexpected Google response; check deployment access and authorization");
            stage="parsing relay response";
            JsonNode result=json.readTree(response.body());
            if(result==null||!result.path("ok").isBoolean())throw unavailable("invalid relay response");
            if(!result.path("ok").asBoolean())throw unavailable("relay rejected request or could not send; check script properties, owner authorization and quotas");
        }catch(InterruptedException ex){Thread.currentThread().interrupt();throw unavailable("request interrupted");}
         catch(ApiException ex){throw ex;}
         catch(Exception ex){throw unavailable("failure while "+stage+" ("+ex.getClass().getSimpleName()+")");}
    }
}
