// node tools/launcher/browser.cjs [path/to/animation.html] [--quick]
// Runs without a server, system-wide changes, an installer, or an actual Codex window.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const home = os.homedir();
const deps = path.join(home, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node');
const {chromium} = require(require.resolve('playwright', {paths: [__dirname, deps]}));
const sharp = require(require.resolve('sharp', {paths: [__dirname, deps]}));
const quick=process.argv.includes('--quick');
const source = path.resolve(process.argv.slice(2).find(s=>s!=='--quick') || path.join(__dirname, '../../animation.html'));
const duration=17.60, expectedFrames=1056;
const launcher=path.join(path.dirname(source),'launcher.ps1');
const stallLimitMs=1000*Number((fs.existsSync(launcher) &&
  fs.readFileSync(launcher,'utf8').match(/^\s*\$playbackStalled\s*=.*?AddSeconds\((\d+)\)/m)?.[1])||22);
const url = pathToFileURL(source).href;
const moviePath = path.join(path.dirname(source),'Codex-Eclipse.mp4');
const widePath = path.join(path.dirname(source),'Codex-Eclipse-Wide.mp4');
const codaPath = path.join(path.dirname(source),'Codex-Eclipse-Coda.mp4');
const codaURL=pathToFileURL(codaPath).href;
const codaDuration=12;
const packaged = fs.existsSync(moviePath);
const packagedWide=fs.existsSync(widePath);
const packagedCoda=fs.existsSync(codaPath);
const media=[moviePath,widePath,codaPath,path.join(path.dirname(source),'score.wav')];
const mediaURLs=new Set(media.map(file=>pathToFileURL(file).href));
const missingMovies=new Set(media.slice(0,3).filter(file=>!fs.existsSync(file)).map(file=>pathToFileURL(file).href));
const standardScreen={width:1920,height:1080}, wideScreen={width:3828,height:1911};
const scratch = path.join(__dirname, 'output');
fs.mkdirSync(scratch, {recursive: true});
process.chdir(scratch);
const cache = path.join(home, 'AppData/Local/ms-playwright');
const executablePath = fs.existsSync(cache) ? fs.readdirSync(cache)
  .filter(n => n.startsWith('chromium_headless_shell-')).sort().reverse()
  .map(n => path.join(cache,n,'chrome-headless-shell-win64/chrome-headless-shell.exe'))
  .find(f => fs.existsSync(f)) : undefined;
const problems = [];

async function open(browser, mode, reducedMotion='no-preference', live=false, viewport=standardScreen, initiallyHidden=false) {
  const context = await browser.newContext({viewport, reducedMotion});
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', e=>problems.push(mode+' uncaught '+e.stack));
  page.on('console', m=>{
    const url=m.location().url;
    if (m.type()!=='error'||missingMovies.has(url))return;
    if(mediaURLs.has(url)&&m.text().includes('net::ERR_ABORTED'))return;
    problems.push(mode+' console '+m.text());
  });
  page.on('requestfailed', r=>{
    // Chromium cancels local reads (including bounded byte ranges) on loop,
    // replay, source switch and close. Media state and frames are checked below.
    const error=r.failure()?.errorText;
    const cancel=error==='net::ERR_ABORTED'&&r.resourceType()==='media'&&mediaURLs.has(r.url());
    if (!cancel&&!missingMovies.has(r.url())) problems.push(mode+' '+r.url()+' '+error);
  });
  page.on('request', r=>{ if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) problems.push('External request '+r.url()) });
  // Simulate an existing installation that was muted in an earlier session.
  // This context is disposable and never shares the user's Edge profile.
  await page.addInitScript(()=>{
    if(location.protocol==='file:'&&localStorage.getItem('codexEclipse.muted')===null)
      localStorage.setItem('codexEclipse.muted','1');
  });
  if (initiallyHidden) {
    // Simulate a minimized app until its first reveal. Tests for an already
    // visible window use the browser's unmodified visibility state.
    await page.addInitScript(()=>{
      let hidden = true;
      Object.defineProperty(document,'hidden',{get:()=>hidden,configurable:true});
      window.reveal = visible=>{
        hidden = !visible;
        document.dispatchEvent(new Event('visibilitychange'));
      };
    });
  }
  const query = new URLSearchParams(mode==='standalone' ? {} : {launcher:1,[mode]:1});
  if(live)query.set('live','1');
  const before = Date.now();
  await page.goto(url+'?'+query);
  await page.evaluate(()=>window.filmReady);
  await checkScreen(page);
  console.log(mode, reducedMotion, live?'live':'auto', viewport.width+'x'+viewport.height, 'loaded in',Date.now()-before,'ms');
  return {page, context};
}
async function checkScreen(page,interact=false) {
  if(interact){
    const {width,height}=page.viewportSize();
    await page.mouse.move(width*.94,height*.94);
    await page.keyboard.press('Tab');
  }
  assert.equal(await page.locator('nav,button,[role="button"],video[controls],audio[controls]').count(),0,
    'Playback controls must stay absent, including after pointer movement and Tab.');
  assert.equal(await page.locator('#notice').isVisible(),false);
}
async function audible(page) {
  await page.waitForFunction(seconds=>{
    const sources=[...document.querySelectorAll('audio,video')];
    const active=sources.filter(s=>!s.paused);
    return active.length===1 && active.every(s=>s.id!=='coda'&&!s.hidden && s.currentTime>.09 && s.volume>0 && !s.muted && !s.error && Math.abs(s.duration-seconds)<.1);
  },duration);
  assert.ok(await page.evaluate(()=>document.querySelector('#coda').paused),'Coda must stop during the main sequence.');
  assert.ok(!(await page.locator('#coda').isVisible()),'Coda must be hidden on replay.');
}
async function stopped(page,exceptCoda=false) {
  const selector=exceptCoda?'audio,video:not(#coda)':'audio,video';
  const t = await page.evaluate(selector=>[...document.querySelectorAll(selector)].map(s=>s.currentTime),selector);
  await page.waitForTimeout(230);
  assert.ok(await page.evaluate(({selector,t})=>{
    return [...document.querySelectorAll(selector)].every((s,i)=>s.paused && Math.abs(s.currentTime-t[i])<.01);
  },{selector,t}));
}
async function mute(page,native) {
  await page.keyboard.press('m');
  if(native)assert.ok(await page.evaluate(()=>document.querySelector('#film').muted&&!document.querySelector('#film').paused));
  else await stopped(page);
  await checkScreen(page);
}
async function checkCrop(page,masterWidth) {
  const still=await page.evaluate(()=>{
    const c=document.querySelector('#frame'), t=c.getContext('2d').getTransform();
    return {width:c.width,height:c.height,scale:t.a,x:t.e,y:t.f};
  });
  const scale=Math.max(still.width/masterWidth,still.height/1080);
  assert.ok(Math.abs(still.scale-scale)<.00001,'Final camera differs from the video crop: '+JSON.stringify(still));
  assert.ok(Math.abs(still.x-still.width*.5)<.01 && Math.abs(still.y-still.height*.5)<.01,'Off-centre final frame');
}

