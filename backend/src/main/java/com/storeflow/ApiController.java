package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestController
@RequestMapping("/api")
class ApiController {
    private final StoreService service;private final AuthService auth;private final ObjectMapper json;
    ApiController(StoreService service,AuthService auth,ObjectMapper json){this.service=service;this.auth=auth;this.json=json;}
    private JsonNode parse(String body){
        if(body.length()>2_010_000)throw new ApiException(413,"Request is too large.");
        try{JsonNode n=json.readTree(body);if(n==null||!n.isObject())throw new ApiException(400,"Expected a JSON object.");return n;}
        catch(ApiException ex){throw ex;}catch(Exception ex){throw new ApiException(400,"Invalid JSON.");}
    }
    private String token(HttpServletRequest r){return r.getHeader("Authorization");}
    private String store(HttpServletRequest r){return r.getHeader("X-Store-Id");}
    @GetMapping("/health") Map<String,String> health(){service.health();return Map.of("status","ok");}
    @PostMapping("/auth/register") ResponseEntity<?> register(@RequestBody String body,HttpServletRequest r){return ResponseEntity.status(201).body(auth.register(parse(body),r.getRemoteAddr()));}
    @PostMapping("/auth/login") Object login(@RequestBody String body,HttpServletRequest r){return auth.login(parse(body),r.getRemoteAddr());}
    @PostMapping("/auth/verify") Object verify(@RequestBody String body,HttpServletRequest r){return auth.verify(parse(body),r.getRemoteAddr());}
    @PostMapping("/auth/resend") Object resend(@RequestBody String body,HttpServletRequest r){return auth.resend(parse(body),r.getRemoteAddr(),"verify");}
    @PostMapping("/auth/forgot") Object forgot(@RequestBody String body,HttpServletRequest r){return auth.resend(parse(body),r.getRemoteAddr(),"reset");}
    @PostMapping("/auth/reset") Object reset(@RequestBody String body,HttpServletRequest r){return auth.reset(parse(body),r.getRemoteAddr());}
    @PostMapping("/auth/logout") Object logout(HttpServletRequest r){auth.logout(token(r));return Map.of("status","ok");}
    @GetMapping("/auth/profile") Object profile(HttpServletRequest r){return auth.profile(token(r));}
    @GetMapping("/auth/sessions") Object sessions(HttpServletRequest r){return auth.sessions(token(r));}
    @DeleteMapping("/auth/sessions/{id}") Object revokeSession(@PathVariable("id") String id,HttpServletRequest r){auth.revokeSession(token(r),id);return Map.of("status","ok");}
    @PostMapping("/auth/logout-all") Object logoutAll(HttpServletRequest r){auth.logoutAll(token(r));return Map.of("status","ok");}
    @GetMapping("/workspace") Object workspace(HttpServletRequest r){return service.read(token(r),store(r));}
    @PutMapping("/workspace") Object update(@RequestBody String body,HttpServletRequest r){return service.update(token(r),store(r),parse(body));}
    @PostMapping("/workspace/operation") Object operation(@RequestBody String body,HttpServletRequest r){return service.operation(token(r),store(r),parse(body));}
    @PostMapping("/workspace/restore") Object restore(@RequestBody String body,HttpServletRequest r){return service.restore(token(r),store(r),parse(body));}
    @GetMapping("/stores") Object stores(HttpServletRequest r){return service.stores(token(r));}
    @PostMapping("/stores") Object createStore(@RequestBody String body,HttpServletRequest r){return service.createStore(token(r),parse(body));}
    @PutMapping("/stores/name") Object rename(@RequestBody String body,HttpServletRequest r){return service.rename(token(r),store(r),parse(body));}
    @GetMapping("/stores/members") Object members(HttpServletRequest r){return service.members(token(r),store(r));}
    @PostMapping("/stores/members") Object member(@RequestBody String body,HttpServletRequest r){return service.member(token(r),store(r),parse(body));}
    @DeleteMapping("/stores/members/{id}") Object remove(@PathVariable("id") String id,HttpServletRequest r){return service.removeMember(token(r),store(r),id);}
    @GetMapping("/stores/shifts") Object shifts(HttpServletRequest r){return service.shifts(token(r),store(r));}
    @PostMapping("/stores/shifts") Object shift(@RequestBody String body,HttpServletRequest r){return service.shift(token(r),store(r),parse(body));}
    @GetMapping("/stores/audit") Object audit(HttpServletRequest r){return service.auditLog(token(r),store(r));}
    @ExceptionHandler(ApiException.class) ResponseEntity<?> error(ApiException ex){return ResponseEntity.status(ex.status).body(Map.of("error",ex.getMessage()));}
}
