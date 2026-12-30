package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
class AuthService {
    private final JdbcTemplate db;
    private final OtpMailer mail;
    private final Map<String,Attempts> limits=new ConcurrentHashMap<>();
    private static final SecureRandom RANDOM=new SecureRandom();
    private static final String DUMMY_SALT=Passwords.random(16);
    private record Attempts(long start,int count){}
    record Account(String id,String email,String salt,String hash){}
    private record Code(String hash,long expires,long sent,int attempts){}
    AuthService(JdbcTemplate db,OtpMailer mail){this.db=db;this.mail=mail;}
    static long now(){return Instant.now().getEpochSecond();}
    void limit(String key,int max){
        long n=now();
        if(limits.size()>5000)limits.entrySet().removeIf(e->e.getValue().start()<=n-900);
        if(limits.size()>10000)throw new ApiException(429,"Too many requests. Try later.");
        Attempts a=limits.compute(key,(k,o)->o==null||o.start()<=n-900?new Attempts(n,1):new Attempts(o.start(),o.count()+1));
        if(a.count()>max)throw new ApiException(429,"Too many requests. Try again later.");
    }
    private String email(JsonNode data){String e=WorkspaceValidator.str(data,"email",254).trim().toLowerCase(Locale.ROOT);
        if(!e.matches("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$"))throw new ApiException(400,"Enter a valid email.");return e;}
    private String password(JsonNode data){String p=WorkspaceValidator.str(data,"password",72);if(p.length()<12)throw new ApiException(400,"Use at least 12 password characters.");return p;}
    private Account find(String email){return db.query("SELECT account_id,email,salt,password_hash FROM sf_accounts WHERE email=?",(r,i)->new Account(r.getString(1),r.getString(2),r.getString(3),r.getString(4)),email).stream().findFirst().orElse(null);}
    boolean verified(String id){return db.queryForObject("SELECT COUNT(*) FROM sf_verified_accounts WHERE account_id=?",Integer.class,id)>0;}
    private void markVerified(String id){if(!verified(id))db.update("INSERT INTO sf_verified_accounts(account_id,verified_at) VALUES (?,?)",id,now());}
    private String hashCode(String id,String purpose,String code){return Passwords.tokenHash(mail.secret()+"\n"+id+"\n"+purpose+"\n"+code);}
    private Code getCode(String id,String purpose){return db.query("SELECT code_hash,expires_at,sent_at,attempts FROM sf_auth_codes WHERE account_id=? AND purpose=?",(r,i)->new Code(r.getString(1),r.getLong(2),r.getLong(3),r.getInt(4)),id,purpose).stream().findFirst().orElse(null);}
    private Map<String,Object> issue(Account a,String purpose){
        long n=now();Code old=getCode(a.id(),purpose);
        if(old!=null&&old.sent()>n-60)throw new ApiException(429,"Wait 60 seconds before requesting another code.");
        String code=String.format(Locale.ROOT,"%06d",RANDOM.nextInt(1000000)),hash=hashCode(a.id(),purpose,code);
        db.update("DELETE FROM sf_auth_codes WHERE account_id=? AND purpose=?",a.id(),purpose);
        db.update("INSERT INTO sf_auth_codes(account_id,purpose,code_hash,expires_at,sent_at,attempts) VALUES (?,?,?,?,?,0)",a.id(),purpose,hash,n+600,n);
        mail.send(a.email(),code,purpose);
        return mail.local()?Map.of("requiresVerification",true,"expiresIn",600,"developmentCode",code):Map.of("requiresVerification",true,"expiresIn",600);
    }
    private void consume(Account a,String purpose,String code){
        if(a==null||!code.matches("[0-9]{6}"))throw new ApiException(400,"Invalid or expired verification code.");
        Code c=getCode(a.id(),purpose);
        if(c==null||c.expires()<=now()||c.attempts()>=5)throw new ApiException(400,"Invalid or expired verification code.");
        if(!Passwords.equal(c.hash(),hashCode(a.id(),purpose,code))){
            db.update("UPDATE sf_auth_codes SET attempts=attempts+1 WHERE account_id=? AND purpose=? AND code_hash=? AND attempts<5",a.id(),purpose,c.hash());
            throw new ApiException(400,"Invalid or expired verification code.");
        }
        if(db.update("DELETE FROM sf_auth_codes WHERE account_id=? AND purpose=? AND code_hash=? AND expires_at>? AND attempts<5",a.id(),purpose,c.hash(),now())!=1)throw new ApiException(400,"Invalid or expired verification code.");
    }
    @Transactional public Map<String,Object> register(JsonNode data,String ip){
        limit("register:"+ip,15);
        String e=email(data),p=password(data),id=UUID.randomUUID().toString(),salt=Passwords.random(16);
        try{
            db.update("INSERT INTO sf_accounts(account_id,email,salt,password_hash) VALUES (?,?,?,?)",id,e,salt,Passwords.passwordHash(p,salt));
            db.update("INSERT INTO sf_workspaces(account_id,revision,state_json) VALUES (?,0,?)",id,WorkspaceValidator.EMPTY);
        }catch(DataIntegrityViolationException ex){throw new ApiException(409,"Unable to create this account. Try signing in or requesting verification.");}
        Account a=find(e);
        if(mail.autoVerify()){markVerified(id);return session(id);}
        return issue(a,"verify");
    }
    public Map<String,Object> login(JsonNode data,String ip){
        String e=email(data),p=password(data);limit("login:"+ip,30);limit("login:"+e,15);
        Account a=find(e);String hash=Passwords.passwordHash(p,a==null?DUMMY_SALT:a.salt());
        if(a==null||!Passwords.equal(hash,a.hash()))throw new ApiException(401,"Invalid email or password.");
        if(!verified(a.id()))return Map.of("requiresVerification",true);
        return session(a.id());
    }
    @Transactional public Map<String,Object> resend(JsonNode data,String ip,String purpose){
        String e=email(data);limit(purpose+":"+ip,20);limit(purpose+":"+e,5);
        Account a=find(e);
        if(a==null||(purpose.equals("verify")&&verified(a.id()))||(purpose.equals("reset")&&!verified(a.id())))return Map.of("message","If this account is eligible, a code has been sent.");
        try{Map<String,Object> result=issue(a,purpose);return mail.local()?result:Map.of("message","If this account is eligible, a code has been sent.");}catch(ApiException ex){if(ex.status==429)return Map.of("message","If this account is eligible, a code has been sent.");throw ex;}
    }
    @Transactional(noRollbackFor=ApiException.class) public Map<String,Object> verify(JsonNode data,String ip){
        String e=email(data);limit("attempt-verify:"+ip,30);limit("attempt-verify:"+e,15);
        Account a=find(e);consume(a,"verify",WorkspaceValidator.str(data,"code",6));markVerified(a.id());return session(a.id());
    }
    @Transactional(noRollbackFor=ApiException.class) public Map<String,Object> reset(JsonNode data,String ip){
        String e=email(data),p=password(data);limit("attempt-reset:"+ip,30);limit("attempt-reset:"+e,15);
        Account a=find(e);consume(a,"reset",WorkspaceValidator.str(data,"code",6));String salt=Passwords.random(16);
        db.update("UPDATE sf_accounts SET salt=?,password_hash=? WHERE account_id=?",salt,Passwords.passwordHash(p,salt),a.id());
        db.update("DELETE FROM sf_sessions WHERE account_id=?",a.id());return Map.of("status","ok");
    }
    private Map<String,Object> session(String id){
        long n=now();db.update("DELETE FROM sf_sessions WHERE expires_at<=?",n);String token=Passwords.random(32);
        db.update("INSERT INTO sf_sessions(token_hash,account_id,expires_at) VALUES (?,?,?)",Passwords.tokenHash(token),id,n+86400);return Map.of("token",token);
    }
    private String token(String header){if(header==null||!header.matches("Bearer [0-9a-f]{64}"))throw new ApiException(401,"Sign in required.");return Passwords.tokenHash(header.substring(7));}
    String account(String header){
        List<String> rows=db.query("SELECT s.account_id FROM sf_sessions s JOIN sf_verified_accounts v ON v.account_id=s.account_id WHERE s.token_hash=? AND s.expires_at>?",(r,i)->r.getString(1),token(header),now());
        if(rows.isEmpty())throw new ApiException(401,"Session expired. Sign in again.");return rows.get(0);}
    Map<String,Object> profile(String header){
        String id=account(header);
        return Map.of("email",db.queryForObject("SELECT email FROM sf_accounts WHERE account_id=?",String.class,id));
    }
    List<Map<String,Object>> sessions(String header){
        String id=account(header),current=token(header);
        return db.query("SELECT token_hash,expires_at FROM sf_sessions WHERE account_id=? AND expires_at>? ORDER BY expires_at DESC",
            (r,i)->Map.<String,Object>of("id",Passwords.tokenHash("session-id:"+r.getString(1)),"current",r.getString(1).equals(current),"expiresAt",r.getLong(2)),id,now());
    }
    void revokeSession(String header,String sessionId){
        String id=account(header),current=token(header);
        for(String hash:db.query("SELECT token_hash FROM sf_sessions WHERE account_id=?",(r,i)->r.getString(1),id)){
            if(Passwords.tokenHash("session-id:"+hash).equals(sessionId)&&!hash.equals(current))db.update("DELETE FROM sf_sessions WHERE account_id=? AND token_hash=?",id,hash);
        }
    }
    void logoutAll(String header){db.update("DELETE FROM sf_sessions WHERE account_id=?",account(header));}
    void logout(String header){db.update("DELETE FROM sf_sessions WHERE token_hash=?",token(header));}
}
