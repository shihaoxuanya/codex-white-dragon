// Run from the project folder. The animation itself has no Node dependency.
// node tools/capture/render.cjs movie --out Codex-Eclipse.mp4 --fps 60
// node tools/capture/render.cjs movie --width 2160 --out Codex-Eclipse-Wide.mp4
// node tools/capture/render.cjs movie --start 17.6 --duration 8 --silent --out tail.mp4
// node tools/capture/render.cjs sheet --times 0.7,2.05,3.9,5.25,7.55,9.8,10.5,13.85,17.58
// node tools/capture/render.cjs still --time 15.4 --out poster.png
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL, fileURLToPath} = require('node:url');
const {spawn, spawnSync} = require('node:child_process');
const {parseArgs} = require('node:util');
const {once} = require('node:events');
const {values: opts, positionals:[mode]} = parseArgs({
  allowPositionals:true,
  options:Object.fromEntries([
    ...'out html audio width height fps start duration time times cols tile crf preset ffmpeg browser'.split(' ').map(k=>[k,{type:'string'}]),
    ...'edge png screen replace silent'.split(' ').map(k=>[k,{type:'boolean'}])
  ])
});
if (!['still','movie','sheet'].includes(mode)) throw Error('Choose movie, still, or sheet');
const root = path.resolve(__dirname, '../..');
const home = os.homedir();
const deps = path.join(home,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node');
const resolve = name => require(require.resolve(name,{paths:[__dirname,deps]}));
const {chromium} = resolve('playwright');
const source = path.resolve(opts.html || path.join(root,'animation.html'));
const audio = path.resolve(opts.audio || path.join(root,'score.wav'));
const result = path.resolve(opts.out || path.join(__dirname,'output/playwright',mode+'.'+(mode==='movie'?'mp4':'png')));
const width = Number(opts.width || 1920), height = Number(opts.height || 1080);
const fps = Number(opts.fps || 60), duration = Number(opts.duration || 17.6), start = Number(opts.start || 0);
const cols = Number(opts.cols || 3), tile = Number(opts.tile || 480);
// Still and sheet sampling times are relative to --start, as in movie mode.
const times = (mode === 'sheet' ? (opts.times || '0.6,2.05,3.45,4.02,5.25,6.42,7.55,8.85,9.62,10.5,11.95,12.57,13.85,15.4,17.58').split(',') : [opts.time || 0]).map(t=>start+Number(t));
const ffmpeg = opts.ffmpeg || process.env.FFMPEG || [
  path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)','textToSpeechMaster','ffmpeg.exe')
].find(f=>fs.existsSync(f)) || 'ffmpeg';
if (!fs.existsSync(source)) throw Error('Missing '+source);
if (!Number.isFinite(start) || start<0) throw Error('--start must be a nonnegative number of seconds');
if (mode==='movie' && !opts.silent && !fs.existsSync(audio)) throw Error('Missing '+audio+' (use --silent for video only)');
if (fs.existsSync(result) && !opts.replace) throw Error('Use a new filename or --replace for '+result);
if (!result.toLowerCase().endsWith(mode==='movie'?'.mp4':'.png')) throw Error('Expected .mp4 for movie or .png for still/sheet');
if (![width,height,fps,cols,tile].every(n=>Number.isInteger(n)&&n>0) || !Number.isFinite(duration) || duration<=0 || times.some(t=>!Number.isFinite(t)|| t<0)) throw Error('Invalid dimensions, frame rate, duration, or time');
if (mode==='movie' && (width%2 || height%2)) throw Error('H.264 dimensions must both be even');
fs.mkdirSync(path.dirname(result),{recursive:true});
// The standalone Chromium build may emit a debug.log in its working directory.
const scratch = path.join(__dirname,'output/playwright');
fs.mkdirSync(scratch,{recursive:true});
process.chdir(scratch);

