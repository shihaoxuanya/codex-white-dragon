// Check camera registration, ongoing motion, and the splice on original pixels.
'use strict';
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const dep=path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,dep]}));
const scratch=path.join(__dirname,'output/playwright');
fs.mkdirSync(scratch,{recursive:true});process.chdir(scratch);
(async()=>{
  const browser=await chromium.launch({headless:true,args:['--allow-file-access-from-files']});
  try{
    const page=await browser.newPage({viewport:{width:2160,height:1080}});
    page.on('pageerror',e=>{throw e});
    await page.goto(pathToFileURL(path.resolve(__dirname,'../../animation.html')).href+'?render=1');
    await page.evaluate(async()=>{
      await window.filmReady;
      const ctx=document.querySelector('#frame').getContext('2d');
      window.sample=(t,left=120)=>{
        window.renderAt(t);
        return ctx.getImageData(left,0,1920,1080).data;
      };
      window.diff=(a,b,face=false)=>{
        let d=0,n=0,peak=0;
        for(let y=face?242:0;y<(face?472:1080);y+=2)for(let x=face?1250:0;x<(face?1500:1920);x+=2){
          for(let k=(y*1920+x)*4,j=k;j<k+3;j++){
            const delta=Math.abs(a[j]-b[j]);peak=Math.max(peak,delta);d+=delta;n++;
          }
        }
        return {mad:d/n,peak};
      };
      window.first=sample(17.6);
    });
    const tests=await page.evaluate(()=>{
      const next=sample(17.6+1/60),last=sample(29.6-1/60);
      return {closure:diff(first,sample(29.6)),before:diff(first,last),after:diff(first,next),
        moving:diff(first,sample(18.6),true),blink:diff(sample(20.49),sample(20.73),true),
        long:diff(first,sample(17.6+12*400))};
    });
    await page.setViewportSize({width:1920,height:1080});
    await page.waitForFunction(()=>document.getElementById('frame').width===1920);
    tests.standard=await page.evaluate(()=>diff(first,sample(17.6,0)));
    console.log(JSON.stringify(tests,null,2));
    for(const k of ['closure','long','standard'])assert.ok(tests[k].mad<.05,k);
    assert.ok(tests.moving.mad>2 && tests.blink.mad>4);
    assert.ok(tests.before.mad>.05&&Math.abs(tests.after.mad-tests.before.mad)<.35);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
