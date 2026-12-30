package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import javax.crypto.Mac;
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

    static void send(HttpClient client,ObjectMapper json,String url,String key,String from,String recipient,String code,String purpose){
        if(!validUrl(url))throw new ApiException(503,UNAVAILABLE);
        try{
            String body=envelope(json,key,from,recipient,code,purpose,Instant.now().getEpochSecond(),UUID.randomUUID().toString());
            HttpRequest post=HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(25))
                .header("Content-Type","application/json").header("Accept","application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
            HttpResponse<String> response=client.send(post,HttpResponse.BodyHandlers.ofString());
            // ContentService returns a one-time content URL. Never forward the OTP or signature there.
            if(response.statusCode()==302||response.statusCode()==303){
                URI redirect=URI.create(response.headers().firstValue("Location").orElseThrow());
                if(!"https".equals(redirect.getScheme())||!"script.googleusercontent.com".equals(redirect.getHost())
                    ||redirect.getUserInfo()!=null||redirect.getPort()!=-1)throw new ApiException(503,UNAVAILABLE);
                response=client.send(HttpRequest.newBuilder(redirect).timeout(Duration.ofSeconds(12))
                    .header("Accept","application/json").GET().build(),HttpResponse.BodyHandlers.ofString());
            }
            if(response.statusCode()!=200||response.body().length()>2048)throw new ApiException(503,UNAVAILABLE);
            JsonNode result=json.readTree(response.body());
            if(!result.path("ok").isBoolean()||!result.path("ok").asBoolean())throw new ApiException(503,UNAVAILABLE);
        }catch(InterruptedException ex){Thread.currentThread().interrupt();throw new ApiException(503,UNAVAILABLE);}
         catch(ApiException ex){throw ex;}
         catch(Exception ex){throw new ApiException(503,UNAVAILABLE);}
    }
}