function browserOptions(){
  const args = ['--allow-file-access-from-files','--force-color-profile=srgb'];
  if(opts.edge) return {channel:'msedge', headless:true, args};
  let executablePath = opts.browser || process.env.CAPTURE_BROWSER;
  if (!executablePath && process.platform==='win32') {
    const cache = path.join(home,'AppData/Local/ms-playwright');
    if (fs.existsSync(cache)) executablePath = fs.readdirSync(cache).filter(n=>n.startsWith('chromium_headless_shell-')).sort().reverse()
      .map(n=>path.join(cache,n,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(f=>fs.existsSync(f));
  }
  return {executablePath,headless:true,args};
}

async function movie(grab, usePNG){
  // Decode JPEG via libvips. Older FFmpeg builds misread Chromium JPEG headers.
  const sharp=resolve('sharp');
  const input=usePNG?['-f','image2pipe','-vcodec','png']:['-f','rawvideo','-pix_fmt','rgb24','-s',width+'x'+height];
  const vf = 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=bicubic+accurate_rnd,format=yuv420p';
  // Seek only the WAV input. Video already starts at the requested time.
  const soundtrack=opts.silent ? [] : [...(start?['-ss',String(start)]:[]),'-i',audio];
  const audioOutput=opts.silent ? ['-an'] : ['-map','1:a:0','-c:a','aac','-b:a','224k'];
  // Preserve the face detail before entering the high-quality silent loop.
  // A zone keeps the H.264 parameter sets of the main encoder unchanged.
  const n=Math.max(1,Math.ceil(duration*fps-1e-9));
  const edge=Math.max(0,Math.round((17.30-start)*fps));
  const zone=start<17.6&&Math.abs(start+duration-17.6)<.00001&&n>edge
    ? ['-x264-params','zones='+edge+','+(n-1)+',b=2.0']:[];
  const args=['-hide_banner','-loglevel','error',opts.replace?'-y':'-n',...input,'-r',String(fps),
    '-i','pipe:0',...soundtrack,'-map','0:v:0',...audioOutput,'-t',String(duration),
    '-vf',vf,'-c:v','libx264','-threads','6','-preset',opts.preset||'fast','-crf',opts.crf||'16',
    '-pix_fmt','yuv420p','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',
    ...zone,'-movflags','+faststart',result];
  const ff=spawn(ffmpeg,args,{stdio:['pipe','ignore','inherit'],windowsHide:true});
  let failure;
  const closed = new Promise(resolve=>{
    ff.on('error',e=>{failure=e;resolve(-1)});
    ff.on('close',code=>{if(code!==0) failure ||= Error('FFmpeg exit '+code); resolve(code)});
  });
  ff.stdin.on('error',e=>{failure ||= e});
  const total=n, began=Date.now();
  async function feed(shot){
    const frame = usePNG ? shot : await sharp(shot).removeAlpha().raw().toBuffer();
    if(failure) throw failure;
    if(!ff.stdin.write(frame)) await once(ff.stdin,'drain');
  }
  try {
    // One frame of lookahead overlaps Chromium drawing with libvips and pipe
    // backpressure. Browser calls and FFmpeg writes each stay strictly ordered.
    let shot=await grab(start,usePNG);
    for(let i=0;i<total;i++){
      const next=i+1<total ? grab(start+(i+1)/fps,usePNG) : null;
      [shot]=await Promise.all([next,feed(shot)]);
      if((i+1)%fps===0 || i+1===total) console.log((i+1)+'/'+total+' frames in '+((Date.now()-began)/1000).toFixed(1)+'s');
    }
  } finally {
    ff.stdin.end();
    await closed;
  }
  if(failure) throw failure;
  // Require both streams only for a scored export.
  const verify=spawnSync(ffmpeg,['-hide_banner','-v','error','-xerror','-i',result,'-map','0:v:0',...(opts.silent?[]:['-map','0:a:0']),'-f','null','-'],{windowsHide:true,encoding:'utf8'});
  if(verify.status!==0) throw Error(verify.stderr || verify.error || 'Decode failed');
  console.log(opts.silent?'Verified H.264 decode (silent)':'Verified H.264 + AAC decode');
}

async function render(){
  const browser = await chromium.launch(browserOptions());
  try {
    const page = await browser.newPage({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'no-preference'});
    const errors=[];
    page.on('pageerror',e=>{errors.push(e);console.error(e.message)});
    page.on('console',m=>{if(m.type()==='error')console.error(m.text())});
    // Keep this dedicated render profile offline and restrict file loads to
    // the project. The file origin flag allows local textures on the canvas.
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(['data:','blob:'].includes(url.protocol)) return route.continue();
      if(url.protocol==='file:' && fileURLToPath(url).startsWith(path.dirname(source)+path.sep)) return route.continue();
      return route.abort();
    });
    const url=pathToFileURL(source); url.searchParams.set('render','1');
    await page.goto(url.href,{waitUntil:'load'});
    if(errors.length)throw errors[0];
    const size = await page.evaluate(async()=>{
      if(!window.filmReady)throw Error('Missing window.filmReady');
      let timer;
      try {
        await Promise.race([window.filmReady,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timed out loading film')),45000)})]);
        await document.fonts.ready;
      } finally { clearTimeout(timer); }
      if(typeof window.renderAt!=='function')throw Error('Missing window.renderAt');
      const c=document.querySelector('#frame');
      return [c?.width,c?.height];
    });
    if (!opts.screen && (size[0]!==width || size[1]!==height)) throw Error('Canvas size is '+size.join('x')+'; use --screen for a viewport screenshot');
    console.log('Browser '+browser.version()+' | '+width+'x'+height+' | '+mode);
    async function grab(t,png=true) {
      if(errors.length)throw errors[0];
      const encoded=await page.evaluate(({t,png,screen})=>{
        window.renderAt(t);
        if(screen)return '';
        const c=document.querySelector('#frame');
        return c.toDataURL(png?'image/png':'image/jpeg',0.98).split(',')[1];
      },{t,png,screen:!!opts.screen});
      if(opts.screen) return page.screenshot({type:'png',animations:'disabled'});
      if(!encoded)throw Error('Empty frame at '+t);
      return Buffer.from(encoded,'base64');
    }
    if(mode==='movie')await movie(grab,opts.png||opts.screen);
    if(mode==='still')fs.writeFileSync(result,await grab(times[0]));
    if(mode==='sheet'){
      const sharp=resolve('sharp'), h=Math.round(tile*height/width);
      const layers=[];
      for (const [i,t] of times.entries()) {
        const left=(i%cols)*tile,top=Math.floor(i/cols)*h;
        const input=await sharp(await grab(t,!!opts.png)).resize(tile,h).png().toBuffer();
        const label=Buffer.from('<svg width="65" height="23" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="black" opacity=".65"/><text x="6" y="16" font-size="13" font-family="Arial" fill="white">'+t.toFixed(2)+'s</text></svg>');
        layers.push({input,left,top},{input:label,left,top:top+h-23});
      }
      await sharp({create:{width:cols*tile,height:h*Math.ceil(times.length/cols),channels:3,background:'#05070e'}}).composite(layers).png().toFile(result);
    }
    if(errors.length)throw errors[0];
    console.log(result+' ('+(fs.statSync(result).size/1048576).toFixed(2)+' MiB)');
  } finally {await browser.close()}
}
render().catch(e=>{console.error(e);process.exitCode=1});
