FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY backend/pom.xml backend/pom.xml
COPY frontend frontend
COPY licenses licenses
COPY backend/src backend/src
RUN mvn -B -f backend/pom.xml clean verify

FROM eclipse-temurin:21-jre
WORKDIR /app
RUN groupadd --system storeflow && useradd --system --gid storeflow storeflow \
    && mkdir -p /app/data && chown storeflow:storeflow /app/data
COPY --from=build /app/backend/target/storeflow-1.0.0.jar /app/storeflow.jar
USER storeflow
EXPOSE 8080
CMD ["java","-XX:MaxRAMPercentage=60.0","-XX:+ExitOnOutOfMemoryError","-jar","/app/storeflow.jar"]
