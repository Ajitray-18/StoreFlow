package com.storeflow;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import java.net.URI;

/** Allow only the project's explicitly configured static frontend, not arbitrary sites. */
@Configuration
class FrontendCors implements WebMvcConfigurer {
    private final String origin;
    FrontendCors(@Value("${storeflow.frontend.origin:}") String origin) {
        this.origin=origin.strip();
        if(!this.origin.isEmpty()){
            URI uri=URI.create(this.origin);
            boolean local="http".equals(uri.getScheme())&&("localhost".equals(uri.getHost())||"127.0.0.1".equals(uri.getHost()));
            if((!"https".equals(uri.getScheme())&&!local)||uri.getHost()==null||uri.getRawUserInfo()!=null||
                    !uri.getRawPath().isEmpty()||uri.getRawQuery()!=null||uri.getRawFragment()!=null)
                throw new IllegalArgumentException("FRONTEND_ORIGIN must be an exact origin.");
        }
    }
    @Override public void addCorsMappings(CorsRegistry registry) {
        if(!origin.isEmpty())registry.addMapping("/api/**").allowedOrigins(origin)
            .allowedMethods("GET","POST","PUT","DELETE","OPTIONS")
            .allowedHeaders("Content-Type","Authorization","X-Store-Id")
            .allowCredentials(false).maxAge(600);
    }
}
