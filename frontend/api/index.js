"use strict";
const {createHandler}=require("../serverless/handler.cjs");
const {database}=require("../serverless/db.cjs");
module.exports=createHandler({getDb:()=>database()});