// Capture the composited screen rather than reading a file-origin canvas,
// counting animation callbacks, or manually advancing the renderer. The crop
// keeps the character in view. Measurements stay in memory.
const sampleWidth=512, sampleHeight=216;
async function tailPixels(page) {
  const {width:w,height:h}=page.viewportSize();
  const clip={x:Math.floor(w*.06),y:Math.floor(h*.08),width:Math.floor(w*.88),height:Math.floor(h*.60)};
  const image=await page.screenshot({type:'png',clip,timeout:10000});
  return sharp(image).resize(sampleWidth,sampleHeight,{fit:'fill'}).removeAlpha().toColourspace('srgb').raw().toBuffer();
}
function pixelChange(a,b,local) {
  // In the final landscape shot the eyes are centred around 72% x 35%.
  // The smaller rectangle includes both eyes and the surrounding strands.
  const [x0,y0,x1,y1]=local?[340,44,424,138]:[0,0,sampleWidth,sampleHeight];
  let changed=0, peak=0;
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const i=(y*sampleWidth+x)*3;
    const delta=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
    peak=Math.max(peak,delta);
    if(delta>=4)changed++;
  }
  return {percent:Number((100*changed/((x1-x0)*(y1-y0))).toFixed(3)),peak};
}
async function waitForCodaLoop(page) {
  // Observe an actual wrap and at least a full cycle of real playback. Do not
  // seek, speed up the media, mock clocks or substitute synthetic loop events.
  const metrics=await page.evaluate(seconds=>new Promise((resolve,reject)=>{
    const v=document.querySelector('#coda'), start=performance.now();
    let prev=v.currentTime, wrapped=false, played=0;
    const fail=msg=>{clearInterval(timer);reject(new Error(msg))};
    const timer=setInterval(()=>{
      const now=v.currentTime, elapsed=(performance.now()-start)/1000;
      if(elapsed>seconds+8)return fail('Coda did not loop in real time.');
      if(v.error||v.paused||!v.loop||!v.muted||v.playbackRate!==1||!document.body.classList.contains('done'))
        return fail('Coda stopped, unmuted, or changed speed before completing its loop.');
      if([...document.querySelectorAll('video:not(#coda),audio')].some(s=>!s.paused))
        return fail('Main media restarted during the coda.');
      if(prev>seconds-1&&now<1){played+=seconds;wrapped=true}
      played+=now-prev;prev=now;
      if(wrapped&&played>=seconds&&elapsed>=seconds){
        clearInterval(timer);
        resolve({wallSeconds:+elapsed.toFixed(2),playedSeconds:+played.toFixed(2),timeAfterWrap:+now.toFixed(2)});
      }
    },85);
  }),codaDuration);
  console.log('Observed one real coda loop',JSON.stringify(metrics));
}
async function checkTail(page,{reduced=false,masterWidth=0,loopCheck=false}={}) {
  const native=!!masterWidth&&packagedCoda&&!reduced;
  await checkScreen(page,true);
  await stopped(page,native);
  if(native)await page.waitForFunction(()=>{
    const v=document.querySelector('#coda');
    const layer=document.querySelector('canvas[aria-hidden="true"]')||v;
    return !v.paused&&!v.error&&v.readyState>=2&&v.currentTime>.06&&
      layer.getBoundingClientRect().width>0&&Number(getComputedStyle(layer).opacity)>0;
  });
  const state=async()=>{
    const view=await page.evaluate(masterWidth=>{
      const c=document.querySelector('#frame'), rect=c.getBoundingClientRect();
      const v=document.querySelector('#coda'), film=document.querySelector('#film');
      const blit=document.querySelector('canvas[aria-hidden="true"]'), layer=blit||v;
      const bounds=layer.getBoundingClientRect(), style=getComputedStyle(layer);
      const scale=masterWidth?Math.max(innerWidth/masterWidth,innerHeight/1080)/Math.max(innerWidth/2160,innerHeight/1080):1;
      return {
        done:document.body.classList.contains('done'),filmOff:film.hidden&&film.paused,
        canvas:c.width>0&&c.height>0&&Math.abs(rect.width-innerWidth)<1&&Math.abs(rect.height-innerHeight)<1,
        active:[...document.querySelectorAll('audio,video')].filter(s=>!s.paused).map(s=>s.id),
        blit:!!blit, hidden:v.hidden||getComputedStyle(v).display==='none',
        layerVisible:style.visibility==='visible'&&Number(style.opacity)>0&&style.objectFit==='cover'&&
          Math.abs(bounds.left+bounds.right-innerWidth)<1&&Math.abs(bounds.top+bounds.bottom-innerHeight)<1&&
          Math.abs(bounds.width-innerWidth*scale)<1&&Math.abs(bounds.height-innerHeight*scale)<1,
        file:v.currentSrc, width:v.videoWidth, height:v.videoHeight, duration:v.duration,
        loop:v.loop, muted:v.muted, rate:v.playbackRate, error:v.error?.message
      };
    },masterWidth);
    assert.ok(view.done&&view.filmOff&&view.canvas,'Tail must keep a full-screen canvas with the main film hidden and paused: '+JSON.stringify(view));
    assert.deepEqual(view.active,native?['coda']:[],'Only the native coda may be playing after the main sequence.');
    if(native){
      assert.ok(!view.error&&view.layerVisible,'Expected a full-screen coda or its scaling canvas: '+JSON.stringify(view));
      assert.equal(view.file,codaURL);
      assert.deepEqual([view.width,view.height],[2160,1080]);
      assert.ok(view.loop&&view.muted&&view.rate===1&&Math.abs(view.duration-codaDuration)<.08,'Coda must be muted, looping, 12 seconds at normal speed.');
    }else assert.ok(view.hidden&&!view.blit,'Canvas mode should not be obscured by a video or scaling layer.');
    if(masterWidth)await checkCrop(page,masterWidth);
  };
  await state();
  if(loopCheck){
    assert.ok(native);
    await waitForCodaLoop(page);
    await state();
  }
  let before=await tailPixels(page);
  const results=[];
  // Two unequal intervals catch a one-off final redraw and simple two-frame loops.
  for(const delay of [470,690]){
    await page.waitForTimeout(delay);
    const after=await tailPixels(page);
    const screen=pixelChange(before,after,false), face=pixelChange(before,after,true);
    results.push({screen,face});
    if(reduced){
      assert.equal(screen.peak,0,'Reduced motion must keep an unchanged final image.');
    }else{
      assert.ok(screen.percent>.1&&face.percent>.1,'Expected ongoing motion across the image and near the character: '+JSON.stringify(results));
    }
    before=after;
  }
  await state();
  console.log(reduced?'Static reduced-motion tail':native?'Moving video coda':'Moving canvas tail',JSON.stringify(results));
}
async function preview(browser,live=false,wide=false) {
  const {page,context}=await open(browser,'preview','no-preference',live,wide?wideScreen:standardScreen);
  await audible(page);
  await checkScreen(page,true);
  const native=(wide?packagedWide:packaged)&&!live;
  assert.equal(await page.locator('#film').isVisible(),native);
  if(native)assert.equal(await page.locator('#film').getAttribute('src'),path.basename(wide?widePath:moviePath));
  await page.keyboard.press('Space');
  await stopped(page);
  await checkScreen(page,true);
  await page.keyboard.press('Space');
  await audible(page);
  await mute(page,native);
  await page.keyboard.press('m');
  await audible(page);
  await page.keyboard.press('End');
  const loopCheck=!quick&&native&&packagedCoda&&(!wide||!packaged);
  await checkTail(page,{masterWidth:native?(wide?2160:1920):0,loopCheck});
  await page.keyboard.press('r');
  await audible(page);
  await checkScreen(page);
  assert.equal(await page.locator('#film').isVisible(),native);
  assert.ok(!(await page.locator('body.done').count()));
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('audio,video')].some(s=>!s.paused&&s.currentTime < 2)));
  if(native&&!wide){
    await page.setViewportSize({width:680,height:960});
    await page.locator('#film').waitFor({state:'hidden'});
    await audible(page);
    assert.ok(!(await page.locator('#film').isVisible()));
    if(loopCheck){
      await page.setViewportSize(standardScreen);
      await page.keyboard.press('r');
      await audible(page);
      assert.ok(await page.locator('#film').isVisible());
    }
  }
  if(wide||loopCheck){
    await page.keyboard.press('End');
    if(native&&packagedCoda)await page.waitForFunction(()=>!document.querySelector('#coda').paused&&document.querySelector('#coda').currentTime>.06);
  }
  const closed = page.waitForEvent('close',{timeout:2200}).then(()=>true,()=>false);
  await page.keyboard.press('Escape');
  if (!(await closed)){
    assert.equal(await page.title(),'CodexAnimationExit');
    await stopped(page);
  }
  await context.close();
  console.log('Preview keyboard controls and Escape passed.');
}
async function startup(browser,mode,live=false,wide=false,viewport=wide?wideScreen:standardScreen) {
  const reduced = mode==='reduce';
  const skip=mode==='skip'||(quick&&reduced);
  const initiallyHidden=mode!=='skip';
  const native=(wide?packagedWide:packaged)&&!live;
  const {page,context}=await open(browser,'wait',reduced?'reduce':'no-preference',live,viewport,initiallyHidden);
  const title = name => page.waitForFunction(s=>document.title===s,'CodexAnimation'+name,{timeout:name==='Finished'&&!skip?stallLimitMs+1500:4000});
  if(initiallyHidden){
    await stopped(page);
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll('audio,video')].every(s=>s.currentTime===0)),
      'Media must stay at the opening frame until visible.');
  }
  const src=await page.locator('#film').getAttribute('src');
  if(native)assert.equal(src,path.basename(wide?widePath:moviePath));
  if(live)assert.equal(src,null);
  await page.evaluate(()=>{
    window.metrics = {start:performance.now(), frames:[], sizes:[], maxAudio:0};
    const m=window.metrics, audio=document.querySelector('#score'), v=document.querySelector('#film'), c=document.querySelector('#frame');
    let previous=m.start;
    function sample() {
      const now=performance.now(), size=c.width+'x'+c.height;
      if (document.title==='CodexAnimationFinished') {
        m.ms=now-m.start;
        const q=v.getVideoPlaybackQuality();
        m.totalVideoFrames=q.totalVideoFrames;
        m.droppedVideoFrames=q.droppedVideoFrames;
        m.videoError=v.error?.message;
        m.ended=v.ended;
        return;
      }
      if(document.querySelector('canvas[aria-hidden]'))m.fastScale=true;
      if (size!==m.sizes.at(-1)) m.sizes.push(size);
      m.maxAudio=Math.max(m.maxAudio,audio.currentTime,v.currentTime);
      m.frames.push(now-previous); previous=now; requestAnimationFrame(sample);
    }
    window.reveal?.(true);
    requestAnimationFrame(sample);
  });
  await title('Playing');
  await audible(page);
  await checkScreen(page,true);
  assert.equal(await page.locator('#film').isVisible(),native);
  if(reduced){
    await mute(page,native);
    await page.keyboard.press('m');
    await audible(page);
    const continued=await page.evaluate(()=>{
      const media=[...document.querySelectorAll('audio,video')].find(s=>!s.paused);
      const before=media.currentTime;
      window.reveal(false);window.reveal(true);
      return !media.paused&&media.currentTime>=before;
    });
    assert.ok(continued,'Returning to the fallback must not restart playback.');
  }
  if(skip)await page.keyboard.press('Escape');
  await title('Finished');
  await checkTail(page,{masterWidth:native?(wide?2160:1920):0});
  assert.equal(await page.title(),'CodexAnimationFinished');
  const m=await page.evaluate(()=>window.metrics);
  if (!skip) {
    assert.ok(m.ms>=duration*1000-100 && m.ms<stallLimitMs,'Playback wall clock '+m.ms+' ms, launcher limit '+stallLimitMs+' ms');
    assert.ok(m.maxAudio>duration-.8,'Audio only reached '+m.maxAudio);
    if(native){
      assert.ok(!m.videoError && m.ended,'Incomplete film: '+(m.videoError||'interrupted'));
      // Chromium may account for the last presentation just after ended.
      assert.ok(m.totalVideoFrames>=expectedFrames-1,'Stream cut short at '+m.totalVideoFrames);
    }
    m.frames.sort((a,b)=>a-b);
    console.log('Startup playback',JSON.stringify({
      durationMs:Math.round(m.ms),maxAudio:m.maxAudio.toFixed(2),sizes:m.sizes,
      rafHz:(m.frames.length*1000/m.ms).toFixed(1),p95FrameMs:Math.round(m.frames[Math.floor(m.frames.length*.95)]),
      videoFrames:m.totalVideoFrames,dropped:m.droppedVideoFrames,fastScale:!!m.fastScale
    }));
  } else {
    assert.ok(m.ms<2900,'Expected a short sequence, got '+m.ms+'ms');
    console.log(mode,'passed in',Math.round(m.ms),'ms');
  }
  await context.close();
}
async function standalone(browser) {
  const {page,context}=await open(browser,'standalone','reduce');
  await checkTail(page,{reduced:true});
  await page.keyboard.press('r');
  await audible(page);
  await checkScreen(page,true);
  await page.keyboard.press('Space');
  await stopped(page);
  await checkScreen(page,true);
  await page.keyboard.press('Space');
  await audible(page);
  await page.keyboard.press('Escape');
  await checkTail(page,{reduced:true});
  await context.close();
  console.log('Reduced-motion poster and manual playback passed.');
}
async function sessionMute(browser) {
  // Explicit desktop previews still play with reduced motion enabled.
  const {page,context}=await open(browser,'preview','reduce');
  await audible(page);
  await mute(page,packaged);
  await page.reload();
  await page.evaluate(()=>window.filmReady);
  await audible(page);
  await checkScreen(page,true);
  await context.close();
  console.log('New preview starts with sound after muting the previous session.');
}
async function blockedAudio(browser) {
  const {page,context}=await open(browser,'standalone');
  // Simulate a browser rejecting the first audible play() call only. Video
  // must continue silently and the next gesture must restore actual audio.
  await page.addInitScript(()=>{
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(){
      if(!window.deniedAudio&&!this.muted&&(this.id==='film'||this.id==='score')){
        window.deniedAudio=this.id;
        return Promise.reject(new DOMException('Autoplay denied for test','NotAllowedError'));
      }
      return play.call(this);
    };
  });
  for(const launch of [false,true])for(const live of packaged?[false,true]:[true]){
    const flags=new URLSearchParams(launch?{launcher:1,wait:1}:{});
    if(live)flags.set('live','1');
    await page.goto(url+'?'+flags);
    await page.evaluate(()=>window.filmReady);
    await page.waitForFunction(live=>{
      const v=document.querySelector('#film');
      return live ? window.deniedAudio==='score'&&document.querySelector('#score').paused :
        window.deniedAudio==='film'&&v.muted&&!v.paused&&!v.hidden&&v.currentTime>.09;
    },live);
    if(launch)await page.waitForFunction(()=>document.title==='CodexAnimationAudioBlocked');
    await checkScreen(page);
    if(live&&packaged)await page.keyboard.press('m');
    else await page.mouse.click(standardScreen.width/2,standardScreen.height/2);
    await audible(page);
    if(launch)assert.equal(await page.title(),'CodexAnimationPlaying');
    await checkScreen(page,true);
  }
  await context.close();
  console.log('Recovery from blocked autoplay passed.');
}
async function alternateModes(browser) {
  const {page,context}=await open(browser,'standalone','no-preference',false,{width:1920,height:1200});
  await audible(page);
  assert.equal(await page.locator('#film').getAttribute('src'),null);
  await page.keyboard.press('Escape');
  await checkTail(page);
  await page.setViewportSize({width:1920,height:1080});
  await page.goto(url+'?render=1');
  await page.evaluate(async()=>{await window.filmReady;window.renderAt(7.45)});
  await checkScreen(page);
  await stopped(page);
  assert.equal(await page.locator('#film').getAttribute('src'),null);
  if(packaged){
    // Simulate a decoder that advertises H.264 but cannot open this stream.
    await page.addInitScript(()=>{
      const play=HTMLVideoElement.prototype.play;
      HTMLVideoElement.prototype.play=function(){
        if(this.id==='film')return Promise.reject(new DOMException('Test decoder unavailable','NotSupportedError'));
        return play.call(this);
      };
    });
    await page.goto(url);
    // Audio starts only once the full scene is ready and the fallback is running.
    await audible(page);
    assert.equal(await page.locator('#film').getAttribute('src'),'Codex-Eclipse.mp4');
    assert.ok(!(await page.locator('#film').isVisible()));
    await page.keyboard.press('Escape');
    await checkTail(page);
  }
  await context.close();
  console.log('Non-widescreen and offline rendering passed.'+(packaged?' Decoder failure fell back to canvas.':''));
}
(async()=>{
  if(!quick)assert.ok(packagedCoda&&(packaged||packagedWide),
    'The full loop test requires a packaged main video and Codex-Eclipse-Coda.mp4. Use --quick to check canvas fallback alone.');
  const browser=await chromium.launch({headless:true,executablePath,args:['--autoplay-policy=no-user-gesture-required']});
  try {
    await preview(browser);
    await sessionMute(browser);
    await blockedAudio(browser);
    await standalone(browser);
    await alternateModes(browser);
    for (const mode of quick?['reduce','skip']:['reduce','skip','normal']) await startup(browser,mode);
    await preview(browser,false,true);
    await startup(browser,'skip',false,true);
    if(!quick&&packagedWide){
      await startup(browser,'normal',false,true);
      await startup(browser,'normal',false,true,{width:2160,height:1080});
      await startup(browser,'skip',false,true,{width:2050,height:1000});
    }
    if(packaged){
      await preview(browser,true);
      if(!quick){
        await startup(browser,'skip',false,false,{width:1840,height:1000});
        await startup(browser,'normal',true);
      }
    }
    assert.deepEqual(problems,[]);
    console.log('All browser checks passed. No page or console errors.');
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(error,problems);process.exitCode=1});
