/* The camera looks down +Z toward the viewer at focal distance F. Each
   portrait has its own measurements in the source painting. Bind against
   the rest camera first, then articulate around the neck, arm and wing
   sockets in 3D. This keeps the eyes, fingertips and fabric registered. */
(()=>{
'use strict';
const {sin,cos,abs,max,min,hypot}=Math;
const smooth=(a,b,x)=>{const u=max(0,min(1,(x-a)/(b-a)));return u*u*(3-2*u)};
const atlas={
  dawn:     {w:1024,h:1536,ox:521,neck:237,ax:462,ay:275,px:384,py:386,wing:0},
  dragoness:{w:1024,h:1536,ox:521,neck:237,ax:462,ay:275,px:399,py:379,wing:1},
  welcome:  {w:1536,h:1024,ox:786,neck:428,ax:657,ay:475,px:441,py:627,wing:1}
};
const vertex=`#version 300 es
layout(location=0) in vec2 coord;
layout(location=1) in vec2 texcoord;
out vec2 uv;
void main(){
  gl_Position=vec4(coord,0.,1.);
  uv=texcoord;
}`;
const fragment=`#version 300 es
precision highp float;
uniform sampler2D painted;
uniform float silhouette;
in vec2 uv;
out vec4 outputColor;
void main(){
  vec4 c=texture(painted,uv);
  outputColor=vec4(mix(c.rgb,vec3(.0745,.0549,.2196)*c.a,silhouette),c.a);
}`;
// Depth is measured from the collar. The hand reaches beyond the chest,
// the wing tips are behind the shoulders and the hair hangs in between.
function bind(m,x,y){
  const {w,ox,neck,ax,ay,px,py}=m;
  const k=w===1536?1:.56, dx=(x-ox)/k, dy=(y-neck)/k;
  const neckWeight=smooth(42,-64,dy)*smooth(357,183,abs(dx));
  const reach=1-smooth(110,239,hypot((x-px)/k,(y-py)/k));
  const u=max(0,min(1,((x-ax)*(px-ax)+(y-ay)*(py-ay))/((px-ax)**2+(py-ay)**2)));
  const arm=max(reach,(1-smooth(56,172,hypot(x-ax-u*(px-ax),y-ay-u*(py-ay))/k))*u);
  const outer=smooth(233,571,abs(dx)),hi=smooth(-212,34,dy);
  const wing=m.wing*smooth(247,388,abs(dx))*smooth(-187,-78,dy)*(1-smooth(149,403,dy))*(1-arm);
  const cloth=smooth(358,1188,dy)*smooth(110,354,abs(dx))*(1-arm);
  const loose=(1-neckWeight)*(1-arm)*(1-wing)*outer*(1-smooth(360,848,dy));
  const z=k*(156*arm-168*wing-74*loose+57*neckWeight+31*(1-outer)*hi);
  const f=2040*k, perspective=1-z/f;
  return {x,y,a:(x-ox)*perspective,b:(y-neck)*perspective,z,neckWeight,arm,wing,cloth,loose,
    lift:1-smooth(20,794,dy),hem:(1-smooth(154,320,abs(dx)))*smooth(726,1500,dy),
    delay:(abs(dx)*.00235+dy*.0028),side:dx<0?-1:1};
}
function skeleton(m){
  const points=[],indices=[];
  const nx=m.w/16,ny=m.h/16;
  for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++){
    points.push(bind(m,x*16,y*16));
    if(y<ny&&x<nx){
      const a=y*(nx+1)+x,b=a+nx+1;
      indices.push(a,b,a+1,b,b+1,a+1);
    }
  }
  const vertices=new Float32Array(points.length*4);
  points.forEach((p,i)=>{vertices[i*4+2]=p.x/m.w;vertices[i*4+3]=p.y/m.h});
  return {vertices,points,indices:new Uint16Array(indices)};
}
function actor(name,img){
  const m=atlas[name], close=name==='welcome';
  const k=close?1:.56, f=2040*k;
  const canvas=document.createElement('canvas'),pad=34;
  canvas.width=m.w+2*pad;canvas.height=m.h+2*pad;
  const gl=canvas.getContext('webgl2',{alpha:true,depth:false,antialias:false,premultipliedAlpha:true});
  if(!gl)return null;
  const program=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const burn=gl.getUniformLocation(program,'silhouette');
  const {points,vertices,indices}=skeleton(m);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,vertices.byteLength,gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
  for(const i of [0,1]){
    gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,2,gl.FLOAT,false,16,8*i);
  }
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
  function draw(g,sec,pose,shade){
    if(gl.isContextLost())return null;
    const {nod,extend,turn,breath,wind,liftArm}=pose;
    const yaw=(close?.264:-.42)*liftArm;
    const sy=sin(yaw),cy=cos(yaw);
    const pitch=-.034*nod+.009*breath;
    const sp=sin(pitch),cp=cos(pitch), sr=sin(turn),cr=cos(turn);
    const phase=sec*Math.PI/6;
    const flap=.10*sin(2*phase-.9)+.043*sin(5*phase-1.36)+wind*.093;
    const ca=cos(flap),sa=sin(flap);
    const handAngle=.034*extend+.011*sin(3*phase-.57);
    const ha=sin(handAngle),hc=cos(handAngle);
    // Project once, analytically. The same function places the lash line
    // and catchlights in the face's local coordinate system.
    function project(p,out,i){
      const {a,b,z,neckWeight:n,wing,arm,side}=p;
      let x=a,y=b,d=z;
      if(n>0){
        const yy=b*cp-z*sp;
        x+=n*(a*(cr-1)-yy*sr);
        y+=n*(a*sr+yy*cr-b+7*k*nod);
        d+=n*(b*sp+z*(cp-1)+6*k*nod);
      }
      if(wing>0){
        const r=abs(a)-204*k;
        x+=side*wing*(r*(ca-1)-z*sa);
        d+=wing*(r*sa+z*(ca-1));
        y-=wing*(r*.62*sa+9*k*breath+(close?-48:31)*liftArm);
      }
      if(arm>0){
        const rx=a+m.ox-m.ax,ry=b+m.neck-m.ay;
        x+=arm*((hc-1)*rx-ha*ry);
        y+=arm*(ha*rx+(hc-1)*ry-6*k*extend);
        // Swing the forearm out of the shoulder. The two camera views
        // meet mid-gesture, while the palm turns up to let go of the star.
        x+=arm*(rx*(cy-1)+z*sy);
        y+=arm*(close?18:-15)*liftArm;
        d+=arm*(51*k*extend+z*(cy-1)-rx*sy);
      }
      // The hem and long locks lag the shoulders, with the weight spreading
      // down the strand. Grounded feet keep their original contact point.
      if(p.loose+p.cloth>0){
        const wave=sin(3*phase-p.delay)+.43*sin(5*phase-.7*p.delay);
        x+=k*(p.loose*(wave*10+12*wind)+p.cloth*(13*wave+21*wind));
        y+=k*(p.loose*6-p.cloth*7)*cos(3*phase-p.delay);
      }
      y-=k*breath*(6.1*p.lift+1.3*n);
      x+=k*(1-p.hem)*p.lift*1.55*sin(2*phase+.24);
      const q=f/(f-d);
      out[i]=m.ox+x*q;out[i+1]=m.neck+y*q;
    }
    const v=[0,0];
    for(let i=0;i<points.length;i++){
      project(points[i],v,0);
      vertices[i*4]=(v[0]+pad)*2/canvas.width-1;
      vertices[i*4+1]=1-(v[1]+pad)*2/canvas.height;
    }
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,vertices);gl.uniform1f(burn,shade);
    gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
    g.drawImage(canvas,-pad,-pad);
    return (x,y)=>{const dst=[0,0];project(bind(m,x,y),dst,0);return dst};
  }
  return draw;
}
window.makeEclipseActor=actor;
})();
