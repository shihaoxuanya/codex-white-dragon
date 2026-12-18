/* 白龙 · 星蚀 / Codex Eclipse
   The timeline is deterministic: playback, the installer preview and offline
   renders all evaluate the same scene at the same absolute time in seconds. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const flags = new URLSearchParams(location.search);
const exporting = flags.has('render'), launch = flags.has('wait') && flags.has('launcher'),
      preview = flags.has('preview') && flags.has('launcher');
const frame = $('frame'), score = $('score');
let g = frame.getContext('2d',{alpha:false});
const {sin,cos,PI,max,min,abs,sqrt,pow,exp,floor,hypot} = Math, TAU = PI*2;
const DURATION = 17.60, ice = '#89eaff', pale = '#fff6d7', gold = '#ffbb65', blue = '#298aff';
// Each story beat has its own length. Interpolate with matched tangents so
// no object changes speed at a cue, even on the way into the unbounded coda.
const timing=[[0,0],[2.05,1.43],[3.70,2.49],[5.25,3.68],[6.65,4.85],
  [7.55,5.49],[9.40,6.85],[10.50,7.50],[11.72,8.165],[12.57,8.66],
  [13.85,9.45],[15.40,10.61],[17.60,12.4]];
function curve(keys,time,exitSpeed=0){
  const n=keys.length-1;
  if(time<=keys[0][0])return keys[0][1];
  if(time>=keys[n][0])return keys[n][1]+exitSpeed*(time-keys[n][0]);
  const slope=i=>(keys[i+1][1]-keys[i][1])/(keys[i+1][0]-keys[i][0]);
  const tangent=i=>{
    if(i===0)return slope(0);
    if(i===n)return exitSpeed;
    const a=slope(i-1),b=slope(i);
    return a*b<=0?0:2*a*b/(a+b);
  };
  let i=0;
  while(time>keys[i+1][0])i++;
  const [x,y]=keys[i],h=keys[i+1][0]-x,u=(time-x)/h,v=1-u;
  return y+(keys[i+1][1]-y)*u*u*(3-2*u)+u*v*h*(v*tangent(i)-u*tangent(i+1));
}
const beatAt=s=>curve(timing,s,.53);
let secondsNow=0;
const CODA=12,phaseAt=s=>s*TAU/CODA;
const clamp = x => max(0,min(1,x));
const lerp = (a,b,t) => a+(b-a)*t;
const unit = (a,b,t) => clamp((t-a)/(b-a));
function sm(a,b,x){const t=unit(a,b,x);return t*t*(3-2*t)}
// Quintic easing keeps camera speed and acceleration continuous at the ends.
function ease(a,b,x){const t=unit(a,b,x);return t*t*t*(10-15*t+6*t*t)}
// A single, reused transparent plate. Composite an entire moving shot at a time,
// so neither its shadows nor its additive particles bleed through the other shot.
let plate;
function composite(draw,opacity,mask){
  if(opacity<=0)return;
  if(!plate||plate.width!==frame.width||plate.height!==frame.height)plate=surface(frame.width,frame.height);
  const screen=g;
  g=plate.getContext('2d');
  g.save();
  try{
    g.clearRect(0,0,frame.width,frame.height);
    g.setTransform(screen.getTransform());
    draw();
    if(mask){
      g.globalCompositeOperation='destination-in';
      fill(mask());
    }
  }finally{g.restore();g=screen}
  g.save();g.resetTransform();g.globalAlpha*=clamp(opacity);
  g.drawImage(plate,0,0);g.restore();
}
const out = (a,b,x) => 1-(1-unit(a,b,x))**3;
const pulse = (x,c,w) => exp(-(((x-c)/w)**2));
const fract = n => n-floor(n);
const rnd = i => fract(sin(i*53.193+1.7)*43758.5453);
const signs = [-1,1];
const art = {};
let W=1920, H=1080, aspect=16/9, unitScale=1, portrait=false, ready=false, resolution=1;
function resize() {
  const width=max(1,innerWidth), height=max(1,innerHeight);
  const ratio=exporting?1:min(devicePixelRatio||1,2200/width,1600/height,sqrt(2450000/width/height))*resolution;
  frame.width=Math.round(width*ratio);frame.height=Math.round(height*ratio);
  aspect=frame.width/frame.height; portrait=aspect<1.12;
  W=1080*aspect; H=1080; unitScale=frame.height/H;
}
function surface(w,h=w){
  const c=document.createElement('canvas');c.width=w;c.height=h;return c;
}
function gradient(grad, stops){
  for(const [d,c] of stops)grad.addColorStop(d,c);
  return grad;
}
function fill(col,a=1){
  if(a<=0)return;
  const old=g.globalAlpha;g.globalAlpha=old*clamp(a);g.fillStyle=col;
  g.fillRect(-W/2-1,-541,W+2,1082);g.globalAlpha=old;
}
function layer(alpha,fn,op){
  if(alpha<.001)return;
  g.save();g.globalAlpha*=clamp(alpha);
  if(op)g.globalCompositeOperation=op;
  fn();g.restore();
}
function path(cols,lw,alpha=1){
  const old=g.globalAlpha;g.globalAlpha*=clamp(alpha);
  g.strokeStyle=cols;g.lineWidth=lw;g.stroke();g.globalAlpha=old;
}
function ring(x,y,r,color,lw=1,a=1,start=0,end=TAU){
  if(r<.1||a<=0)return;
  g.beginPath();g.arc(x,y,r,start,end);path(color,lw,a);
}
function line(x,y,x2,y2,color,width=1,a=1){
  g.beginPath();g.moveTo(x,y);g.lineTo(x2,y2);path(color,width,a);
}
function diamond(x,y,w,h,color,a=1){
  const old=g.globalAlpha;g.globalAlpha*=clamp(a);
  g.beginPath();g.moveTo(x,y-h);g.lineTo(x+w,y);g.lineTo(x,y+h);g.lineTo(x-w,y);g.closePath();
  g.fillStyle=color;g.fill();g.globalAlpha=old;
}
const blooms=new Map();
function glow(x,y,rx,ry,color,amount=1){
  if(amount<.002||min(rx,ry)<=0)return;
  if(!blooms.has(color)){
    const bmp=surface(192),c=bmp.getContext('2d');
    c.fillStyle=gradient(c.createRadialGradient(96,96,0,96,96,96),[[0,color],[.09,color+'dc'],[.28,color+'77'],[.58,color+'24'],[1,color+'00']]);
    c.fillRect(0,0,192,192);blooms.set(color,bmp);
  }
  const old=g.globalAlpha;g.globalAlpha*=clamp(amount);
  g.drawImage(blooms.get(color),x-rx,y-ry,rx*2,ry*2);g.globalAlpha=old;
}
function flare(x,y,s,color=ice,wide=1){
  glow(x,y,130*s,130*s,color,.46);glow(x,y,53*s,53*s,color,.8);
  glow(x,y,340*s*wide,3.3*s,color,.88);
  glow(x,y,4*s,103*s,color,.78);
  diamond(x,y,95*s*wide,1.45*s,'#ffffff',.94);
  diamond(x,y,1.55*s,59*s,'#ffffff',.95);
  diamond(x,y,7*s,12*s,'#ffffff');
}
function star(x,y,r,color){
  diamond(x,y,r*.3,r*1.6,color);diamond(x,y,r,r*.22,color);
}
function vignette(strength=.72){
  const a=gradient(g.createRadialGradient(0,0,0,0,0,1),[[0,'#00030b00'],[.54,'#01051b05'],[.82,'#01051b66'],[1,'#00020fef']]);
  g.save();g.scale(W*.69,742);
  g.fillStyle=a;g.globalAlpha*=strength;g.fillRect(-1,-1,2,2);g.restore();
}
function cover(img,scale=1,x=0,y=0,fx=.5,fy=.5,angle=0){
  const w=max(W,1080*img.width/img.height)*scale, h=w*img.height/img.width;
  g.save();g.translate(x,y);g.rotate(angle);
  g.drawImage(img,-w*fx,-h*fy,w,h);g.restore();return [w,h];
}
const dust=Array.from({length:480},(_,n)=>({a:TAU*rnd(n+71),d:rnd(n+176),s:rnd(n+308),z:rnd(n+761),r:rnd(n+952),v:rnd(n+1300)}));
// Camera-space motes. Brighter nearer particles fly past the lens first.
function floaters(t,amount,drift=1,count=200){
  layer(amount,()=>{
    for(let i=0;i<count;i++){
      const p=dust[i], phase=fract(p.z+t*.058), depth=1.15-phase,z=1/depth;
      const x=(fract(p.r+t*.032*drift+.035*sin(p.a+t*.72))-.5)*W*1.32*z;
      const y=(fract(p.v-t*.05+.02*sin(t*1.3+p.d*6))-.5)*1380*z;
      if(abs(x)>W/2+25||abs(y)>570)continue;
      const fade=sm(0,.075,phase)*(1-sm(.93,1,phase));
      const r=(.65+p.s**4*2.2)*z*fade,v=.64+.36*sin(p.a+t*(1+p.d*4));
      const col=p.d>.61?gold:ice;
      glow(x,y,r*4.3,r*4.3,col,v*.52);
      if(p.r>.85)star(x,y,r*1.85,p.d>.61?pale:'#ddfcff');
      else diamond(x,y,r*.7,r*1.16,p.d>.61?pale:'#d5faff',v);
    }
  },'lighter');
}
// Light traces in a perspective tunnel, reversible for the contraction.
function rush(t,cx,cy,power,amount,reverse=false,bank=0){
  layer(amount,()=>{
    g.translate(cx,cy);g.rotate(bank);g.scale(max(1,W/1880),1);
    for(let i=0;i<235;i++){
      const p=dust[i],step=fract(p.d+t*(.45+p.s*.61)*(reverse?-1:1));
      const near=1/(1.1-step),r=(.26+p.r*.74)*near*260,angle=p.a; 
      const x=cos(angle),y=sin(angle),trail=r*(.04+power*(.1+p.s*.62));
      const v=sm(68,325,r)*min(1,near*.48)*(.28+.72*p.v);
      if(v<.01)continue;
      const col=p.z>.84?gold:ice;
      line(x*r,y*r,x*(r+trail),y*(r+trail),col,1.5+p.v*3,v*.18);
      line(x*r,y*r,x*(r+trail*.78),y*(r+trail*.78),col,.4+p.v*1.35,v);
      if(p.s>.77)glow(x*r,y*r,13,13,col,.6*v);
    }
  },'lighter');
}
// Faceted tetrahedra rotate about three axes, then project through a pinhole lens.
const mesh=[[-.52,0,-.19],[0,-1.36,0],[.5,.14,-.12],[0,.9,.08],[0,.1,.39]];
function fragments(t,cx,cy,intensity,burst=false){
  layer(intensity,()=>{
    for(let i=0;i<82;i++){
      const p=dust[i+11], a=p.a+sin(t*.48+p.v)*.17;
      const age=burst?max(0,t-p.v*.32):t;
      const z=burst?1+age*(.36+p.z*.45):.45+fract(p.z-t*.11)*1.6;
      const r=burst?(1-exp(-age*2.4))*(210+p.d*760)*z:210+p.r*980;
      const x=cx+(r*cos(a)+age*38)*1.23,y=cy+r*sin(a)+(burst?age*age*55:sin(t+i)*54-t*44);
      if(abs(x)>W/2+160||abs(y)>700)continue;
      const scale=(burst?(.15+min(1,age*6)):1)*(4+p.s**3*36)*(burst?z:1/z);
      const roll=a+1.5+age*(p.r-.5)*5, pitch=p.a+age*3.3, yaw=p.d*19+age*2.2;
      const vertices=mesh.map(([u,v,w])=>{
        const b=u*cos(yaw)+w*sin(yaw), c=w*cos(yaw)-u*sin(yaw);
        const d=v*cos(pitch)-c*sin(pitch), e=c*cos(pitch)+v*sin(pitch);
        const k=scale/(1+e*scale/680);
        return [x+k*(b*cos(roll)-d*sin(roll)),y+k*(b*sin(roll)+d*cos(roll)),e];
      });
      for(let j=0;j<4;j++){
        const u=vertices[j],v=vertices[(j+1)%4],w=vertices[4];
        const lit=abs((v[0]-u[0])*(w[1]-u[1])-(v[1]-u[1])*(w[0]-u[0]))/(scale*scale);
        g.beginPath();g.moveTo(...u.slice(0,2));g.lineTo(v[0],v[1]);g.lineTo(w[0],w[1]);g.closePath();
        g.fillStyle=lit<.28?'#6bb8ef55':lit<.48?'#f2ffffa0':lit<.64?'#87dfff82':'#13326655';g.fill();
        path(p.v>.86?pale:'#a1e7ff',.68,.62);
      }
      if(cos(pitch*2)>.96)glow(x,y,scale*2,scale*2,ice,.54);
    }
  });
}


// A miniature solar corona. Cache the turbulence, animate two counter-rotating
// layers, then draw the sharp filament paths and the orbiting bead in real time.
let corona,brass;
function makeSun(){
  corona=surface(1250);
  const c=corona.getContext('2d');c.translate(625,625);
  const rad=320;
  c.fillStyle=gradient(c.createRadialGradient(0,0,0,0,0,625),[
    [0,'#00000000'],[.43,'#00000000'],[.49,'#116bb088'],[.51,'#baf4ff'],
    [.525,'#45e1ffe0'],[.543,'#339eff98'],[.58,'#106dff68'],[.67,'#105eff2c'],[1,'#1461ff00']]);
  c.fillRect(-625,-625,1250,1250);
  c.globalCompositeOperation='lighter';
  for(let j=0;j<8700;j++){
    const a=rnd(j)*TAU, long=rnd(j+111);
    const r=(1.02+.1*pow(sin(4*a+.1),2)+.14*pow(sin(9*a+1),6)+.25*pow(sin(3*a+2),22))*rad;
    const len=lerp(rad,r,long)+rnd(j+7)**14*120;
    c.globalAlpha=.028+.09*rnd(j+56);
    c.beginPath();c.moveTo(cos(a)*rad,sin(a)*rad);
    c.quadraticCurveTo(cos(a)*lerp(rad,len,.6),sin(a)*lerp(rad,len,.6),cos(a+.017*long)*len,sin(a+.017*long)*len);
    c.strokeStyle=long>.82?'#ffd991':'#75e6ff';c.lineWidth=.4+rnd(j+21)*1.2;c.stroke();
  }
  brass=surface(1520);const b=brass.getContext('2d');
  b.translate(760,760);b.strokeStyle='#ffe7ac';b.fillStyle='#ffdda0';b.lineWidth=1.4;
  function arc(r,f=0,to=TAU,w=1.4){b.lineWidth=w;b.beginPath();b.arc(0,0,r,f,to);b.stroke()}
  arc(600);arc(605,0,TAU,.85);arc(690);arc(693,0,TAU,.65);arc(656,0,TAU,.7);
  for(let j=0;j<12;j++){
    b.rotate(PI/6);arc(620,.037,PI/6-.037,1.4);arc(666,.055,.465,3.7);
    b.beginPath();b.moveTo(572,0);b.lineTo(618,-12);b.lineTo(704,0);b.lineTo(618,12);b.closePath();b.stroke();
    b.beginPath();b.moveTo(595,0);b.lineTo(618,-6);b.lineTo(638,0);b.lineTo(618,6);b.closePath();b.fill();
    b.beginPath();b.moveTo(645,0);b.lineTo(690,0);b.stroke();
    for(let i=1;i<24;i++){
      b.save();b.rotate(i*PI/144);
      if(i>1&&i<23)b.fillRect(626,0,i%6===0?26:i%3===0?17:7,i%6===0?2:1);
      if(i%3===0){b.beginPath();b.arc(679,0,i===12?3.5:1.4,0,TAU);b.fill()}
      b.restore();
    }
  }
}
function eclipse(x,y,r,t,power,ornament){
  if(r<=0)return;
  g.save();g.translate(x,y);g.scale(r/320,r/320);
  layer(.95*power,()=>{
    glow(0,0,890,890,blue,.49);
    for(const sign of signs){
      g.save();g.rotate(sign*t*.32+sign*.85);
      g.drawImage(corona,-625,-625);g.restore();
    }
  },'lighter');
  g.fillStyle=gradient(g.createRadialGradient(-74,-96,10,0,0,325),
    [[0,'#020312'],[.77,'#02071a'],[.96,'#092044'],[1,'#3c82a6']]);
  g.beginPath();g.arc(0,0,320,0,TAU);g.fill();
  layer(power,()=>{
    ring(0,0,320,'#86ebff',7,.86);ring(0,0,319,'#ffffff',2.1);
    // Flowing field lines follow the limb and peel off as the sun aligns.
    for(let j=0;j<17;j++){
      let start=j*2.819+t*(.24+.12*(j%4)),extent=.74+rnd(j)*2;
      g.beginPath();
      for(let i=0;i<96;i++){
        let v=i/95,a=start+v*extent,k=a+t*.72+j;
        let radius=319+sin(v*PI)*(3+pow(sin(k*3),8)*25+sin(16*k+j*2)*2.7+7*cos(k*7.71))*(.5+rnd(j+520)*1.35);
        g.lineTo(cos(a)*radius,sin(a)*radius);
      }
      path(j%4===1?pale:ice,j%5===2?2:.9,.38);
    }
    const a=-PI*.5+(t-.2)*1.62;
    for(const sign of signs){
      const angle=a+(sign>0?0:PI);
      ring(0,0,322,gold,3,.85,angle-.67,angle+.23);
      const u=cos(angle)*321,v=sin(angle)*321;
      glow(u,v,250,250,gold,.5);flare(u,v,sign>0?1.17:.56,pale);
    }
  },'lighter');
  layer(ornament,()=>{
    g.rotate(t*.135);
    g.drawImage(brass,-474,-474,948,948);
    g.rotate(-.45*t);
    for(let i=0;i<6;i++){
      g.rotate(TAU/6);ring(0,0,461,gold,1.2,.82,.08,.94);
      ring(0,0,468,pale,1.6,.83,.1,.31);
      diamond(461,0,10,5,pale);
    }
  },'lighter');
  g.restore();
}
// Tilt a ring of astrolabe tracers in three dimensions.
function orbit(cx,cy,r,tilt,rot,t,color,a,arc=TAU){
  layer(a,()=>{
    g.translate(cx,cy);g.rotate(rot);const co=cos(tilt),si=sin(tilt);
    const point=v=>{const z=1/(1-.27*si*sin(v));return [cos(v)*r*z,sin(v)*co*r*z,z]};
    for(let j=0;j<2;j++){
      g.beginPath();
      for(let i=0;i<=128;i++){
        const a=t-(i/128)*arc,p=point(a);
        g.lineTo(p[0]*(1+j*.02),p[1]*(1+j*.02));
      }
      path(color,j===1?.84:1.56,j===1?.4:.84);
    }
    for(let j=0;j<18;j++){
      const [x,y,z]=point(t-j/18*arc);
      if(j%3===0)diamond(x,y,4*z,6*z,color);
      if(!j)flare(x,y,.56*z,color,.63);
    }
  },'lighter');
}
function waves(t,y,power){
  if(y>540)return;
  layer(power,()=>{
    const span=540-y;
    for(let i=0;i<148;i++){
      const p=dust[i],z=fract(p.r+t*.16),v=y+span*z*z;
      const u=sin(p.a+z*8+t*.9)*(23+155*z)*p.d,l=(14+p.s*65)*(.17+z);
      const c=p.d>.65?pale:ice;
      glow(u,v,l,1+z*2.1,c,.3+.48*sin(p.a+t*2)**2);
    }
    for(let i=0;i<4;i++){
      const age=unit(.74+i*.15,2.59+i*.15,t),r=W*(.05+.6*age**1.65);
      g.beginPath();g.ellipse(0,y+span*.24,r,r*.119,0,0,PI);
      path(i%2?pale:ice,1+age*1.1,sin(age*PI)*.65);
    }
  },'lighter');
}

// Ease into the palm instead of panning up and then reversing just before
// the cut. The aperture and the dragon's near eye share this optical axis.
function sea(t){
  const tension=sm(1.68,3.16,t)**2;
  const zoom=1+.038*t+.32*tension;
  const offset=(zoom-1)*98-max(0,W-1920)*.13;
  const horizon=max(1080,W*art.horizon.height/art.horizon.width)*zoom*.231+offset;
  return {tension,zoom,offset,horizon};
}
function handCamera(t){
  const {horizon}=sea(t);
  const size=min(1,.49+aspect*.45);
  const enter=sm(-.09,1.68,t),dolly=sm(1.54,2.97,t)**2;
  // Work in camera distance, with the feet held just over the reflection.
  // Transfer the focus from the water to the offering before passing it.
  const base=size/(3.23-.88*enter);
  const z=size/(3.23-.88*enter-1.33*dolly);
  const focus=ease(1.49,2.94,t);
  const breathe=7*sin(t*2.66-.55)+8*pulse(t,1.54,.191);
  const py=lerp(horizon+91+breathe-1223*base,-62,focus);
  const px=lerp(-135*base-37*(1-enter)+14*sin(t*2.04-.87),-37,focus);
  const catchStar=1-(1-sm(.08,1.50,t))**1.68;
  const starX=lerp(-min(W*.49,691),px,catchStar)-76*sin(PI*catchStar);
  const starY=lerp(-671,py-6*sin(6.1*t),catchStar)-32*sin(PI*catchStar);
  return {x:px+135*z,y:py-295*z,z,px,py,dolly,starX,starY};
}
function invocation(t){
  const visible=sm(.19,.83,t)*(1-ease(2.075,2.415,t));
  if(visible<.001)return;
  const {x,y,z,px,py,dolly,starX,starY}=handCamera(t);
  const hit=pulse(t,1.43,.117);
  layer(visible,()=>{
    const foot=y+1518*z;
    layer(1-sm(1.67,2.34,t),()=>{
      layer(.34,()=>{
        g.translate(x,foot+8);g.scale(z,-.65*z);
        g.drawImage(art.dawn,-512,-1520);
      });
      layer(.93,()=>{
        glow(x,foot,333,23,ice,.77);
        for(let j=0;j<3;j++){
          g.beginPath();g.ellipse(x,foot,117+j*68+t*18,11+j*6.3+t*3.6,0,0,TAU);
          path(ice,1.5-j*.29,.73-j*.18);
        }
      },'lighter');
    });
    g.save();g.translate(x-512*z,y);g.scale(z,z);
    drawPose('dawn',t);
    g.restore();
    // Hairline highlights and two silver threads follow the wind and the
    // rising hem. Their roots move on the character plane, not in screen space.
    layer(.57,()=>{
      g.translate(x-z*512,y);g.scale(z,z);
      for(let j=0;j<8;j++){
        const s=j<4?-1:1, n=j%4, breeze=sin(t*3.61-n*.16);
        const a=510+s*(95+9*n),b=250+n*24;
        g.beginPath();g.moveTo(a,b);
        g.bezierCurveTo(a+s*(126+n*6),b+50,a+s*(305+n*14),b+74+34*breeze,a+s*(221+n*21),b+251+34*breeze);
        g.bezierCurveTo(a+s*91,b+452,a+s*(490+55*breeze),b+509,a+s*(317+32*breeze),b+631+n*31);
        path(n===2?pale:ice,n===2?2.4:1.45,.6-n*.065);
      }
    },'lighter');
    layer(.94,()=>{
      for(let i=0;i<3;i++){
        const trail=gradient(g.createLinearGradient(starX,starY,starX-531,starY-620),
          [[0,pale],[.14,'#ffd897d4'],[.39,'#aa99ff7e'],[1,'#7b63ed00']]);
        g.beginPath();g.moveTo(starX,starY);
        g.bezierCurveTo(starX-80-i*4,starY-34,starX-313+i*12,starY-244,starX-476-i*20,starY-687);
        path(trail,i===0?4:1,(1-sm(1.23,1.74,t))*.9);
      }
      const k=.65+.3*hit+dolly*1.16;
      glow(starX,starY,110*k,95*k,gold,.32);
      flare(starX,starY,.4*k,pale,.7);
      star(starX,starY,10*k,'#ffffff');
      if(t>1.43){
        const progress=out(1.43,2.18,t);
        ring(px,py,120*progress,pale,1.8,1-progress);
        ring(px,py,197*progress,gold,1,1-progress);
      }
    },'lighter');
  });
  layer(visible*sm(1.03,1.36,t),()=>gem(starX,starY,.44+z*.54,t));
}
function gem(x,y,z,t){
  g.save();g.translate(x,y);g.scale(z,z);
  const base=gradient(g.createLinearGradient(0,-25,0,23),[
    [0,'#fffad3'],[.3,'#fff0ac'],[.53,'#ffbd57'],[1,'#c6742c']]);
  g.beginPath();
  for(let j=0;j<8;j++){
    let a=j*PI/4+.073*sin(2.8*t),r=j%2===0?24:7.7;
    g.lineTo(r*cos(a),r*sin(a)*1.24);
  }
  g.closePath();g.fillStyle=base;g.fill();path('#9b5728',1.5,.92);
  diamond(0,0,15,20,'#fff7b9');diamond(0,0,5.6,10,'#fffefd');
  g.restore();
}

function awakening(t){
  const {tension,zoom,offset,horizon}=sea(t);
  cover(art.horizon,zoom,0,offset);
  fill('#000b24',.42-.24*sm(0,1.48,t));
  const cy=lerp(-130,-128,sm(.34,2.5,t))-19*sm(1.62,2.62,t);
  const open=out(.23,1.38,t),power=sm(.19,.88,t);
  const r=min(221,W*.239)*(.036+open*.94+.059*t+.63*tension);
  waves(t,horizon,.81);
  // A vertical stream of light between sky and water.
  layer(sm(.01,.2,t),()=>{
    const beam=gradient(g.createLinearGradient(0,-540,0,horizon),[[0,'#317ae900'],[.53,'#86ddff'],[1,'#efffff']]);
    glow(0,cy,25,850,ice,.31);
    line(0,-540,0,horizon,beam,1.25,.72);
    flare(0,horizon,.69+.28*sin(4*t),ice,2.2);
    const cometY=lerp(-513,cy,out(.0,.42,t));
    flare(0,cometY,1.65*(1-sm(.26,.68,t)),pale,1.24);
  },'lighter');
  eclipse(0,cy,r,t,power,sm(.73,1.48,t)*.93);
  const orbits=sm(.62,1.47,t);
  orbit(0,cy,r*1.87,1.32,-.31,t*2,ice,orbits*.78);
  orbit(0,cy,r*1.58,1.19,.51,-t*1.57,gold,sm(.95,1.71,t)*.83);
  layer(power,()=>{
    const ignite=sm(1.45,2.505,t);
    const d=sin(t*2.2)*6;
    const axis=cy+d;
    glow(0,axis,175,175,blue,.24+.58*ignite);
    flare(0,axis,.38*(1-sm(.31,.8,t)),ice);

    line(0,axis-r*.8,0,axis+r*.8,ice,1,.59);
    for(let i=0;i<2;i++){
      let rad=r*(.16+.035*i);
      ring(0,axis,rad,pale,1,.7,t+i*PI,t+i*PI+2.3);
    }
    glow(0,cy,65+330*tension,230+160*tension,ice,tension);
  },'lighter');
  invocation(t);
  floaters(t,.77,1,250);
  fragments(t,0,cy,sm(.8,2.13,t)*.7);
  const {starX,starY}=handCamera(t);
  rush(t,starX,starY,.79,.65*sm(1.67,2.48,t),true);
  vignette(.71);
  fill('#01051a',.91*(1-sm(0,.44,t)));
}


// Camera passes through the star. The advancing edge is lit by two travelling
// caustics. The incoming shot is already moving behind the soft aperture.
function stardust(t,x,y){
  // Soft release from the falling folds, curling towards the approaching lens.
  const alpha=sm(1.82,2.245,t)*(1-sm(2.31,2.77,t));
  layer(alpha,()=>{
    for(let i=0;i<270;i++){
      const p=dust[i],q=sm(1.86+p.v*.32,2.51+p.v*.25,t);
      const a=p.a+q*(1.2+.6*p.r),h=2*p.d-1;
      const z=1/(1+.44*sin(a)*(1-q));
      const r=(78+135*p.s+64*h)*z*(1-q)+q*(39+477*q*q)*(.48+p.d);
      const px=x+cos(a)*r+116*(1-q),py=y+sin(a)*r*.62+(h+1)*293*(1-q)-123*(1-q);
      const size=.75+2.3*p.s*p.s*z, intensity=.45+.5*sin(t*5+p.a)**2;
      const hue=p.v>.68?gold:'#a8d8ff';
      glow(px,py,size*5,size*5,hue,intensity*.48);
      diamond(px,py,size*.7,size*1.6,p.v>.68?pale:'#effaff',intensity);
    }
  },'lighter');
}
function throughStar(t){
  const {starX:x,starY:y}=handCamera(t);
  const q=unit(2.065,3.015,t), p=sm(0,1,q);
  const limit=hypot(W*.5+abs(x),540+abs(y));
  const r=11+limit*1.65*p*p, feather=15+.38*r;
  stardust(t,x,y);
  const open=sm(2.075,2.35,t);
  composite(()=>dive(t),open,()=>{
    const inner=max(0,r-feather), outer=r+feather;
    return gradient(g.createRadialGradient(x,y,inner,x,y,outer),[
      [0,'#fff'],[.25,'#ffffffe8'],[.5,'#ffffff90'],[.75,'#ffffff25'],[1,'#ffffff00']]);
  });
  const crest=pulse(t,2.49,.177);
  layer(sm(1.96,2.33,t)*(1-sm(2.52,2.96,t)),()=>{
    g.translate(x,y);
    const warm=1-sm(2.23,2.62,t);
    glow(0,0,124+r*.52,126+r*.4,gold,warm*.39);
    glow(0,0,156+r*.64,108+r*.43,ice,.23);
    const edge=gradient(g.createRadialGradient(0,0,0,0,0,r*1.6),[
      [0,'#abeaff00'],[.29,'#52d8ff00'],[.52,'#348bff45'],[.61,'#64d5ff82'],
      [.64,'#fff6d59a'],[.7,'#88efff44'],[1,'#1a76ff00']]);
    g.fillStyle=edge;g.fillRect(-r*1.61,-r*1.61,3.22*r,3.22*r);
    for(let j=0;j<2;j++){
      const a=-.9+(t-2.1)*4.25+j*PI;
      const col=j?pale:ice;
      for(let k=0;k<5;k++){
        const radius=r*(1+.029*k+.029*sin(a*3+k)),head=a-k*.065;
        ring(0,0,radius,col,k?1.04:2.7,.71-.11*k,head-1.57-.09*k,head);
      }
      const u=cos(a)*r,v=sin(a)*r;
      glow(u,v,53+r*.3,55+r*.23,col,.39);flare(u,v,.23+crest*.32,col,.69);
    }
    flare(0,0,.85*crest+.19,pale,1.54);
    glow(0,0,W*.43,45,ice,.37*crest);
  },'lighter');
}
// Pull back from the same pupil to reveal the dragon. Ease out over the downbeat
// rather than stopping for the beat and starting a second camera move.
function dive(t){
  const age=t-2.47,entry=ease(2.52,3.98,t),charge=ease(3.69,5.19,t);
  const beat=pulse(t,3.673,.22)+pulse(t,4.274,.19)*.27;
  const angle=-.107*(1-entry)+.02*charge-.018*sin(3*age)*(1-charge);
  const roll=sm(3.96,5.34,t)**2;
  const z=1.07+(1-entry)*(.69+.36*sm(2.09,2.88,t))+.19*charge+4.52*roll;
  const {starX,starY}=handCamera(t);
  const drift=sm(2.68,3.93,t);
  const tx=lerp(lerp(starX,-W*.04,drift),0,charge);
  const ty=lerp(lerp(starY,-68,drift),0,charge);
  const baseWidth=max(W,1080*art.tempest.width/art.tempest.height);
  const fx=.455,fy=.44;
  let safe=z;
  for(const ix of signs)for(const iy of signs){
    const dx=ix*W*.5-tx,dy=iy*540-ty;
    const u=dx*cos(angle)+dy*sin(angle),v=dy*cos(angle)-dx*sin(angle);
    safe=max(safe,(abs(u)+1)/(u<0?fx:1-fx)/baseWidth,
                  (abs(v)+1)/(v<0?fy:1-fy)/baseWidth*art.tempest.width/art.tempest.height);
  }
  cover(art.tempest,safe,tx,ty,fx,fy,angle);
  const x=tx,y=ty;
  fill('#010525',.07+.16*(1-entry));
  const intensity=.59*pulse(t,3.68,.24)+.66*pulse(t,4.72,.23);
  layer(.62+.24*intensity,()=>{
    glow(x,y,202*z,157*z,'#00bdff',.56+.23*sin(age*6));
    glow(x,y,52*z,32*z,ice,.62);
    g.save();g.translate(x,y);g.rotate(-.2);
    glow(0,0,875*z,6*z,ice,intensity);
    flare(1,0,1.03*intensity,ice,1.7);g.restore();
    // Wind shears over the camera, with streak length varying by depth.
    g.save();g.rotate(-.39);
    for(let i=0;i<178;i++){
      const p=dust[i],d=.24+1.33*p.r*p.r;
      const u=(fract(p.s+t*d*.46)-.5)*(W*1.8), v=(p.v-.5)*2060;
      if(abs(v)<151&&p.r<.87)continue;
      const l=(35+128*p.d)*d*(1+roll),c=p.z>.84?gold:ice;
      line(u-l,v,u+l*.48,v,c,.45+d*.5,.25+.41*p.v);
      glow(u,v,l,1+d*d*1.1,c,.5);
      if(p.z>.88)diamond(u,v,l*.2,1.7*d,pale,.9);
    }
    g.restore();
  },'lighter');
  const flow=.68*(1-entry)+.29*beat+.78*charge;
  rush(age*.75,x,y,.67+roll*1.7,.13+.38*flow);
  floaters(t,.47,3.2,100);
  vignette(.65+.3*charge);
}

function eyeFocus(t){
  // As the camera approaches focus, the macro detail replaces the wide shot
  // inside the iris first. The same slit remains on axis throughout.
  const connect=sm(4.60,5.08,t);
  const q=sm(4.49,5.18,t),flash=pulse(t,4.846,.158);
  const r=hypot(W*.5,540);
  composite(()=>iris(t),q,()=>gradient(g.createRadialGradient(0,0,0,0,0,r),[
    [0,'#fff'],[.17+connect*.45,'#fff'],[1,'rgba(255,255,255,'+connect+')']]));
  layer(flash,()=>{
    glow(0,0,630,413,'#14acff',.62);
    glow(0,0,72,307,ice,.64);
    g.rotate(-.225);
    glow(0,0,W*.64,56,ice,.69);
    glow(0,0,W*.5,4,pale,.56);
  },'lighter');
}


function iris(t){
  const enter=sm(4.52,5.62,t), intake=sm(5.24,6.59,t), gate=sm(5.83,6.88,t)**2;
  const scale=1.055+.137*enter+.144*intake+1.33*gate;
  const angle=-.016+.04*intake,ox=0,oy=0;
  const [width,height]=cover(art.iris,scale,ox,oy,.503,.489,angle);
  const r=height*.195;
  fill('#000d28',.16+.26*intake);
  layer(.89,()=>{
    g.translate(ox,oy);
    glow(0,0,r*1.84,r*1.58,'#12cdff',.26+.3*intake);
    glow(0,0,r*.27,r*1.63,ice,.16+.79*gate);
    const trigger=sm(5.08,5.66,t);
    layer(trigger*.57,()=>{
      g.rotate(t*.56);
      g.drawImage(brass,-r,-r,2*r,2*r);
      ring(0,0,r*.75,ice,1.35,.68);
    });
    // The slit closes and the stars collapse onto its optical axis.
    g.rotate(angle);
    const half=(.136-.11*intake)*r, length=r*(.74+.28*intake);
    g.beginPath();g.moveTo(0,-length);g.bezierCurveTo(half*.35,-length*.65,half*1.38,-length*.25,half,0);
    g.quadraticCurveTo(half*.31,length*.61,0,length);
    g.quadraticCurveTo(-half*.45,length*.6,-half,0);g.bezierCurveTo(-half*1.38,-length*.25,-half*.35,-length*.65,0,-length);
    path(pale,1.33,.32+trigger*.55);
    flare(-r*.3,r*.18,.8*pulse(t,5.49,.26),pale,1.07);
    for(let i=0;i<154;i++){
      const p=dust[i],length=r*(.3+p.s*.56),size=r*(.03+intake*.23);
      const a=p.a+t*.31;
      line(length*cos(a),length*sin(a),(length+size)*cos(a),(length+size)*sin(a),p.v>.8?pale:ice,.72,.48*trigger*p.r);
    }
  },'lighter');
  floaters(t,.62,-1,120);
  rush(t,0,0,intake*1.7,sm(5.36,6.35,t),true);
  vignette(.89);
  // The blue of the sea turns into her familiar lavender as the gaze changes.
  layer(.77*sm(5.16,6.14,t),()=>fill('#a674ff'),'color');
  const collapse=sm(6.24,6.605,t);
  fill('#010412',collapse);
  layer(1,()=>{
    const thin=sm(6.17,6.59,t);
    glow(0,0,19+15*gate,220+190*gate,ice,.99*thin);
    diamond(0,0,2.1+13*gate,520*thin,ice,thin);
    const point=out(6.58,6.79,t);
    flare(0,0,.16+.54*intake+point*.31,pale,1.2);
  },'lighter');
  if(t>=6.53){
    const a=sm(6.53,6.66,t),b=sm(6.74,6.85,t);
    fill('#010514',a);
    layer(a,()=>{
      glow(0,0,159,95,'#48cdff',.28);
      star(0,0,14+b*12,pale);flare(0,0,.25+.18*sin(t*20)+b*1.19,pale,1.6);
      ring(0,0,13+b*62,ice,1.3,.68);
      glow(0,0,55+b*140,100+b*530,ice,b);
      diamond(0,0,2.2+b*12,110+540*b,pale,.68+b*.32);
    },'lighter');
  }
}


// Hand-lettered capitals, drawn as contours so no network font is required.
const capitals=[
 [94,'M88 5 L89 28 Q84 5 58 5 C30 5 16 24 16 50 C16 77 34 96 59 96 Q83 96 91 72 L89 93 Q78 101 56 101 C21 101 2 80 2 52 C2 20 25 -1 57 -1 Q74 -1 88 5Z'],
 [105,'M53 -1 C84 -1 103 19 103 49 C103 80 81 101 51 101 C21 101 2 81 2 51 C2 19 24 -1 53 -1 Z M50 4 C27 4 16 24 16 47 C16 74 31 96 55 96 C77 96 89 76 89 53 C89 26 75 4 50 4Z'],
 [102,'M0 0H42 C84 0 100 21 100 49 C100 79 77 100 44 100 H0 V98 Q12 98 12 89 V11 Q12 2 0 2 Z M25 6 V87 Q25 95 44 95 C70 95 86 78 86 51 C86 20 67 5 38 5 Z'],
 [80,'M0 0 H72 L71 20 H69 Q68 6 55 6 H25 V46 H50 Q63 46 64 36 H66 V62 H64 Q63 51 50 51 H25 V85 Q25 94 35 94 H56 Q72 94 76 76 H78 L75 100 H0 V98 Q12 98 12 89 V11 Q12 2 0 2Z'],
 [101,'M0 0H40V2Q28 2 35 13L56 44L78 12Q85 2 72 2V0H101V2Q93 2 85 13L59 49L85 87Q92 98 101 98V100H62V98Q74 98 67 87L46 56L23 89Q17 98 30 98V100H0V98Q8 98 16 87L43 51L17 13Q10 2 0 2Z']
].map(([width,p])=>[width,new Path2D(p)]);
function logotype(t,cx,cy,scale){
  const enter=sm(8.81,9.64,t);
  if(!enter)return;
  const reveal=sm(9.32,10.27,t),pulse1=pulse(t,9.47,.17);
  const track=17+11*enter+3*sm(9.5,12.4,t);
  const total=capitals.reduce((acc,c)=>acc+c[0],0)+track*4;
  layer(enter,()=>{
    g.translate(cx,cy);g.scale(scale,scale);
    const q=out(8.75,9.46,t);
    layer(.4*q,()=>glow(0,-36,450,290,'#2568d5',.63),'lighter');
    const s=136*(1.42-.42*q);
    g.drawImage(art.eclipse,-s/2,-165-s/2,s,s);
    layer(pulse1+.5,()=>glow(0,-167,87,87,ice,.38),'lighter');
    const sheen=gradient(g.createLinearGradient(0,-61,0,58),[[0,'#fff4d4'],[.19,'#fffdf8'],[.6,'#f3f7ff'],[.73,'#f8e6b4'],[1,'#d8a464']]);
    let offset=-total/2;
    for(let i=0;i<5;i++){
      const [width,outline]=capitals[i],show=out(8.82+.068*i,9.55+.068*i,t);
      layer(show,()=>{
        const z=1+.19*(1-show);
        g.translate(offset+width*.5,-52+22*(1-show));g.scale(z,z);g.translate(-width*.5,0);
        g.fillStyle=gradient(g.createLinearGradient(0,0,0,100),[[0,'#fff3c9'],[.24,'#fffcf7'],[.5,'#fffefc'],[.76,'#ffedc7'],[1,'#d2a15b']]);
        g.shadowColor='#020c28';g.shadowBlur=12;g.fill(outline,'evenodd');
        g.shadowBlur=0;g.lineWidth=.62;g.strokeStyle='#fffbed';g.stroke(outline);
      });
      offset+=width+track;
    }
    layer(.93*enter,()=>{
      for(const sign of signs){
        const end=sign*lerp(12,247,out(9,9.88,t));
        const c=gradient(g.createLinearGradient(0,0,end,0),[[0,'#ffc986'],[.64,'#fff9cf'],[1,'#fddb9e00']]);
        line(sign*17,87,end,87,c,1);
        diamond(.66*end,87,4,2.5,pale);
      }
      star(0,87,8,pale);
    });
    layer(reveal,()=>{
      g.font='500 30px "Noto Serif SC", "STZhongsong", "SimSun", serif';
      g.fillStyle=sheen;g.textAlign='center';g.textBaseline='middle';
      const advance=52+6*reveal;
      ['白','龙','星','蚀'].forEach((s,i)=>g.fillText(s,advance*(i-1.5)+(i<2?-10:10),137));
      diamond(0,135,3,4.8,'#ffdd96');
    });
    layer(.91*(1-sm(10.05,10.65,t))*sm(9.1,9.46,t),()=>{
      const px=lerp(-339,338,sm(9.13,10.61,t));
      glow(px,-5,67,127,pale,.46);flare(px,-35,.59,pale,1.35);
    },'lighter');
    layer(pulse1,()=>{glow(0,-5,550,5,ice,.75);glow(0,-4,390,89,ice,.32)},'lighter');
  });
}


// The human and dragon forms are registered to their respective palms.
// The star is animated in world space so it can leave the character plane.
function preparePortrait(){
  const p=art.welcome, c=surface(p.width,p.height), k=c.getContext('2d');
  k.drawImage(p,0,0);k.globalCompositeOperation='destination-in';
  k.fillStyle=gradient(k.createLinearGradient(0,0,c.width,0),[
    [0,'#0000'],[.028,'#000d'],[.065,'#000f'],[.96,'#000f'],[1,'#0000']]);
  k.fillRect(0,0,c.width,c.height);
  art.portrait=c;
  const matte=surface(1024,1536), m=matte.getContext('2d');
  m.drawImage(art.dragoness,0,0);m.globalCompositeOperation='source-in';
  m.fillStyle='#130e38';m.fillRect(0,0,1024,1536);art.shadow=matte;
}
const actors={};
function drawPose(id,t,burn=0){
  const close=id==='welcome',human=id==='dawn',s=secondsNow;
  const img=close?art.portrait:art[id];
  if(!(id in actors)){
    try{actors[id]=window.makeEclipseActor?.(id,img)||null}
    catch(e){actors[id]=null;console.warn('Using unaccelerated portrait',e)}
  }
  const offer=pulse(t,8.77,.44)-.4*pulse(t,8.08,.33);
  const phase=phaseAt(s);
  const breath=.82*sin(3*phase+.5)+.18*sin(5*phase-.9);
  const pose={
    breath,wind:human?pulse(t,1.8,.72):pulse(t,7.73,.68),
    liftArm:human?0:ease(7.46,8.29,t)*(1-ease(8.18,8.95,t)),
    nod:(human?.67*pulse(t,1.57,.34):pulse(t,8.65,.26)+.34*pulse(t,9.76,.49))+.22*breath,
    turn:.012*sin(2*phase-.7)+.005*sin(phase-.18)+(human?-.012:.026*offer),
    extend:human?.73*pulse(t,1.31,.38):.88*offer+.27*sin(3*phase-1.36)
  };
  const map=actors[id]?.(g,s,pose,burn);
  if(map)return map;
  g.drawImage(img,0,0);
  if(burn>.001)layer(burn,()=>g.drawImage(art.shadow,0,0));
  return (x,y)=>[x,y];
}
// A normal blink closes faster than it opens. Uneven rests break the
// metronome effect, and the first blink is timed to the release of the star.
function blinkAt(s){
  const lid=(t,v=1)=>sm(-.112*v,0,t)*(1-sm(.026*v,.193*v,t));
  const phase=((s-16.32)%CODA+CODA)%CODA;
  return max(lid(s-12.57,1.27),s<16?0:max(lid(phase>11?phase-CODA:phase),
    lid(phase-4.41,1.08),lid(phase-9.36,.9),.76*lid(phase-9.74,.84)));
}
function hair(t){
  // Loose strands lifted by the same breeze as the drifting motes.
  for(let i=0;i<17;i++){
    const j=i%4,v=i*.72+phaseAt(secondsNow)/.27,d=i<6?-1:1;
    const x0=d===1?985+i*3:600-i*4,y0=d===1?332+j*62:342+i*48;
    const length=d===1?620:576,shift=d===1?(i-8)*42:170+(i-3)*61;
    const strand=gradient(g.createLinearGradient(x0,y0,x0+length*d,y0),
      [[0,'#fffaff00'],[.35,d===1?'#ffe8ce97':'#c7cdff87'],[.7,'#ffffffb0'],[1,'#e8edff00']]);
    g.beginPath();
    for(let k=0;k<=52;k++){
      const f=k/52;
      const x=x0+length*d*f;
      const y=y0+f*shift+(sin(f*7-v*.27-j*.5+1.6)*46*f+sin(7*f-phaseAt(secondsNow)*2+i*.11)*53*f)+sin(f*3)*28;
      g.lineTo(x,y);
    }
    path(strand,i%5===0?2:1,.7);
  }
}
// A soft blink just before she releases the star. Each lid follows the
// perspective and tilt of its own orbital arch, without stretching the face.
function eyelids(blink){
  if(blink<.01)return;
  for(const right of [false,true]){
    g.save();
    if(right){g.translate(882,276);g.rotate(-.294);g.scale(-1,1)}
    else{g.translate(692,318);g.rotate(-.084)}
    const k=blink, tip=-3+5*k, mid=lerp(-19.8,15.2,k);
    const skin=gradient(g.createLinearGradient(0,-20,0,13),[
      [0,right?'#efa99b00':'#d1939c00'],[.2,right?'#de9897':'#b7737f'],[.49,right?'#f7b6ac':'#df9c9b'],[1,right?'#f9c3bd':'#e7afaf']]);
    g.beginPath();g.moveTo(-2,tip);
    g.bezierCurveTo(3,-22,43,-27,70,-6);g.lineTo(70,1);
    g.bezierCurveTo(55,mid*.93,26,mid,-2,tip);
    g.closePath();g.fillStyle=skin;g.fill();
    g.beginPath();g.moveTo(-9,tip-4);g.quadraticCurveTo(-2,tip-2,7,tip-.6);
    g.bezierCurveTo(26,mid-6,54,mid*.93-5,70,1);
    g.bezierCurveTo(53,mid*.93-.3,23,mid+2,7,tip+4.6);
    g.quadraticCurveTo(-4,tip+1,-9,tip-4);
    g.fillStyle=right?'#471f30':'#391c30';g.fill();
    for(let j=0;j<4;j++){
      const u=j*.078+.08,v=1-u;
      const x=3*v*v*u*24+3*v*u*u*54+u**3*70;
      const y=tip*v**3+3*v*v*u*mid+3*v*u*u*mid*.93+u**3;
      g.beginPath();g.moveTo(x+4,y);g.quadraticCurveTo(x-4,y-1,x-8,y-6+9*k);
      path('#4b2238',1.2,.86);
    }
    g.restore();
  }
}
function gesture(t,cx,top,z,age,wide){
  g.save();g.translate(cx,top);g.scale(z,z);
  let hand;
  if(wide){
    g.translate(-521,0);
    const where=drawPose('dragoness',t,1-sm(.017,.296,age));
    layer(.75,()=>{
      for(const [x,y] of [[491,181],[551,166]])glow(...where(x,y),13,10,'#c3a3ff',.47);
      for(const [x,y,s,beat] of [[593,125,.57,7.1],[496,521,.88,7.48],[655,565,.56,7.57],[937,856,.68,7.74],[290,1298,.71,7.46]]){
        const v=pulse(t,beat,.26);if(v>.001)flare(x,y,s*v,pale,.79);
      }
    },'lighter');
    const [hx,hy]=where(394,288);
    hand=[cx+(hx-521)*z,top+hy*z];
  }else{
    g.translate(-786,0);
    const where=drawPose('welcome',t);
    const blink=blinkAt(secondsNow);
    const [x1,y1]=where(731,314),[x2,y2]=where(842,292);
    const angle=Math.atan2(y2-y1,x2-x1)-Math.atan2(-22,111);
    g.save();g.translate(x1,y1);g.rotate(angle);
    const headScale=hypot(x2-x1,y2-y1)/hypot(111,22);
    g.scale(headScale,headScale);g.translate(-731,-314);
    layer(sm(.01,.38,blink),()=>eyelids(blink));
    g.restore();
    layer(1,()=>{
      hair(t);
      const phase=phaseAt(secondsNow);
      const glance=(.42+.23*sin(phase*3)+.38*pulse(t,9.51,.41))*(1-blink);
      for(const [x,y] of [[x1,y1],[x2,y2]]){
        glow(x,y,27,15,'#bb93ff',glance*.43);
        if(blink<.4)star(x-6,y-3,1.5+glance*2,'#ffffff');
      }
      for(const [x,y,size,moment] of [[926,211,.47,8.43],[593,35,.33,9.15],[656,402,.44,9.88],[735,885,.55,10.42],[940,368,.32,10.92],[998,914,.46,11.71],[923,239,.23,12.04]]){
        const v=pulse(t,moment,.228)*(1-sm(12.13,12.39,t));
        if(v>.002)flare(...where(x,y),size*v,pale,.72);
      }
      glow(554,141,194,172,'#908bff',.26+.15*sin(phase*3));
      glow(975,106,173,169,'#ffbf73',.24+.14*sin(phase*2));
    },'lighter');
    const [hx,hy]=where(438,511);
    hand=[cx+(hx-786)*z,top+hy*z];
  }
  g.restore();
  return hand;
}
function passStar(t,palm,target){
  const pathAt=q=>{
    const b=1-q;
    return [lerp(palm[0],target[0],q)+b*q*(250-570*q),lerp(palm[1],target[1],q)-200*b*q*3.4];
  };
  const u=ease(8.46,9.52,t),leave=sm(9.4,9.85,t);
  layer(1-leave,()=>{
    let [x,y]=pathAt(u);y+=sin(6*t)*6*(1-u);
    if(u>0){
      g.save();g.globalAlpha*=sm(0,.16,u);
      for(let i=0;i<8;i++){
        g.beginPath();
        for(let k=0;k<61;k++){
          const s=k/60, q=max(0,u-(1-s)*(.19+.055*i)),[a,b]=pathAt(q);
          g.lineTo(a+cos(q*6+i)*11*(1-s),b+sin(q*11+i)*17*(1-s));
        }
        path(i%3===0?ice:pale, i===0?3:.84,(.94-i*.075)*(1-leave));
      }
      for(let j=0;j<36;j++){
        const p=dust[j],[a,b]=pathAt(max(0,u-.4*p.z));
        const x=a+cos(p.a+t*3)*36*p.z,y=b+sin(p.a+t*3)*44*p.z;
        star(x,y,p.r*4+1,pale);
      }
      g.restore();
    }
    const s=.42+.09*pulse(t,7.51,.18)+.24*pulse(t,8.17,.37)+.47*pulse(t,9.46,.23);
    const prev=g.globalCompositeOperation;
    g.globalCompositeOperation='source-over';
    glow(x,y,183*s,176*s,'#ffaf4f',.66);
    g.globalCompositeOperation=prev;
    flare(x,y,s*.82,pale,.81);
    const reflection=pulse(t,8.219,.070);
    glow(x-4,y+119,224,133,'#ffe1ab',.53*reflection);
    glow(x,y+96,347,11,'#fff4ed',.49*reflection);
    g.globalCompositeOperation='source-over';
    gem(x,y,.77+.23*sin(1.2*t)+.33*u,t);
    g.globalCompositeOperation=prev;
    if(u<.96){
      g.save();g.translate(x,y);g.rotate(t*1.82);
      for(let i=0;i<4;i++){
        g.rotate(PI*.5);ring(0,0,62*s,pale,1.2,.91,.06,1.04);diamond(s*62,0,4,2.3,pale);
      }
      g.restore();
    }
  },'lighter');
  layer(sm(9.13,9.96,t)*.77,()=>{
    for(let j=0;j<8;j++){
      const phase=phaseAt(secondsNow),a=j*TAU/8+phase*2;
      const x=palm[0]+cos(a)*(27+sin(j*5)*16),y=palm[1]+sin(a)*18+sin(j*32+phase*3)*21+11;
      star(x,y,3.1+1.9*sin(phase*3+j),pale);
      glow(x,y,14,14,gold,.65);
    }
    glow(palm[0],palm[1]+27,97,72,'#f9bb72',.46+.18*sin(3*phaseAt(secondsNow)));
  },'lighter');
}
// Swooping streams of energy with variable depth, width and phase.
function stream(t,cy,a,upper=false){
  layer(a,()=>{
    const span=W*1.4,phase=t*1.87;
    for(let j=0;j<16;j++){
      const yj=sin(j*.37)*32,peak=18+j*3.4;
      const hue=j%5===4?'#a6edff':'#ffe2a1';
      const vertex=(f,n)=>{
        const z=.69+.47*sin(f*5+phase*.62+n);
        const y=cy+yj+sin(f*6.7+phase*.78+j*.026)*peak+cos(f*2.91+phase*.36)*166+(f-.5)*220;
        return [(f-.5)*span,y,z];
      };
      const front=fract(t*.36+j*.017),p=vertex(front,0);
      const fade=gradient(g.createLinearGradient(-W/2,0,W/2,0),[
        [0,hue+'00'],[.14,hue+'88'],[.43,hue+'cb'],[.78,hue+'77'],[1,hue+'00']]);
      g.beginPath();
      for(let i=0;i<=84;i++){const v=vertex(i/84,0);g.lineTo(v[0],v[1])}
      path(fade,j%6===0?4:1.25,j%3===0?.82:.45);
      if(j%5===0)glow(p[0],p[1],65,9,hue,.94);
      if(j%4===0)star(p[0],p[1],3.8+p[2]*3,pale);
    }
  },'lighter');
}
function rayFan(t,cx,cy,power){
  layer(power,()=>{
    g.translate(cx,cy);
    for(let i=0;i<139;i++){
      const p=dust[i],a=p.a+.04*sin(t+p.v*6);
      const r=190+p.d*300,len=r+220+p.z*1030;
      const c=p.r>.48?gold:ice;
      const v=pow(.5+.5*sin(p.a*6+t*4),3);
      g.save();g.rotate(a);
      g.beginPath();g.moveTo(r,0);g.lineTo(len,-p.s*p.s*36);g.lineTo(len,p.s*p.s*20);g.closePath();
      g.fillStyle=c;const old=g.globalAlpha;g.globalAlpha*=v*.21;g.fill();g.globalAlpha=old;
      line(r,0,len,0,c,p.z*1.5,v*.71);
      g.restore();
    }
  },'lighter');
}
// Distances from the virtual lens. Start the glide as she takes the
// weight of her wings. Slow to a stop before the star reaches the title.
const approach=[[6.58,1.74],[7.18,1.57],[7.45,1.41],[7.76,.967],
  [8.12,.608],[8.48,.519],[8.82,.498],[9.51,.496],[10.22,.501],[11.96,.496]];
function coronation(t,close=false){
  // Both landscape masters share the same centre and 1920-pixel safe area.
  // The wide cut reveals the extra 120 pixels on either side of the stage.
  const original=W;
  if(aspect>=1.68&&aspect<=2.07)W=max(W,2160);
  try{stage(t,close)}finally{W=original}
}
function stage(t,close){
  const s=secondsNow,phase=phaseAt(s),age=max(.001,t-6.85),move=ease(7.61,9.87,t);
  const release=sm(6.71,7.52,t),zoom=sm(7.23,8.7,t);
  const rest=sm(9.64,11.59,t),layout=min(1920,W);
  const theta=phaseAt(s-DURATION);
  const tide=lerp(t,12.4+1.04*sin(theta),rest);
  const driftX=6.8*sin(phase-.67)+3.6*sin(2*phase+.19);
  const cx=(portrait?0:layout*.217)*move+driftX-24*sin(PI*zoom);
  const wideScale=(1-.013*Number(portrait))/(curve(approach,t)+.0031*sin(2*phase)*rest);
  const z=close?wideScale/1.825:wideScale;
  // Follow the gaze through the two shots, inclining in a shallow arc.
  const eyeY=lerp(-361,-162,sm(.619,2.07,wideScale))+10*(1-release)
    +11*sin(move*PI)+5*sin(3*phase-.29)+3.5*sin(phase);
  const shotTop=eyeY-(close?303:173.5)*z;
  const sunX=cx*.685-8*sin(phase),sunY=-51+move*19-7*sin(phase*2);
  cover(art.horizon,1.12+.17*(1-release)+.054*sm(6.85,12.08,t),-.048*W*move+.004*W*sin(phase),10+3*sin(phase));
  fill('#150d36',.48+.17*move);
  const radius=366+102*(1-release)+95*zoom+17*sin((tide-6.85)*1.31);
  eclipse(sunX,sunY,radius,(tide-6.85)*.32+2.2,.71,0);
  layer(.92,()=>{
    g.translate(sunX,sunY);g.rotate(1.53-.61*release-.061*(tide-6.85));
    const s=radius*1.29;g.drawImage(brass,-s,-s,2*s,2*s);
    ring(0,0,radius*1.31,pale,1.14,.69);
    ring(0,0,radius*1.51,gold,1.35,.77);
    glow(0,0,850,860,'#785ae6',.64);
    glow(-347,-218,490,560,'#4984f2',.68);
    glow(490,-131,620,670,'#ffa34f',.76);
  },'lighter');
  const arc=sin((tide-6.85)*.51);
  orbit(sunX,sunY,779,.79+arc*.09,.8,lerp(age*.46,3.17+theta,rest),gold,.82);
  orbit(sunX,sunY,968,1.23+arc*.1,-.43,lerp(2.5-age*.58,-1.27-theta,rest),ice,.88);
  rayFan(tide,sunX,sunY,.08+(.17+.84*exp(-age*.89))*(1-rest));
  stream(tide,-176,.4*(1-move*.76));
  layer(1,()=>{
    flare(sunX-431,sunY-254,.64+.77*pulse(t,8.33,.77),ice);
    glow(sunX-472,sunY-207,540,380,ice,.43);
    glow(sunX+566,sunY-226,660,440,gold,.66);
  },'lighter');
  floaters(t,.79*(1-rest),1,310);
  embers(phase,rest,false);
  fragments(age*.32-1,sunX,sunY,.64*(1-rest));
  const palm=gesture(t,cx,shotTop,z,age,!close);
  const reach=ease(7.56,8.91,t);
  // The star travels ahead of the hand, registering on the same screen
  // point on both sides of the pearl wipe during the change of pose.
  const follow=close?sm(8.38,8.76,t):1-sm(7.51,7.91,t);
  const hand=[lerp(cx+lerp(-127,-348/1.825,reach)*wideScale,palm[0],follow),
    lerp(eyeY+lerp(114.5,208/1.825,reach)*wideScale,palm[1],follow)];
  if(age<2.44){
    rush(age,0,-80,2,.71*(1-sm(0,1.15,age)));
    fragments(age,0,-56,1-sm(.32,2.44,age),true);
    layer(1-sm(.05,.64,age),()=>{
      const r=950*(1-exp(-age*3.9));
      ring(0,0,r,pale,3.5,.87);ring(0,0,r*1.08,ice,1.7,.8);
    },'lighter');
  }
  stream(tide,458,.58-.23*move-.11*rest);
  const pos=portrait?0:-layout*.265,titleY=portrait?300:9;
  const shade=portrait?
    gradient(g.createLinearGradient(0,-108,0,540),[[0,'#00061b00'],[.56,'#00091eae'],[1,'#000b25fb']]):
    gradient(g.createLinearGradient(-W*.5,0,cx,0),[[0,'#040825c1'],[.32,'#050b2bd8'],[.52,'#09102ddc'],[.68,'#07082726'],[.9,'#0a041100']]);
  fill(shade,move);
  floaters(t+.3,(.87-.27*move)*(1-rest),1.5,133);
  embers(phase,rest,true);
  vignette(.65);
  const size=portrait?min(.83,W/760):min(1.34,layout*.357/610);
  logotype(t,pos,titleY,size);
  const target=[pos,titleY-size*165];
  passStar(t,hand,target);
  if(rest>0)afterglow(s,rest,hand,target);
}
// Particles cross the edge outside the viewport. Integer harmonics make
// position and velocity match at both ends of the 12-second orbit.
function embers(phase,a,front){
  layer(a,()=>{
    for(let i=front?0:84;i<(front?84:288);i++){
      const p=dust[i],q=fract(p.v+phase/TAU);
      const x=(p.z-.5)*(W+380)+132*sin(phase+p.a);
      const y=(.5-q)*1260+39*sin(phase*2+p.a);
      const z=(front?1.47:.98)*(.55+p.s**3*1.87);
      const color=p.r>.58?gold:ice;
      const light=.54+.41*sin(phase*(p.d>.5?2:4)+p.a);
      glow(x,y,z*6,z*6,color,.52*light);
      if(p.r>.76)star(x,y,z*1.45*light,pale);
      else diamond(x,y,.7*z,1.25*z,color,light);
    }
  },'lighter');
}
// A single glint makes the return journey as the motion settles.
function afterglow(s,opacity,palm,target){
  layer(opacity,()=>{
    const a=.5+.5*sin(phaseAt(s)*3-1.2);
    const [x,y]=target;
    glow(x,y,100+28*a,104+22*a,ice,.12+.13*a);
    const phase=(s-DURATION+CODA)%CODA;
    for(const start of [1.36,7.53]){
      const u=unit(start,start+3.39,phase);
      if(u<=0||u>=1)continue;
      for(let i=0;i<20;i++){
        const f=max(0,u-i*.006),q=sm(0,1,f),v=sin(PI*q);
        const px=lerp(palm[0],x,q)-62*v*sin(q*PI*2);
        const py=lerp(palm[1],y,q)-129*v+v*19*sin(q*PI*3);
        const light=(1-i/20)**2*sin(PI*u);
        glow(px,py,11+4*i,9+2*i,i?gold:pale,light*.52);
        if(!i)flare(px,py,.24*light,pale,.75);
      }
      flare(x,y,.36*pulse(u,.85,.09),pale,1.1);
    }
  },'lighter');
}
// The expanding pupil opens onto the transformed silhouette. Keep the light
// local to the slit; the frame no longer flips from black to white in one tick.
function emerge(t){
  const alpha=sm(6.674,7.025,t), swell=ease(6.58,7.21,t);
  const apex=pulse(t,6.856,.147);
  if(alpha<1)iris(t);
  if(alpha>0&&alpha<1)composite(()=>coronation(t),alpha);
  if(alpha>=1)coronation(t);
  layer(apex,()=>{
    glow(0,0,96+W*.51*swell,1060,ice,.84);
    glow(0,0,W*.39,188,pale,.68);
    glow(0,0,W*.69,8+43*swell,ice,.78);
    glow(0,0,22+81*swell,900,pale,.86);
    flare(0,0,1.68,pale,1.13);
    const r=749*swell;
    ring(0,0,r,ice,2,.73);
    ring(0,0,1.08*r,pale,1.1,.68);
  },'lighter');
  fill('#a0d8ff',apex*.095);
}
// Reveal the close drawing along a travelling pearl reflection. The palm,
// astral ring and eyes follow one shared motion through the change of lens.
function refocus(t){
  const u=sm(7.89,8.49,t);
  const k=.21,span=540+W*.5*k+178;
  const centre=lerp(-span,span,u);
  const refl=pulse(t,8.163,.158);
  coronation(t);
  composite(()=>coronation(t,true),1,()=>{
  const d=138/(1+k*k);
    return gradient(g.createLinearGradient(-k*d,centre-d,k*d,centre+d),[
      [0,'#ffff'],[.2,'#fffffff4'],[.47,'#ffffffaa'],[.68,'#ffffff2d'],[1,'#fff0']]);
  });
  layer(refl,()=>{
    g.translate(0,centre);g.rotate(-Math.atan(k));
    glow(0,0,W*.8,201,'#c4baff',.28);
    glow(-376,0,780,29,pale,.56);glow(480,0,830,7,ice,.46);
    glow(0,0,W*.74,4,ice,.2);
  },'lighter');
}


// Playback. The launcher moves its initially hidden webview onto the Codex
// monitor before revealing it. Handshake titles are part of the PS protocol.
function expose(seconds){
  secondsNow=max(0,seconds);
  const t=beatAt(secondsNow);
  g.setTransform(unitScale,0,0,unitScale,frame.width*.5,frame.height*.5);
  g.globalCompositeOperation='source-over';g.globalAlpha=1;
  fill('#010516');
  if(t<3.015){
    awakening(t);
    if(t>=1.96)throughStar(t);
  }else if(t<5.18){
    dive(t);
    if(t>=4.49)eyeFocus(t);
  }else if(t<6.53)iris(t);
  else if(t<7.38)emerge(t);
  else if(t<7.89)coronation(t);
  else if(t<8.49)refocus(t);
  else coronation(t,true);
}
// Short symmetric shutter on the fast travelling shots. Three independent
// evaluations of the camera and effects preserve crisp eyes and text without
// using interpolated frames. Interactive fallback is one evaluation per refresh.
let exposure;
function renderAt(seconds){
  const t=beatAt(seconds);
  const amount=exporting?max(
    sm(2.13,2.36,t)*(1-sm(2.75,2.92,t)),
    sm(3.01,3.19,t)*(1-sm(3.58,3.75,t)),
    sm(4.16,4.45,t)*(1-sm(4.96,5.15,t)),
    sm(7.45,7.67,t)*(1-sm(8.25,8.42,t))
  ):0;
  if(amount<.015){expose(seconds);return}
  if(!exposure||exposure.width!==frame.width||exposure.height!==frame.height){
    exposure=surface(frame.width,frame.height);
  }
  const average=exposure.getContext('2d',{alpha:false});
  const delta=amount/254;
  expose(seconds-delta);average.globalAlpha=1;average.drawImage(frame,0,0);
  expose(seconds+delta);average.globalAlpha=.5;average.drawImage(frame,0,0);
  expose(seconds);g.save();g.resetTransform();g.globalAlpha=.56;
  g.drawImage(exposure,0,0);g.restore();
}
window.renderAt=renderAt;
const body=document.body, sound=$('sound'), pause=$('pause');
const reduce=!exporting&&matchMedia('(prefers-reduced-motion: reduce)').matches;
let paused=false, done=false, blocked=false, playing=false, muted=false, current=0;
let start=0,raf=0,idle=0,last=0,frames=0,totalMs=0;
let tailStart=0;
const movie=$('film'), coda=$('coda');
let tailTimer=0,tailActive=false,tailFailed=false,tailGeneration=0;
const standardCut={file:'Codex-Eclipse.mp4',width:1920,codec:'avc1.64002A'};
const wideCut={file:'Codex-Eclipse-Wide.mp4',width:2160,codec:'avc1.640032'};
let usingMovie=null, posterCut=null, stallTimer=0;
score.volume=movie.volume=.73;
try{muted=localStorage.getItem('codexEclipse.muted')==='1'}catch{}
function controls(){
  const silent=muted||blocked;
  body.classList.toggle('done',done);
  body.classList.toggle('paused',paused);
  sound.classList.toggle('silent',silent);
  sound.querySelector('span').hidden=!blocked||done||muted;
  sound.title=silent?'开启声音 (M)':'静音 (M)';
  sound.setAttribute('aria-label',sound.title);
  pause.title=paused?'继续 (空格)':'暂停 (空格)';
  pause.setAttribute('aria-label',pause.title);
  $('exit').hidden=!preview||!done;
  $('screen').hidden=preview||launch||!document.fullscreenEnabled;
  pause.hidden=launch;
  sound.hidden=launch&&reduce;
}
function wake(){
  body.classList.remove('idle');
  clearTimeout(idle);
  if(!paused&&(!blocked||done))idle=setTimeout(()=>body.classList.add('idle'),done?2600:1250);
}
function playSound(){
  if(usingMovie||muted||paused||done||!playing||reduce&&launch)return;
  score.currentTime=current;
  score.play().then(()=>{
    if(!playing||paused||done||muted){score.pause();return}
    if(abs(score.currentTime-current)>.066)score.currentTime=current;
    blocked=false;controls();wake();
  }).catch(error=>{
    if(error.name==='AbortError')return;
    blocked=true;controls();wake();
  });
}
// The pre-rendered cut carries its own synchronized AAC track. Its source
// is requested only on a compatible viewport, never during offline export.
function selectMovie(){
  const ratio=innerWidth/innerHeight;
  if(exporting||reduce||flags.has('live')||ratio<1.68||ratio>2.07)return null;
  const cut=ratio<=1.88?standardCut:wideCut;
  return !cut.failed&&movie.canPlayType('video/mp4; codecs="'+cut.codec+', mp4a.40.2"')?cut:null;
}
function prepareMovie(cut){
  if(!cut||movie.getAttribute('src')===cut.file)return;
  movie.preload='auto';movie.src=cut.file;
  if(!coda.hasAttribute('src')&&!tailFailed){
    coda.muted=true;coda.preload='auto';coda.src='Codex-Eclipse-Coda.mp4';
  }
}
function paintFramed(seconds,cut){
  if(!cut)return renderAt(seconds);
  // Match the master's camera and centre crop at the splice. Reframing
  // to the exact browser aspect here would shift the character and title.
  const width=W, ratio=aspect, scale=unitScale, vertical=portrait;
  try{
    W=cut.width;aspect=W/H;portrait=false;
    unitScale=max(frame.width/W,frame.height/H);
    renderAt(seconds);
  }finally{
    W=width;aspect=ratio;unitScale=scale;portrait=vertical;
  }
}
// In software compositors a nearly 4K video stretch can cost more than the
// decode. Only after sustained frame loss, copy decoded frames at their native
// size and leave the large, inexpensive nearest-neighbour stretch to CSS.
// This never changes the soundtrack clock, the film crop or the encoded files.
let blit=null, blitSource=null, videoTick=0, sampleQuality=null;
function resetBlit(){
  if(videoTick)blitSource?.cancelVideoFrameCallback(videoTick);
  videoTick=0;sampleQuality=null;
  blit?.remove();blit=null;
  if(blitSource)blitSource.style.opacity='';
  blitSource=null;
}
function samplePlayback(video){
  if(video===movie?!usingMovie:!tailActive)return;
  if(paused||blit||!video.requestVideoFrameCallback||!video.getVideoPlaybackQuality)return;
  const dpr=devicePixelRatio||1;
  if(innerWidth*innerHeight*dpr*dpr<4200000 || innerHeight*dpr<1400)return;
  const q=video.getVideoPlaybackQuality();
  if(!sampleQuality){sampleQuality=q;return}
  const count=q.totalVideoFrames-sampleQuality.totalVideoFrames;
  if(count<0){sampleQuality=q;return}
  if(count<24)return;
  const dropped=q.droppedVideoFrames-sampleQuality.droppedVideoFrames;
  sampleQuality=q;
  if(dropped<count*.18||video.readyState<2||video===movie&&video.currentTime>DURATION-1)return;
  useBlit(video);
}
function useBlit(video){
  const screen=surface(video.videoWidth,video.videoHeight), ctx=screen.getContext('2d',{alpha:false});
  if(!ctx)return;
  screen.setAttribute('aria-hidden','true');
  screen.style.cssText='position:fixed;inset:0;pointer-events:none;object-fit:cover;image-rendering:pixelated';
  function present(){
    if(blit!==screen)return;
    try{
      ctx.drawImage(video,0,0);
      videoTick=video.requestVideoFrameCallback(present);
    }catch{resetBlit()}
  }
  blit=screen;blitSource=video;present();
  if(blit){
    screen.style.transform=video.style.transform;
    video.before(screen);
    video.style.opacity='0';
  }
}
function stopMovie(){
  clearTimeout(stallTimer);usingMovie=null;movie.pause();movie.hidden=true;resetBlit();
}
function switchToCanvas(failed){
  if(!usingMovie)return;
  if(failed)usingMovie.failed=true;
  current=min(movie.currentTime||0,DURATION);
  stopMovie();
  renderAt(current);
  if(playing&&!paused){
    start=performance.now()-current*1000;last=0;playSound();raf=requestAnimationFrame(step);
  }
}
function watchMovie(){
  clearTimeout(stallTimer);
  if(usingMovie&&!paused)stallTimer=setTimeout(()=>switchToCanvas(true),1800);
}
function runMovie(){
  movie.muted=muted||blocked;
  sampleQuality=movie.getVideoPlaybackQuality?.();
  watchMovie();
  movie.play().then(()=>{
    if(!usingMovie||paused||done)return;
    movie.hidden=false;watchMovie();
  }).catch(error=>{
    if(!usingMovie||paused||done||error.name==='AbortError')return;
    if(error.name==='NotAllowedError'&&!movie.muted){
      blocked=true;controls();wake();runMovie();
    }else switchToCanvas(true);
  });
}
movie.onloadedmetadata=()=>{
  const cut=movie.getAttribute('src')===wideCut.file?wideCut:standardCut;
  if(!Number.isFinite(movie.duration)||abs(movie.duration-DURATION)>.15||
      movie.videoWidth!==cut.width||movie.videoHeight!==1080){
    cut.failed=true;
    if(usingMovie===cut)switchToCanvas(true);
  }
};
movie.onerror=()=>{
  if(usingMovie)switchToCanvas(true);
  else if(movie.hasAttribute('src'))(movie.getAttribute('src')===wideCut.file?wideCut:standardCut).failed=true;
};
movie.ontimeupdate=()=>{watchMovie();samplePlayback(movie)};
movie.onended=()=>{if(usingMovie&&!paused&&movie.ended)finish()};
function toggleSound(){
  muted=!blocked&&!muted;blocked=false;
  try{localStorage.setItem('codexEclipse.muted',muted?'1':'0')}catch{}
  if(usingMovie){
    movie.muted=muted;
    if(!paused&&movie.paused)runMovie();
  }else if(muted)score.pause();else playSound();
  controls();wake();
}
// Preserve the 16:9 camera's centre crop when the window is wider than
// that master. At 2:1, the loop and film are already the same size.
function fitCoda(){
  const zoom=max(innerWidth/posterCut.width,innerHeight/1080)/max(innerWidth/2160,innerHeight/1080);
  coda.style.transform=zoom>1.000001?'scale('+zoom+')':'';
}
function stopCoda(){
  ++tailGeneration;tailActive=false;clearTimeout(tailTimer);
  if(blitSource===coda)resetBlit();
  coda.hidden=true;coda.pause();
}
function canvasTail(){
  if(!done||reduce||!tailActive)return;
  const elapsed=coda.currentTime||0;
  stopCoda();
  tailStart=performance.now()-elapsed*1000;
  cancelAnimationFrame(raf);continueScene(performance.now());
}
function watchCoda(){
  clearTimeout(tailTimer);
  if(tailActive)tailTimer=setTimeout(canvasTail,1800);
}
coda.ontimeupdate=()=>{watchCoda();samplePlayback(coda)};
coda.onerror=()=>{tailFailed=true;canvasTail()};
coda.onloadedmetadata=()=>{
  if(coda.videoWidth!==2160||coda.videoHeight!==1080||!Number.isFinite(coda.duration)||abs(coda.duration-CODA)>.05){
    tailFailed=true;canvasTail();
  }
};
function enterTail(fast){
  if(reduce)return;
  if(!posterCut||tailFailed||!coda.hasAttribute('src')){
    tailStart=performance.now();raf=requestAnimationFrame(continueScene);return;
  }
  const generation=++tailGeneration;
  tailActive=true;fitCoda();watchCoda();
  if(coda.currentTime>0)coda.currentTime=0;
  sampleQuality=coda.getVideoPlaybackQuality?.();
  coda.play().then(()=>{
    if(!done||!tailActive||generation!==tailGeneration)return;
    coda.hidden=false;
    if(fast&&coda.readyState>=2&&coda.requestVideoFrameCallback&&!blit)useBlit(coda);
    watchCoda();
  }).catch(()=>{if(generation===tailGeneration)canvasTail()});
}
function finish(){
  if(done)return;
  clearTimeout(idle);cancelAnimationFrame(raf);score.pause();
  playing=false;paused=false;done=true;current=DURATION;
  // Transfer the master camera and its exact time to the living end scene.
  // The host can begin the fade as soon as it is ready, independently of rAF.
  posterCut=usingMovie;
  const fast=!!blit;
  // Hold the decoded first frame between video layers. This avoids a
  // graphics context startup at the splice on slower computers.
  if(posterCut&&!tailFailed&&coda.readyState>=2&&coda.currentTime<.017){
    const scale=max(frame.width/posterCut.width,frame.height/1080);
    g.setTransform(scale,0,0,scale,frame.width*.5,frame.height*.5);
    g.drawImage(coda,-1080,-540);
  }else paintFramed(current,posterCut);
  stopMovie();controls();enterTail(fast);
  if(launch){
    body.classList.add('waiting');document.title='CodexAnimationFinished';
  }else wake();
}
function continueScene(now){
  if(!done||reduce)return;
  current=DURATION+max(0,now-tailStart)/1000;
  paintFramed(current,posterCut);
  raf=requestAnimationFrame(continueScene);
}
function step(now){
  if(!playing||paused)return;
  current=max(0,(now-start)/1000);
  if(current>=DURATION){finish();return}
  // Reduce the backing-store size on constrained integrated GPUs. Never slow
  // down the clock or stretch the music, even when a frame is missed.
  if(last&&now>last&&now-last<200){totalMs+=now-last;frames++}
  if(frames>=20){
    if(totalMs/frames>30&&resolution>.69&&frame.width*frame.height>1000000){
      resolution*=.82;resize();
    }
    totalMs=frames=0;
  }
  last=now;
  renderAt(current);raf=requestAnimationFrame(step);
}
function play(explicit=false){
  cancelAnimationFrame(raf);score.pause();stopCoda();stopMovie();
  if(coda.readyState&&coda.currentTime>0)coda.currentTime=0;
  posterCut=null;
  body.classList.remove('waiting');
  playing=true;paused=done=false;last=frames=totalMs=current=0;controls();wake();
  if(reduce&&!explicit){
    if(launch){body.classList.add('waiting');renderAt(DURATION);setTimeout(finish,720)}
    else finish();
    return;
  }
  usingMovie=selectMovie();
  paintFramed(0,usingMovie);
  if(usingMovie){
    prepareMovie(usingMovie);
    if(movie.currentTime>0)movie.currentTime=0;
    runMovie();
  }else{
    start=performance.now();playSound();raf=requestAnimationFrame(step);
  }
}
function togglePause(){
  if(launch||!ready)return;
  if(done)return play(true);
  if(!playing)return;
  paused=!paused;
  if(usingMovie){
    if(paused){clearTimeout(stallTimer);movie.pause()}else runMovie();
  }else if(paused){cancelAnimationFrame(raf);score.pause()}
  else {start=performance.now()-current*1000;last=0;playSound();raf=requestAnimationFrame(step)}
  controls();wake();
}
function escape(){
  if(preview){
    cancelAnimationFrame(raf);score.pause();stopCoda();stopMovie();document.title='CodexAnimationExit';window.close();return;
  }
  if(ready)finish();
}
async function fullScreen(){
  if(launch||preview)return;
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{}
}
function arm(){
  let hiddenOnce=document.hidden,prepared=false,armed=false,started=false,geometry='',stable=performance.now();
  const onVisibility=()=>{
    if(started||done)return;
    if(document.hidden){
      hiddenOnce=true;
      if(prepared){armed=true;document.title='CodexAnimationArmed'}
      else document.title='CodexAnimationReady';
    }else if(armed){
      started=true;clearInterval(watch);document.removeEventListener('visibilitychange',onVisibility);
      resize();play();document.title='CodexAnimationPlaying';
    }else if(hiddenOnce&&!prepared){
      const left=screen.availLeft??0,top=screen.availTop??0;
      const vw=min(screenX+outerWidth,left+screen.availWidth)-max(screenX,left);
      const vh=min(screenY+outerHeight,top+screen.availHeight)-max(screenY,top);
      if(vw<100||vh<100)return;
      const next=[screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight,devicePixelRatio].join(',');
      if(next!==geometry){geometry=next;stable=performance.now()}
      if(performance.now()-stable>=700){
        prepared=true;resize();
        const cut=selectMovie();
        prepareMovie(cut);paintFramed(reduce?DURATION:0,cut);
        requestAnimationFrame(()=>requestAnimationFrame(()=>{if(!armed&&!done)document.title='CodexAnimationPrepared'}));
      }
    }
  };
  const watch=setInterval(onVisibility,100);
  document.addEventListener('visibilitychange',onVisibility);onVisibility();
}
function wire(){
  sound.onclick=toggleSound;pause.onclick=togglePause;
  $('skip').onclick=finish;$('replay').onclick=()=>play(true);$('exit').onclick=escape;$('screen').onclick=fullScreen;
  frame.onclick=()=>{if(blocked&&!done)toggleSound();else if(!launch)togglePause()};
  document.addEventListener('pointermove',wake,{passive:true});
  document.addEventListener('keydown',e=>{
    if(e.repeat||e.altKey||e.metaKey||e.ctrlKey)return;
    const key=e.key.toLowerCase();
    if(key==='escape')escape();
    if(key==='m')toggleSound();
    if(!launch&&key==='r')play(true);
    if(key==='f')fullScreen();
    if(key===' '&&e.target.tagName!=='BUTTON'){e.preventDefault();togglePause()}
  });
  window.addEventListener('resize',()=>{
    resize();
    const cut=selectMovie();
    if(blit)resetBlit();
    if(tailActive){
      if(!cut){posterCut=null;canvasTail()}
      else{posterCut=cut;fitCoda()}
      return;
    }
    if(usingMovie&&cut!==usingMovie)switchToCanvas(false);
    else if(ready&&!usingMovie){
      if(done&&cut!==posterCut)posterCut=null;
      paintFramed(current,done?posterCut:null);
    }
  });
  window.addEventListener('pagehide',()=>{score.pause();stopCoda();stopMovie();cancelAnimationFrame(raf)});
}
window.filmReady=(async()=>{
  if(exporting)body.className='render';
  if(!launch)prepareMovie(selectMovie());
  await Promise.all(['horizon','tempest','dawn','dragoness','welcome','iris','eclipse'].map(async id=>{
    const img=new Image();img.src=window.eclipseTextures?.[id]||'art/'+id+(id==='eclipse'?'.svg':'.png');
    await img.decode();art[id]=img;
  }));
  await document.fonts.ready;
  resize();makeSun();preparePortrait();
  delete window.eclipseTextures;
  ready=true;
  if(exporting){window.addEventListener('resize',resize);return}
  wire();if(launch)arm();else play();
})();
window.filmReady.catch(e=>{
  if(launch){document.title='CodexAnimationFinished';window.close()}
  else {
    $('notice').textContent='无法载入动画素材，请完整解压并保留 art 文件夹。';
    $('notice').hidden=false;
    if(preview)document.addEventListener('keydown',e=>{if(e.key==='Escape')escape()});
  }
  console.error(e);
});
})();

