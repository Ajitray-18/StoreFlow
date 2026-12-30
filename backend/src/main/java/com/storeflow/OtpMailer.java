package com.storeflow;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

@Component
class OtpMailer {
    private static final URI EMAIL_API=URI.create("https://api.brevo.com/v3/smtp/email");
    private final ObjectProvider<JavaMailSender> sender;
    private final String mode, from, secret, apiKey, scriptUrl, scriptSecret;
    private final boolean autoVerify;
    private final Environment environment;
    private final ObjectMapper json;
    private final HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();

    OtpMailer(ObjectProvider<JavaMailSender> sender, Environment environment, ObjectMapper json,
              @Value("${storeflow.auth.mode:local}") String mode,
              @Value("${storeflow.auth.sender:}") String from,
              @Value("${storeflow.auth.otp-secret}") String secret,
              @Value("${storeflow.auth.email-api-key:}") String apiKey,
              @Value("${storeflow.auth.mail-script-url:}") String scriptUrl,
              @Value("${storeflow.auth.mail-script-secret:}") String scriptSecret,
              @Value("${storeflow.auth.test-auto-verify:false}") boolean autoVerify) {
        this.sender=sender;this.environment=environment;this.json=json;this.mode=mode;this.from=from;
        this.secret=secret;this.apiKey=apiKey;this.scriptUrl=scriptUrl;this.scriptSecret=scriptSecret;this.autoVerify=autoVerify;
    }
    @PostConstruct void check(){
        boolean prod=Arrays.asList(environment.getActiveProfiles()).contains("prod");
        if(!List.of("local","https","smtp","google-script").contains(mode))
            throw new IllegalStateException("Invalid email mode.");
        if(prod&&(local()||autoVerify||secret.length()<32||from.isBlank()||
                (mode.equals("https")&&apiKey.isBlank())||
                (mode.equals("google-script")&&(!GoogleMailRelay.validUrl(scriptUrl)||!GoogleMailRelay.validSecret(scriptSecret)||!GoogleMailRelay.validSender(from)))||(mode.equals("smtp")&&sender.getIfAvailable()==null)))
            throw new IllegalStateException("Production requires configured email delivery and a strong OTP secret; development verification must be disabled.");
    }
    boolean local(){return mode.equals("local");}
    boolean autoVerify(){return autoVerify&&local()&&Arrays.asList(environment.getActiveProfiles()).contains("test");}
    String secret(){return secret;}

    // Render free instances require HTTPS instead of outbound SMTP.
    static void sendHttps(HttpClient client,ObjectMapper json,URI url,String key,String from,String email,String subject,String body){
        try {
            String payload=json.writeValueAsString(Map.of("sender",Map.of("email",from,"name","StoreFlow"),
                "to",List.of(Map.of("email",email)),"subject",subject,"textContent",body));
            HttpRequest request=HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(12))
                .header("api-key",key).header("Content-Type","application/json")
                .header("Accept","application/json").POST(HttpRequest.BodyPublishers.ofString(payload)).build();
            HttpResponse<Void> response=client.send(request,HttpResponse.BodyHandlers.discarding());
            if(response.statusCode()<200||response.statusCode()>=300)throw new ApiException(503,"Email delivery is temporarily unavailable. Try again later.");
        } catch(InterruptedException ex){
            Thread.currentThread().interrupt();throw new ApiException(503,"Email delivery is temporarily unavailable. Try again later.");
        } catch(ApiException ex){throw ex;}
          catch(Exception ex){throw new ApiException(503,"Email delivery is temporarily unavailable. Try again later.");}
    }
    void send(String email,String code,String purpose){
        if(local())return;
        String subject=purpose.equals("reset")?"StoreFlow password recovery":"Verify your StoreFlow account";
        String body="Your StoreFlow verification code is "+code+". It expires in 10 minutes. If you did not request this, ignore this email.";
        if(mode.equals("google-script")){GoogleMailRelay.send(client,json,scriptUrl,scriptSecret,from,email,code,purpose);return;}
        if(mode.equals("https")){sendHttps(client,json,EMAIL_API,apiKey,from,email,subject,body);return;}
        JavaMailSender mail=sender.getIfAvailable();
        if(mail==null)throw new ApiException(503,"Email service is not configured.");
        SimpleMailMessage msg=new SimpleMailMessage();
        msg.setFrom(from);msg.setTo(email);msg.setSubject(subject);msg.setText(body);
        try{mail.send(msg);}catch(Exception ex){throw new ApiException(503,"Email delivery is temporarily unavailable. Try again later.");}
    }
}
