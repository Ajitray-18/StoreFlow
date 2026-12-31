const {chromium}=require("playwright");
const assert=require("node:assert/strict");
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:["--no-sandbox"]});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:"block"});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const base=process.env.STATIC_TEST_URL||"http://127.0.0.1:8767";
 const backend="http://127.0.0.1:18766";
 let checks=0,registrations=0;let release;
 const gate=new Promise(resolve=>release=resolve);
 await page.route(backend+"/api/**",async route=>{
  const req=route.request(),url=new URL(req.url());
  const headers={"access-control-allow-origin":base,"access-control-allow-headers":"content-type,authorization,x-store-id","access-control-allow-methods":"GET,POST,PUT,DELETE,OPTIONS"};
  if(req.method()==="OPTIONS")return route.fulfill({status:204,headers});
  if(url.pathname==="/api/health"){
   checks++;await gate;return route.fulfill({status:200,headers,json:{status:"ok"}});
  }
  if(url.pathname==="/api/auth/register"){
   registrations++;assert.equal(req.postDataJSON().confirmPassword,undefined);
   return route.fulfill({status:201,headers,json:{requiresVerification:true}});
  }
  return route.fulfill({status:404,headers,json:{error:"unexpected mock endpoint"}});
 });
 await page.goto(base);
 await page.getByRole("heading",{name:"Sign in to StoreFlow"}).waitFor();
 assert.equal(await page.locator(".auth-brand .brandmark svg.sf-icon").count(),1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,"mobile auth form fits viewport");
 await page.locator("#authConnection").getByText("Starting the store service.",{exact:false}).waitFor();
 await page.getByRole("button",{name:"Create account",exact:true}).click();
 await page.getByRole("heading",{name:"Create your StoreFlow account"}).waitFor();
 await page.getByLabel("Email",{exact:true}).fill("static@example.invalid");
 await page.getByLabel("Password",{exact:true}).fill("StaticTest-1234");
 await page.getByLabel("Confirm password",{exact:true}).fill("Different-1234");
 await page.getByRole("button",{name:"Create account",exact:true}).click();
 await page.getByText("Passwords do not match.",{exact:true}).waitFor();
 assert.equal(registrations,0);
 await page.getByLabel("Confirm password",{exact:true}).fill("StaticTest-1234");
 await page.getByRole("button",{name:"Create account",exact:true}).click();
 await page.getByRole("button",{name:"Creating account…",exact:true}).waitFor();
 assert.equal(registrations,0,"registration must wait for the API to wake");
 release();
 await page.getByRole("heading",{name:"Verify your email"}).waitFor();
 assert.equal(registrations,1);assert.ok(checks>=1);assert.deepEqual(errors,[]);
 console.log("PASS static mobile frontend loads before backend, separate registration, confirmation validation, one deferred request, OTP view");
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
