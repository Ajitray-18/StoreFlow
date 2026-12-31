"use strict";
const {ApiError}=require("./validator.cjs");
function config(env){
 if(!env.DB_URL||!env.DB_USER||!env.DB_PASSWORD)throw new ApiError(503,"The database is not configured.");
 let u;try{u=new URL(env.DB_URL.replace(/^jdbc:/,""))}catch{throw new ApiError(503,"The database is not configured.")}
 const db=decodeURIComponent(u.pathname.replace(/^\//,""));
 if(u.protocol!=="mysql:"||!u.hostname||!db||u.username||u.password||u.hash||!/^\w+$/.test(db)||u.searchParams.get("sslMode")!=="VERIFY_IDENTITY")throw new ApiError(503,"A TLS-verified database configuration is required.");
 return {host:u.hostname,port:Number(u.port||3306),database:db,user:env.DB_USER,password:env.DB_PASSWORD,ssl:{rejectUnauthorized:true,verifyIdentity:true,...(env.DB_CA?{ca:env.DB_CA}:{})},connectionLimit:3,waitForConnections:true,queueLimit:20,connectTimeout:8000,enableKeepAlive:true,supportBigNumbers:true,bigNumberStrings:false,multipleStatements:false}
}
let pool;
function wrap(c){return {async rows(sql,p=[]){const [r]=await c.query({sql,timeout:12000},p);return r},async run(sql,p=[]){const [r]=await c.query({sql,timeout:12000},p);return r.affectedRows}}}
function database(env=process.env){
 if(!pool){const options=config(env);pool=require("mysql2/promise").createPool(options)}
 return {...wrap(pool),async transaction(fn){const c=await pool.getConnection();try{await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");await c.beginTransaction();const result=await fn(wrap(c));await c.commit();return result}catch(e){try{await c.rollback()}catch{}throw e}finally{c.release()}}}
}
module.exports={database,config};
