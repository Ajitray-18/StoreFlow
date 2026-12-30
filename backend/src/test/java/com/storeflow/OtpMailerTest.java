package com.storeflow;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.jupiter.api.Assertions.*;

class OtpMailerTest {
    @Test void sendsTransactionalJsonOverHttpTransport() throws Exception {
        ObjectMapper json=new ObjectMapper();
        AtomicReference<JsonNode> received=new AtomicReference<>();
        AtomicReference<String> header=new AtomicReference<>();
        AtomicReference<String> method=new AtomicReference<>();
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/test",exchange->{
            try {
                header.set(exchange.getRequestHeaders().getFirst("api-key"));
                method.set(exchange.getRequestMethod());
                received.set(json.readTree(exchange.getRequestBody()));
                exchange.sendResponseHeaders(201,-1);
            } finally{exchange.close();}
        });
        server.start();
        try {
            OtpMailer.sendHttps(HttpClient.newHttpClient(),json,URI.create("http://127.0.0.1:"+server.getAddress().getPort()+"/test"),
                "test-key","sender@example.invalid","recipient@example.invalid","Verify","Your code is 123456.");
            assertEquals("POST",method.get());
            assertEquals("test-key",header.get());
            assertEquals("sender@example.invalid",received.get().path("sender").path("email").asText());
            assertEquals("recipient@example.invalid",received.get().path("to").get(0).path("email").asText());
            assertEquals("Verify",received.get().path("subject").asText());
            assertEquals("Your code is 123456.",received.get().path("textContent").asText());
        } finally{server.stop(0);}
    }
    @Test void providerFailureIsSafeAndNotReportedAsSuccess() throws Exception {
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/test",exchange->{exchange.sendResponseHeaders(429,-1);exchange.close();});
        server.start();
        try {
            ApiException failure=assertThrows(ApiException.class,()->OtpMailer.sendHttps(HttpClient.newHttpClient(),new ObjectMapper(),
                URI.create("http://127.0.0.1:"+server.getAddress().getPort()+"/test"),"test-key","sender@example.invalid","recipient@example.invalid","Verify","code"));
            assertEquals(503,failure.status);
        } finally{server.stop(0);}
    }
}
