/* Brick Kiln Management System - 3D opening animation. Plain WebGL2, no libraries.
   Everything is drawn from a single clock t (seconds), so any moment can be re-rendered exactly. */
(function () {
'use strict';
const boot = window.BKIntro;
if (!boot || boot.over) return;
const root = boot.el;
const canvas = root.querySelector('canvas');
const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
if (!gl) return boot.end();

const small = Math.min(innerWidth, innerHeight) < 600 || matchMedia('(pointer: coarse)').matches;
const Q = small
  ? { dust: 2200, smoke: 9, shadow: 1024, maxPix: 2.1e6, dpr: 2, yard: 0.6 }
  : { dust: 7000, smoke: 16, shadow: 2048, maxPix: 8.3e6 /* 4K */, dpr: 2, yard: 1 };

const DUR = 9.5;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => { t = clamp(t); return t * t * (3 - 2 * t); };
const span = (t, a, b) => ease((t - a) / (b - a));
const rnd = i => { const v = Math.sin(i * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };

/* ---------- shaders ---------- */
const NOISE = `
float h3(vec3 p){p=fract(p*.3183099+vec3(.1,.2,.3));p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float vn(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){return vn(p)*.55+vn(p*2.13)*.3+vn(p*4.37)*.15;}`;

const LIGHT = `
uniform vec3 uCam,uSun,uFog,uGlowPos;uniform float uFogD,uEnv,uFire,uFade,uOpen;uniform vec2 uRes;uniform mat4 uLight;uniform highp sampler2DShadow uShadow;
float shadow(vec3 w,vec3 n){vec4 l=uLight*vec4(w+n*.03,1.);vec3 p=l.xyz/l.w*.5+.5;
 if(p.x<0.||p.x>1.||p.y<0.||p.y>1.||p.z>1.)return 1.;float s=0.,px=1./float(textureSize(uShadow,0).x);
 for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)s+=texture(uShadow,vec3(p.xy+vec2(x,y)*px*1.3,p.z-.0015));return s/9.;}
vec3 bump(vec3 n,vec3 p,float f,float k){float e=.6/f;float a=fbm(p*f);
 vec3 g=vec3(fbm((p+vec3(e,0,0))*f),fbm((p+vec3(0,e,0))*f),fbm((p+vec3(0,0,e))*f))-a;return normalize(n-(g-n*dot(g,n))*k);}
vec3 shade(vec3 alb,vec3 n,vec3 w,float rough,vec3 emit){
 vec3 V=normalize(uCam-w),H=normalize(V+uSun);float nl=max(dot(n,uSun),0.),sh=shadow(w,n);
 vec3 sun=mix(vec3(2.4,2.05,1.8),vec3(2.7,1.7,1.0),uEnv);
 vec3 amb=mix(vec3(.16,.15,.17),vec3(.34,.29,.36),uEnv)*(n.y*.5+.5)+mix(vec3(.07,.035,.03),vec3(.2,.09,.04),uEnv)*(.5-n.y*.5);
 vec3 c=alb*(amb+sun*nl*sh);
 c+=sun*pow(max(dot(n,H),0.),mix(90.,8.,rough))*(1.-rough)*.6*sh;
 float rim=pow(1.-max(dot(n,V),0.),3.);c+=vec3(.9,.38,.16)*rim*.22*max(dot(n,normalize(vec3(.6,.3,-.8))),0.);
 vec3 gd=uGlowPos-w;float d2=dot(gd,gd);c+=alb*vec3(3.,1.1,.25)*uFire*max(dot(n,normalize(gd)),0.)/(1.+d2*.09);
 c+=emit;float f=1.-exp(-pow(length(uCam-w)*uFogD,2.));c=mix(c,uFog,f);return c;}
vec3 reveal_(vec3 c,vec3 w){vec2 q=gl_FragCoord.xy/uRes*2.-1.;q.x*=uRes.x/uRes.y;
 vec3 ch=vec3(.0085,.0080,.0095)+vec3(.035,.016,.010)*exp(-dot(q,q)*1.6); return mix(ch,c,uOpen);}
vec3 out_(vec3 c){c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);c=pow(clamp(c,0.,1.),vec3(1./2.2));return mix(c,vec3(.055,.035,.030),uFade);}`;

/* instanced solids: rounded boxes, tapered cylinders, prisms */
const VS_OBJ = `#version 300 es
precision highp float;
layout(location=0)in vec3 aS;layout(location=1)in vec3 aO;
layout(location=2)in vec3 iP;layout(location=3)in vec3 iS;layout(location=4)in vec3 iR;layout(location=5)in vec3 iC;layout(location=6)in vec4 iM;
uniform mat4 uVP;uniform int uShape;
out vec3 vW,vN,vC,vL;out vec4 vM;
mat3 rot(vec3 r){vec3 c=cos(r),s=sin(r);return mat3(c.y,0,-s.y,0,1,0,s.y,0,c.y)*mat3(1,0,0,0,c.x,s.x,0,-s.x,c.x)*mat3(c.z,s.z,0,-s.z,c.z,0,0,0,1);}
void main(){vec3 p,n;
 if(uShape==0){float r=min(iM.w,min(iS.x,min(iS.y,iS.z))*.5);n=normalize(aS*aO);p=aS*(iS*.5-r)+n*r;}
 else if(uShape==1){float k=mix(1.,iM.w,aS.y+.5);p=vec3(aS.x*iS.x*k,aS.y*iS.y,aS.z*iS.z*k);
   n=aO.y!=0.?vec3(0,aO.y,0):normalize(vec3(aO.x/iS.x,(1.-iM.w)*.5*iS.x/iS.y/max(iS.x,.01),aO.z/iS.z));}
 else{p=aS*iS;n=normalize(aO/iS);}
 mat3 m=rot(iR);vec3 w=m*p+iP;vW=w;vN=m*n;vC=iC;vM=iM;vL=p;gl_Position=uVP*vec4(w,1.);}`;
const FS_OBJ = `#version 300 es
precision highp float;precision highp sampler2DShadow;
in vec3 vW,vN,vC,vL;in vec4 vM;out vec4 o;
${NOISE}${LIGHT}
void main(){vec3 n=normalize(vN),alb=vC,emit=vec3(0);float rough=.9;int mt=int(vM.x+.5);vec3 sp=vL+vM.z*7.3;
 if(mt==0){float g=fbm(sp*9.),sp2=vn(sp*34.);alb*=.72+g*.56;alb=mix(alb,alb*vec3(.55,.45,.45),smoothstep(.62,.82,fbm(sp*3.+4.)));
   alb*=1.-.35*smoothstep(.72,.9,sp2);alb+=.09*smoothstep(.8,.95,vn(sp*57.));n=bump(n,sp,16.,.55);}
 else if(mt==1||mt==6){float u,v=vW.y;
   if(mt==6){u=atan(vL.z,vL.x)*1.9;}else u=abs(n.x)>abs(n.z)?vW.z:vW.x;
   vec2 b=vec2(u/.62,v/.22);b.x+=mod(floor(b.y),2.)*.5;vec2 f=fract(b),id=floor(b);
   float m=step(.05,f.x)*step(.11,f.y);float aa=clamp(length(fwidth(b))*1.4,0.,1.);
   alb*=.7+.6*h3(vec3(id,1.));alb=mix(vec3(.36,.24,.18),alb,mix(m,.85,aa));alb*=.8+.4*fbm(vW*2.);
   if(mt==6){alb*=1.-.55*smoothstep(.55,1.,vL.y/max(vM.y,1.)+.5);}}
 else if(mt==2){alb*=.85+.3*fbm(vW*3.);rough=.6;}
 else if(mt==3){float g=fbm(vW*.45),d=fbm(vW*5.);alb*=.6+g*.7;alb*=.85+.3*d;n=bump(n,vW,3.,.3);}
 else if(mt==4){float c=sin(vW.x*14.);n=normalize(n+vec3(cos(vW.x*14.)*.3,0,0));alb*=.82+.12*c+.25*fbm(vW*2.);rough=.45;}
 else if(mt==5){float fl=fbm(vec3(vW.x*3.,vW.y*4.-vM.z,uFire*9.));emit=mix(vec3(1.,.16,.02),vec3(1.6,.85,.2),fl)*(uFire*1.6)*(1.-smoothstep(-.1,.55,vL.y));alb=vec3(.02);}
 o=vec4(out_(reveal_(shade(alb,n,vW,rough,emit),vW)),1.);}`;
const VS_DEPTH = VS_OBJ.replace('uniform mat4 uVP;', 'uniform mat4 uVP;');
const FS_DEPTH = `#version 300 es
precision mediump float;out vec4 o;void main(){o=vec4(1);}`;

/* the hero: one dense cube that morphs from a lump of clay into a moulded brick */
const VS_HERO = `#version 300 es
precision highp float;
layout(location=0)in vec3 aP;uniform mat4 uVP;uniform float uMorph,uGrow,uSpin,uTime;uniform vec3 uPos;
out vec3 vW,vL,vN;
${NOISE}
vec3 shape(vec3 aP){vec3 d=normalize(aP);
 float lump=.40+.17*fbm(d*2.3+uTime*.12)+.05*vn(d*7.);vec3 clay=d*lump*vec3(1.2,.82,.95);
 vec3 half_=vec3(.5,.17,.24);float r=.022;vec3 c=aP*half_,in_=clamp(c,-half_+r,half_-r);vec3 br=in_+normalize(c-in_+1e-5)*r;
 br+=normalize(c-in_+1e-5)*(vn(br*26.)-.5)*.007;
 if(aP.y>.99){vec2 q=abs(br.xz)/vec2(.3,.1);float frog=1.-smoothstep(.86,1.05,pow(pow(q.x,6.)+pow(q.y,6.),1./6.));br.y-=frog*.035;}
 float m=smoothstep(0.,1.,clamp(uMorph*1.35-(aP.x*.5+.5)*.35,0.,1.));
 return mix(clay,br,m);}
void main(){vec3 base=shape(aP);
 vec3 ax=abs(aP.x)>.999?vec3(1,0,0):abs(aP.y)>.999?vec3(0,1,0):vec3(0,0,1);ax*=sign(dot(ax,aP));
 vec3 t1=ax.yzx,t2=cross(ax,t1);float e=.035;
 vec3 n=normalize(cross(shape(aP+t1*e)-shape(aP-t1*e),shape(aP+t2*e)-shape(aP-t2*e)));
 float cs=cos(uSpin),sn=sin(uSpin);mat3 m=mat3(cs,0,-sn,0,1,0,sn,0,cs);
 vW=m*base*uGrow+uPos;vN=m*n;vL=base;gl_Position=uVP*vec4(vW,1.);}`;
const FS_HERO = `#version 300 es
precision highp float;precision highp sampler2DShadow;
in vec3 vW,vL,vN;out vec4 o;uniform float uMorph,uHeat;
${NOISE}${LIGHT}
void main(){vec3 n=normalize(vN);
 float wet=1.-smoothstep(.2,.9,uMorph),g=fbm(vL*11.),s=vn(vL*48.);
 vec3 clay=vec3(.17,.052,.026)*(.6+g*.8);
 vec3 fired=vec3(.34,.048,.022)*(.68+g*.66);fired=mix(fired,fired*vec3(.5,.42,.45),smoothstep(.6,.82,fbm(vL*3.5+9.)));
 fired*=1.-.4*smoothstep(.72,.9,s);fired+=vec3(.14,.09,.05)*smoothstep(.82,.96,vn(vL*75.));
 vec3 alb=mix(fired,clay,wet);n=bump(n,vL,mix(19.,8.,wet),mix(.6,1.1,wet));
 float band=exp(-pow((vL.x-mix(-.8,.8,uMorph))*7.,2.))*uHeat;
 vec3 emit=vec3(2.4,.65,.08)*band*(.35+vn(vL*20.));
 o=vec4(out_(shade(alb,n,vW,mix(.93,.86,wet),emit)),1.);}`;

/* sky */
const VS_FULL = `#version 300 es
out vec2 vU;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);vU=p;gl_Position=vec4(p,.9999,1.);}`;
const FS_SKY = `#version 300 es
precision highp float;in vec2 vU;out vec4 o;uniform mat4 uInv;uniform vec3 uCam,uSun,uFog;uniform float uEnv,uFade,uTime,uAsp;
${NOISE}
void main(){vec4 f=uInv*vec4(vU,1,1);vec3 d=normalize(f.xyz/f.w-uCam);float h=max(d.y,0.);
 vec3 dusk=mix(uFog,vec3(.16,.055,.085),smoothstep(0.,.16,h));dusk=mix(dusk,vec3(.018,.016,.05),smoothstep(.12,.6,h));
 vec3 sd=normalize(vec3(-.55,.09,-.83));float s=max(dot(d,sd),0.);dusk+=vec3(1.,.42,.1)*(pow(s,900.)*3.+pow(s,30.)*.45+pow(s,4.)*.10);
 dusk*=1.+.35*(fbm(vec3(d.x*4.,d.y*18.,uTime*.03))-.5)*smoothstep(.02,.2,h);
 vec2 q=vec2(vU.x*uAsp,vU.y);vec3 studio=vec3(.0085,.0080,.0095)+vec3(.035,.016,.010)*exp(-dot(q,q)*1.6);
 vec3 c=mix(studio,dusk,uEnv);c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);c=pow(clamp(c,0.,1.),vec3(1./2.2));
 c+=(h3(vec3(gl_FragCoord.xy,1.))-.5)/160.;o=vec4(mix(c,vec3(.055,.035,.030),uFade),1.);}`;

/* clay dust: swirls in and settles on the lump */
const VS_DUST = `#version 300 es
precision highp float;uniform mat4 uVP;uniform float uTime,uPx,uDrift;uniform vec3 uPos;out float vA,vS;
float h(float n){return fract(sin(n)*43758.5453);}
void main(){float i=float(gl_VertexID),a=h(i*1.17),b=h(i*2.31),c=h(i*3.73),e=h(i*5.11);
 float y=b*2.-1.,r=sqrt(1.-y*y),th=a*6.2831;vec3 surf=vec3(r*cos(th),y,r*sin(th))*vec3(.6,.4,.47)*(.75+.35*c);
 float k=clamp((uTime-c*.75)/1.15,0.,1.);k=k*k*(3.-2.*k);
 float ang=th+(1.-k)*(3.5+e*3.)+uTime*.6;float R=mix(1.0+e*2.6,length(surf.xz),k);
 vec3 p=vec3(cos(ang)*R,mix((b-.5)*2.6+sin(uTime*2.+a*9.)*.1,surf.y,k),sin(ang)*R);
 float alpha=(1.-smoothstep(1.55,2.15,uTime))*smoothstep(0.,.35,uTime+e*.2);
 if(e>.86){alpha=.45*uDrift;p=vec3((a-.5)*9.,mod(b*5.+uTime*.12*(1.+c),5.)-1.6,(c-.5)*7.);}
 vA=alpha;vS=c;vec4 q=uVP*vec4(p+uPos,1.);gl_Position=q;gl_PointSize=clamp((.008+.030*h(i*7.7))*uPx/q.w,1.,24.);}`;
const FS_DUST = `#version 300 es
precision mediump float;in float vA,vS;out vec4 o;
void main(){vec2 q=gl_PointCoord*2.-1.;float d=dot(q,q);if(d>1.)discard;
 vec3 c=mix(vec3(.36,.11,.055),vec3(.94,.47,.24),vS*vS);o=vec4(c*(1.-q.y*-.25),vA*(1.-d*d));}`;

/* smoke and glows: camera-facing cards */
const VS_PUFF = `#version 300 es
precision highp float;uniform mat4 uVP;uniform vec3 uP,uRt,uUp;uniform float uS;out vec2 vQ;
void main(){vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vQ=q;gl_Position=uVP*vec4(uP+(uRt*q.x+uUp*q.y)*uS,1.);}`;
const FS_PUFF = `#version 300 es
precision highp float;in vec2 vQ;out vec4 o;uniform vec4 uCol;uniform float uSeed,uSoft,uFade;
${NOISE}
void main(){float d=length(vQ);if(d>1.)discard;float a=pow(1.-d,1.6);
 if(uSoft<.5){float n=fbm(vec3(vQ*2.4,uSeed));a=smoothstep(1.,.15,d+(n-.5)*.9)*(.55+n*.6);}
 o=vec4(uCol.rgb,uCol.a*a*(1.-uFade));}`;

/* ---------- GL helpers ---------- */
function program(v, f) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  const cache = {};
  p.u = n => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n)));
  return p;
}

/* ---------- matrices ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; }
function lookAt(e, t) { const z = norm(sub(e, t)), x = norm(cross([0, 1, 0], z)), y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]); }
function persp(fy, a, n, f) { const t = 1 / Math.tan(fy / 2); return new Float32Array([t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); }
function ortho(l, r, b, t, n, f) { return new Float32Array([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1]); }
function invert(m) {
  const a = Array.from({ length: 4 }, (_, r) => [m[r], m[4 + r], m[8 + r], m[12 + r], +(r === 0), +(r === 1), +(r === 2), +(r === 3)]);
  for (let c = 0; c < 4; c++) {
    let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]]; const d = a[c][c]; for (let k = 0; k < 8; k++) a[c][k] /= d;
    for (let r = 0; r < 4; r++) if (r !== c) { const f = a[r][c]; for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k]; }
  }
  const o = new Float32Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = a[r][4 + c]; return o;
}

/* ---------- meshes ---------- */
function roundedCube() {
  // per vertex: sign of the corner + offset direction (0 = inner corner, 1 = outer edge)
  const steps = [[-1, 1], [-1, .5], [-1, 0], [1, 0], [1, .5], [1, 1]], S = [], O = [];
  for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) {
    const u = (ax + 1) % 3, v = (ax + 2) % 3;
    const vert = (i, j) => { const S3 = [0, 0, 0], O3 = [0, 0, 0]; S3[ax] = s; O3[ax] = 1; S3[u] = steps[i][0]; O3[u] = steps[i][1]; S3[v] = steps[j][0]; O3[v] = steps[j][1]; return [S3, O3]; };
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      const q = [vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1)];
      for (const k of s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) { S.push(...q[k][0]); O.push(...q[k][1]); }
    }
  }
  return [S, O];
}
function cylinder(n = 24) {
  const S = [], O = [], P = (a, y) => [Math.cos(a), y, Math.sin(a)];
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2, b = (i + 1) / n * Math.PI * 2;
    for (const [an, y] of [[a, -.5], [a, .5], [b, .5], [a, -.5], [b, .5], [b, -.5]]) { S.push(...P(an, y)); O.push(Math.cos(an), 0, Math.sin(an)); }
    for (const [y, d, x, z] of [[.5, 1, a, b], [-.5, -1, b, a]]) for (const p of [[0, y, 0], P(z, y), P(x, y)]) { S.push(...p); O.push(0, d, 0); }
  }
  return [S, O];
}
function prism() { // gable roof, unit size
  const S = [], O = [], tri = (a, b, c) => { const n = norm(cross(sub(b, a), sub(c, a))); for (const p of [a, b, c]) { S.push(...p); O.push(...n); } };
  const A = [-.5, 0, .5], B = [.5, 0, .5], C = [.5, 0, -.5], D = [-.5, 0, -.5], E = [-.5, 1, 0], F = [.5, 1, 0];
  tri(A, B, F); tri(A, F, E); tri(C, D, E); tri(C, E, F); tri(B, C, F); tri(D, A, E);
  return [S, O];
}
const FLOATS = 16;
function mesh([S, O]) {
  const m = { n: S.length / 3, vao: gl.createVertexArray(), inst: gl.createBuffer(), count: 0, data: [] };
  gl.bindVertexArray(m.vao);
  [S, O].forEach((arr, loc) => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0); });
  gl.bindBuffer(gl.ARRAY_BUFFER, m.inst);
  [[2, 3, 0], [3, 3, 3], [4, 3, 6], [5, 3, 9], [6, 4, 12]].forEach(([loc, size, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, off * 4); gl.vertexAttribDivisor(loc, 1); });
  return m;
}
function upload(m, usage) { gl.bindBuffer(gl.ARRAY_BUFFER, m.inst); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.data), usage); m.count = m.data.length / FLOATS; }

/* ---------- scene ---------- */
let P, box, cyl, roof, dBox, dCyl, hero, shadowTex, shadowFbo, emptyVao;
const item = (m, p, s, c, mat = 0, r = [0, 0, 0], w = .02, seed = 0, y = 0) => m.data.push(p[0], p[1], p[2], s[0], s[1], s[2], r[0], r[1], r[2], c[0], c[1], c[2], mat, y, seed, w);

const RED = [.34, .052, .024], RAW = [.27, .13, .075], WALL = [.36, .095, .045], DARK = [.05, .03, .025];
const KILN_Z = -19, CHIMNEY = [0, 18.6, KILN_Z], KILN_GLOW = [0, 1.2, KILN_Z + 6.2];
const smokeAt = [[0, 18.6, KILN_Z, 1], [-20, 11.2, -31, .6], [23, 9.2, -37, .5]];

function brickStack(cx, cz, nx, ny, nz, seed, col = RED) {
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
    const s = seed + x * 7 + y * 31 + z * 113, shade = .82 + rnd(s) * .36;
    if (y === ny - 1 && rnd(s + 5) < .22) continue;
    item(box, [cx + (x - (nx - 1) / 2) * 1.04, .17 + y * .35, cz + (z - (nz - 1) / 2) * .53], [1, .33, .49], col.map(v => v * shade), 0, [0, (rnd(s + 1) - .5) * .05, 0], .025, rnd(s + 2) * 9);
  }
}
function buildStatic() {
  item(box, [0, -.6, -20], [400, 1.2, 400], [.125, .062, .038], 3, [0, 0, 0], .01);
  /* kiln: long oval trench kiln with arched fire mouths and a central chimney */
  const L = 24, W = 11, H = 3.4, z = KILN_Z;
  item(box, [0, H / 2, z], [L, H, W], WALL, 1, [0, 0, 0], .05);
  for (const s of [-1, 1]) item(cyl, [s * L / 2, H / 2, z], [W / 2, H, W / 2], WALL, 1, [0, 0, 0], 1);
  item(box, [0, H + .12, z], [L + .4, .26, W + .5], [.2, .09, .055], 2);
  for (const s of [-1, 1]) item(cyl, [s * L / 2, H + .12, z], [W / 2 + .25, .26, W / 2 + .25], [.2, .09, .055], 2, [0, 0, 0], 1);
  item(box, [0, H + .34, z], [L - 2, .2, W - 3], [.12, .07, .05], 3);
  for (let x = -L / 2 + 2.4, i = 0; x <= L / 2 - 2; x += 3.2, i++) {
    const f = z + W / 2;
    item(cyl, [x, 1.5, f + .06], [.82, .16, .82], [.5, .16, .07], 1, [Math.PI / 2, 0, 0], 1);
    item(box, [x, .75, f + .06], [1.64, 1.5, .16], [.5, .16, .07], 1);
    item(cyl, [x, 1.45, f + .12], [.6, .1, .6], DARK, 5, [Math.PI / 2, 0, 0], 1, i);
    item(box, [x, .72, f + .13], [1.2, 1.45, .1], DARK, 5, [0, 0, 0], .01, i);
    item(box, [x + 1.6, H / 2, f + .2], [.42, H, .5], [.3, .08, .04], 1);
  }
  for (let i = 0; i < 16; i++) item(cyl, [-11 + (i % 8) * 3.1 + (i > 7 ? .4 : 0), H + .55, z + (i > 7 ? 2.7 : -2.7)], [.28, .22, .28], [.09, .08, .08], 2, [0, 0, 0], .9);
  /* chimneys */
  const chimney = (x, zz, base, h, r) => {
    item(box, [x, base + .5, zz], [r * 2.8, 1, r * 2.8], WALL, 1);
    item(cyl, [x, base + h / 2, zz], [r, h, r], [.4, .11, .05], 6, [0, 0, 0], .6, 0, h);
    for (const [y, c] of [[h * .72, [.62, .5, .4]], [h * .8, [.62, .5, .4]], [h - .25, [.16, .07, .05]]]) { const rr = r * (1 - .4 * y / h) * 1.06; item(cyl, [x, base + y, zz], [rr, .45, rr], c, 2, [0, 0, 0], .98); }
  };
  chimney(0, z, H, 15.2, 1.7); chimney(-20, -31, 0, 11, 1); chimney(23, -37, 0, 9, .85);
  /* sheds with corrugated roofs */
  for (const [x, zz, w] of [[-24, -14, 10], [23, -17, 9], [15, -34, 12], [-10, -37, 10]]) {
    for (const px of [-w / 2 + .3, -w / 6, w / 6, w / 2 - .3]) for (const pz of [-2, 2]) item(box, [x + px, 1.3, zz + pz], [.2, 2.6, .2], [.12, .07, .04], 2);
    item(roof, [x, 2.55, zz], [w, 1.4, 5], [.22, .2, .2], 4);
    brickStack(x, zz, Math.floor(w * .7), 4, 3, x * 13 + zz, RAW);
  }
  /* fired stacks in the yard */
  let n = 0;
  for (const [x, zz, a, b, c] of [[-13, -7, 5, 7, 3], [-7, -8.5, 3, 5, 3], [12, -8, 5, 6, 3], [18, -5, 4, 4, 3], [-19, -4, 4, 5, 3], [9, 6, 3, 3, 2], [-11, 7, 4, 3, 2], [15, 2, 3, 5, 2]])
    if (Q.yard === 1 || n++ % 4 !== 3) brickStack(x, zz, a, b, c, x * 17 + zz * 3);
  /* green bricks drying in rows */
  for (let row = 0; row < 3; row++) for (let i = 0; i < 26 * Q.yard; i++) {
    const x = -7 + i * (14 / (26 * Q.yard)); for (let k = 0; k < 2; k++) item(box, [x, .12 + k * .24, 4.2 + row * 1.1], [.22, .22, .7], RAW.map(v => v * (.85 + rnd(i + row * 40 + k) * .3)), 0, [0, 0, 0], .02, rnd(i * 3 + row));
  }
  /* brick moulding line: conveyor, hopper, press */
  item(box, [0, .42, 2.5], [13, .1, .85], [.035, .033, .032], 2);
  for (const s of [-1, 1]) item(box, [0, .46, 2.5 + s * .5], [13.2, .16, .12], [.55, .27, .05], 2);
  for (let x = -6; x <= 6; x += 1.5) { item(box, [x, .2, 2.5], [.14, .4, .95], [.12, .11, .11], 2); item(cyl, [x + .7, .34, 2.5], [.11, 1, .11], [.2, .19, .18], 2, [Math.PI / 2, 0, 0], 1); }
  for (const s of [-.75, .75]) for (const q of [-.7, .7]) item(box, [-4.6 + s, 1.05, 2.5 + q], [.14, 2.1, .14], [.55, .27, .05], 2);
  item(box, [-4.6, 1.55, 2.5], [1.75, .75, 1.6], [.16, .17, .18], 2, [0, 0, 0], .08);
  item(cyl, [-4.6, 2.45, 2.5], [.55, 1.05, .55], [.6, .31, .06], 2, [0, 0, 0], 1.6);
  /* boundary, trees, far chimneys */
  for (let i = 0; i < 34; i++) { const x = -68 + i * 4.1 + rnd(i) * 3, zz = -50 - rnd(i + 3) * 18, h = 3 + rnd(i + 8) * 3.5;
    item(cyl, [x, h / 2, zz], [.16, h, .16], [.035, .022, .016], 2, [0, 0, 0], .7);
    for (let k = 0; k < 7; k++) { const a = k * .9 + i; item(box, [x + Math.cos(a) * .8, h - .2, zz - Math.sin(a) * .8], [1.8, .09, .38], [.022, .04, .018], 2, [0, a, -.45], .04); } }
  for (const [x, zz, h] of [[-42, -75, 14], [36, -85, 17], [8, -95, 12]]) item(cyl, [x, h / 2, zz], [.9, h, .9], [.12, .05, .04], 2, [0, 0, 0], .6);
  [box, cyl, roof].forEach(m => upload(m, gl.STATIC_DRAW));
}

/* moving pieces, rebuilt each frame */
function buildDynamic(t) {
  dBox.data.length = 0; dCyl.data.length = 0;
  /* the one brick multiplies into neat rows around the original */
  if (t > 2.95) {
    let i = 0;
    for (let y = 0; y < 3; y++) for (let x = -3; x <= 3; x++) for (let z = -1; z <= 1; z++) {
      if (!x && !y && !z) continue;
      // each copy settles into its own slot, lowest course first, so bricks never pass through each other
      const at = 2.9 + y * .3 + (Math.abs(x) + Math.abs(z)) * .07 + rnd(++i) * .03, k = span(t, at, at + .5);
      if (!k) continue;
      const to = [x * 1.06, .17 + y * .345, z * .54], out = 1 + .45 * (1 - k), grow = Math.min(1, k * 2.5);
      item(dBox, [to[0] * out, to[1] + (1 - k) * 1.1, to[2] * out], [grow, .33 * grow, .48 * grow], RED.map(v => v * (.85 + rnd(i + 2) * .3)), 0, [0, 0, 0], .024, rnd(i + 9) * 9);
    }
  }
  /* bricks riding the conveyor, and the press head */
  for (let i = 0; i < 17; i++) { const x = ((i * .75 + t * 1.15) % 12.75) - 6.4;
    if (x > -4.2) item(dBox, [x, .62, 2.5], [.5, .26, .7], RAW, 0, [0, 0, 0], .025, i); }
  item(dBox, [-4.6, 1.05 - Math.abs(Math.sin(t * 4.8)) * .25, 2.5], [1.1, .24, 1.15], [.6, .31, .06], 2);
  upload(dBox, gl.DYNAMIC_DRAW); upload(dCyl, gl.DYNAMIC_DRAW);
}

/* ---------- camera ---------- */
/* t, distance, yaw, pitch, target x y z, how much portrait screens pull back */
const KEYS = [
  [0.0, 4.4, -.45, .20, 0, .75, 0, .55],
  [1.7, 2.6, -.05, .30, 0, .70, 0, .55],
  [2.8, 2.25, .42, .38, 0, .55, 0, .65],
  [3.9, 9.5, .62, .46, 0, .4, .6, .65],
  [4.6, 13.5, -.50, .34, -1.5, .9, 1.0, .5],
  [5.7, 45, -.20, .235, 0, 6.6, -13, .84],
  [6.9, 52, .10, .20, 0, 7.4, -15, .84],
  [7.8, 56, .22, .19, 0, 7.6, -15, .84]
];
function camera(t) {
  let i = 0; while (i < KEYS.length - 2 && t > KEYS[i + 1][0]) i++;
  const k0 = KEYS[Math.max(0, i - 1)], k1 = KEYS[i], k2 = KEYS[i + 1], k3 = KEYS[Math.min(KEYS.length - 1, i + 2)];
  const h = k2[0] - k1[0], u = clamp((t - k1[0]) / h), u2 = u * u, u3 = u2 * u;
  return k1.map((_, j) => { if (!j) return t;
    const m1 = (k2[j] - k0[j]) / (k2[0] - k0[0]) * h, m2 = (k3[j] - k1[j]) / (k3[0] - k1[0]) * h;
    return (2 * u3 - 3 * u2 + 1) * k1[j] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * k2[j] + (u3 - u2) * m2; });
}

/* ---------- overlay: digital layer and brand ---------- */
const svg = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
const MODS = [
  ['Production', '<path d="M3 21V9l6 4V9l6 4V4h6v17z"/>', 'bars', [-10, 3.6, KILN_Z + 5]],
  ['Inventory', '<path d="M12 3l8 4.5v9L12 21l-8-4.500v-9zM4 7.5l8 4.5 8-4.500M12 12v9"/>', 'fill', [-13, 2.6, -7]],
  ['Employees', '<circle cx="9" cy="8" r="3.500"/><path d="M3 20c0-4 3-6 6-6s6 2 6 6M16 5a3.500 3.500 0 010 6M18 14c2 .8 3 3 3 6"/>', 'dots', [-4, .8, 2.5]],
  ['Sales', '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a1.500 1.500 0 100-.1M17 19a1.500 1.500 0 100-.1"/>', 'line', [12, 2.4, -8]],
  ['Finance', '<path d="M4 7h15v13H4zM4 7l11-4v4M15 13.500h4"/>', 'ring', [10, 3.6, KILN_Z + 5]],
  ['Reports', '<path d="M4 20V4M4 20h16M7 15l4-5 3 3 5-7"/>', 'line', [0, 12, KILN_Z]]
];
const TALL = [[-11, 3.8, KILN_Z + 5], [0, 14, KILN_Z], [11, 3.8, KILN_Z + 5], [-12, 1.6, -6], [-4, .8, 2.5], [11, 1.8, -7]];
const VIZ = {
  bars: '<svg viewBox="0 0 60 16">' + [6, 9, 7, 12, 10, 15].map((h, i) => `<rect class="g" x="${i * 10}" y="${16 - h}" width="6" height="${h}" rx="1"/>`).join('') + '</svg>',
  line: '<svg viewBox="0 0 60 16"><path class="l" pathLength="1" d="M1 13L11 9l9 3 10-7 10 3 8-5 11-1"/></svg>',
  fill: '<svg viewBox="0 0 60 16"><rect x="0" y="5" width="60" height="6" rx="3" opacity=".18"/><rect class="w" x="0" y="5" width="43" height="6" rx="3"/></svg>',
  dots: '<svg viewBox="0 0 60 16">' + [0, 1, 2, 3, 4, 5].map(i => `<circle class="g" cx="${4 + i * 10}" cy="8" r="3.5"/>`).join('') + '</svg>',
  ring: '<svg viewBox="0 0 60 16"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="3" opacity=".18"/><circle class="l" pathLength="1" cx="8" cy="8" r="6"/><path class="l" pathLength="1" d="M22 12l10-4 9 2 18-7"/></svg>'
};
const LOGO_BRICKS = [[2, 3, 9, 5, 1], [13, 3, 9, 5, .85], [6.5, 10, 11, 5, .95], [2, 17, 9, 5, .85], [13, 17, 9, 5, 1]];

const ui = document.createElement('div');
ui.className = 'bk-ui';
ui.innerHTML = `<style>
#intro .bk-ui{position:absolute;inset:0;pointer-events:none;color:#ffe9d8;font-family:"DM Sans",system-ui,sans-serif}
#intro .bk-net{position:absolute;inset:0;width:100%;height:100%;overflow:visible;fill:none}
#intro .bk-net path{stroke:#ffb35a;stroke-width:1.2;stroke-dasharray:1;filter:drop-shadow(0 0 4px #ff8a2a)}
#intro .bk-net circle{fill:#ffd9a0;filter:drop-shadow(0 0 5px #ff8a2a)}
#intro .bk-m{position:absolute;display:grid;grid-template-columns:auto 1fr;gap:6px 9px;align-items:center;width:clamp(108px,14vw,188px);padding:clamp(7px,1vw,12px);border:1px solid rgba(255,180,100,.38);border-radius:12px;background:rgba(22,13,11,.68);box-shadow:0 0 24px -6px rgba(255,130,40,.45);opacity:0}
#intro .bk-m>svg{width:clamp(15px,1.6vw,21px);aspect-ratio:1;fill:none;stroke:#ffb35a;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
#intro .bk-m b{font-size:clamp(11px,1.1vw,14px);font-weight:600;letter-spacing:.02em;white-space:nowrap}
#intro .bk-m div{grid-column:1/-1;color:#ffb35a}#intro .bk-m div svg{display:block;width:100%;height:clamp(11px,1.6vw,20px);fill:currentColor}
#intro .bk-m .l{fill:none;stroke:currentColor;stroke-width:1.6;stroke-dasharray:1;stroke-dashoffset:1}
#intro .bk-m .g{opacity:.15}#intro .bk-m .w{transform:scaleX(0)}
#intro .bk-brand{position:absolute;left:0;right:0;text-align:center;padding:0 16px}
#intro .bk-brand h1{margin:0;font:800 1em/1.08 "Bricolage Grotesque","DM Sans",system-ui,sans-serif;letter-spacing:.06em;color:#fff4ea;opacity:0}
#intro .bk-brand h1 span{display:block}#intro .bk-brand h1 span+span{font-size:.58em;font-weight:500;letter-spacing:.26em;margin-top:.5em;color:#ffc89c}
#intro .bk-brand i{display:block;height:1px;width:min(260px,60%);margin:.55em auto;background:linear-gradient(90deg,transparent,#ff9a4a,transparent);opacity:0}
#intro .bk-brand p{margin:0;font-size:max(13px,.34em);line-height:1.7;letter-spacing:.04em;color:#d9bfae;opacity:0}
#intro .bk-brand p span{display:inline-block;margin:0 .3em}
#intro .bk-mark{position:absolute;opacity:0;filter:drop-shadow(0 18px 34px rgba(255,100,40,.42))}
</style>
<svg class="bk-net">${MODS.map(() => '<path pathLength="1"/><circle r="0"/>').join('')}</svg>
${MODS.map(m => `<div class="bk-m">${svg(m[1])}<b>${m[0]}</b><div>${VIZ[m[2]]}</div></div>`).join('')}
<svg class="bk-mark" viewBox="-6 -6 36 36"><defs><linearGradient id="bkg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d8451f"/><stop offset="1" stop-color="#ee9527"/></linearGradient></defs>
<rect x="-6" y="-6" width="36" height="36" rx="9" fill="url(#bkg)"/>${LOGO_BRICKS.map(b => `<rect x="${b[0]}" y="${b[1]}" width="${b[2]}" height="${b[3]}" rx="1.3" fill="#fff" opacity="${b[4]}"/>`).join('')}</svg>
<div class="bk-brand"><h1 aria-label="Brick Kiln Management System"><span>BRICK KILN</span><span>MANAGEMENT SYSTEM</span></h1><i></i><p><span>Smart Operations.</span><span>Efficient Production.</span><span>Better Management.</span></p></div>`;

let W = 1, H = 1, L; // layout in CSS pixels
const $ = s => ui.querySelector(s), $$ = s => [...ui.querySelectorAll(s)];
let cards, paths, nodes, mark, brand;
function layout() {
  const land = W > H, short = H < 500;
  const size = land ? Math.min(H * .34, W * .2, 300) : Math.min(W * .46, H * .27, 280);
  const title = land ? Math.min(W * .045, H * (short ? .09 : .074), 66) : Math.min(W * .092, H * .06, 58);
  const top = H * (land ? (short ? .09 : .14) : .2);
  L = { land, short, size, cx: W / 2, cy: top + size / 2 };
  mark.style.cssText += `;width:${size}px;height:${size}px;left:${L.cx - size / 2}px;top:${top}px`;
  brand.style.top = top + size + (short ? 14 : Math.max(22, H * .05)) + 'px';
  brand.style.fontSize = title + 'px';
  const cw = cards[0].offsetWidth, ch = cards[0].offsetHeight, safe = 12;
  cards.forEach((c, i) => {
    let x, y;
    if (land) { const right = i > 2; x = right ? W - cw - Math.max(safe, W * .04) : Math.max(safe, W * .04); y = H * [.2, .46, .72][i % 3] - (short ? ch * .2 : 0); }
    else { const col = i % 3, gap = 6; c.style.width = Math.min(cw, (W - 16 - 2 * gap) / 3) + 'px'; const w = c.offsetWidth; x = W / 2 + (col - 1) * (w + gap) - w / 2; y = i < 3 ? H * .17 : H * .72; }
    c.style.left = x + 'px'; c.style.top = y + 'px'; c.box = [x, y, c.offsetWidth, c.offsetHeight];
  });
}
function overlay(t, vp) {
  cards.forEach((c, i) => {
    const at = 5.55 + i * .13, k = span(t, at, at + .35), out = span(t, 7.05, 7.4);
    c.style.opacity = k * (1 - out); c.style.transform = `translateY(${(1 - k) * 10}px)`; const v = span(t, at + .1, at + .9);
    c.querySelectorAll('.l').forEach(e => e.style.strokeDashoffset = 1 - v);
    c.querySelectorAll('.g').forEach((e, n) => e.style.opacity = .15 + .85 * clamp(v * 7 - n));
    c.querySelectorAll('.w').forEach(e => e.style.transform = `scaleX(${v})`);
    const p = L.land ? MODS[i][3] : TALL[i], w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    const ax = (vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w * .5 + .5, ay = .5 - (vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13]) / w * .5;
    const x = clamp(ax) * W, y = clamp(ay) * H, [bx, by, bw, bh] = c.box;
    const sx = L.land ? (i > 2 ? bx : bx + bw) : bx + bw / 2, sy = L.land ? by + bh / 2 : (i < 3 ? by + bh : by);
    const d = L.land ? `M${x} ${y}L${lerp(x, sx, .55)} ${sy}H${sx}` : `M${x} ${y}L${sx} ${lerp(y, sy, .6)}V${sy}`;
    const path = paths[i]; path.setAttribute('d', d); path.style.strokeDashoffset = 1 - span(t, at - .1, at + .4); path.style.opacity = (t > at - .1) * .85 * (1 - out);
    nodes[i].setAttribute('cx', x); nodes[i].setAttribute('cy', y); nodes[i].setAttribute('r', (2.6 + Math.sin(t * 7 + i) * .7) * k * (1 - out));
  });
  mark.style.opacity = span(t, 8.3, 8.6);
  const show = (el, a) => { const k = span(t, a, a + .5); el.style.opacity = k; el.style.transform = `translateY(${(1 - k) * 14}px)`; };
  show($('h1'), 8.2); show($('.bk-brand i'), 8.4); show($('.bk-brand p'), 8.55);
}

/* brick → logo, drawn in screen pixels so it lands exactly on the real mark */
function logoBricks(t) {
  dBox.data.length = 0;
  const unit = L.size / 36, split = span(t, 7.95, 8.35), whiten = span(t, 8.1, 8.45);
  const appear = span(t, 7.45, 7.75);
  const turn = 1 - span(t, 7.8, 8.3), pitch = .5 * turn, yaw = (-.55 - (1 - span(t, 7.45, 8.1)) * .7) * turn;
  if (split <= .001) // one whole brick until it divides
    item(dBox, [0, 0, 0], [30.3 * unit * appear, 10 * unit * appear, 14 * unit * appear], RED, 0, [pitch, yaw, 0], .5 * unit, 3);
  else LOGO_BRICKS.forEach((b, i) => {
    const k = ease(clamp(split * 1.25 - i * .05)), tx = (b[0] + b[2] / 2 - 12) * unit, ty = -(b[1] + b[3] / 2 - 12) * unit;
    // before splitting, the five pieces sit flush as one brick
    const bw = 30 * unit / 5, x = lerp((i - 2) * bw, tx, k), y = lerp(0, ty, k), z = Math.sin(k * Math.PI) * L.size * .3;
    const x1 = x * Math.cos(yaw) + z * Math.sin(yaw), z1 = -x * Math.sin(yaw) + z * Math.cos(yaw);
    const col = [0, 1, 2].map(j => lerp(RED[j], [.95, .93, .9][j] * b[4], whiten));
    item(dBox, [x1, y * Math.cos(pitch) - z1 * Math.sin(pitch), y * Math.sin(pitch) + z1 * Math.cos(pitch)],
      [lerp(bw * 1.02, b[2] * unit, k) * appear, lerp(10 * unit, b[3] * unit, k) * appear, lerp(14 * unit, 3 * unit, k) * appear], col, 0,
      [pitch, yaw, 0], lerp(.5, 1.3, k) * unit, 0);
  });
  upload(dBox, gl.DYNAMIC_DRAW);
}

/* ---------- drawing ---------- */
function setLit(p, s) {
  gl.uniform3fv(p.u('uCam'), s.eye); gl.uniform3fv(p.u('uSun'), s.sun); gl.uniform3fv(p.u('uFog'), s.fog);
  gl.uniform3fv(p.u('uGlowPos'), KILN_GLOW); gl.uniform1f(p.u('uFogD'), s.fogD); gl.uniform1f(p.u('uEnv'), s.env);
  gl.uniform1f(p.u('uFire'), s.fire); gl.uniform1f(p.u('uFade'), s.fade); gl.uniformMatrix4fv(p.u('uLight'), false, s.light);
  gl.uniform1i(p.u('uShadow'), 0); gl.uniform1f(p.u('uOpen'), s.open); gl.uniform2f(p.u('uRes'), canvas.width, canvas.height);
}
function solids(p, list) { for (const [m, shape] of list) if (m.count) { gl.uniform1i(p.u('uShape'), shape); gl.bindVertexArray(m.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, m.n, m.count); } }
function drawHero(t, vp, s) {
  if (t < .75) return;
  const p = P.hero; gl.useProgram(p); setLit(p, s);
  const settle = span(t, 2.75, 3.25);
  gl.uniformMatrix4fv(p.u('uVP'), false, vp);
  gl.uniform1f(p.u('uMorph'), span(t, 1.75, 2.7)); gl.uniform1f(p.u('uHeat'), span(t, 1.7, 1.95) * (1 - span(t, 2.55, 2.9)));
  gl.uniform1f(p.u('uGrow'), span(t, .75, 1.6)); gl.uniform1f(p.u('uSpin'), (1 - span(t, .8, 3.1)) * -1.9); gl.uniform1f(p.u('uTime'), t);
  gl.uniform3f(p.u('uPos'), 0, lerp(.72, .17, settle), 0);
  gl.bindVertexArray(hero.vao); gl.drawArrays(gl.TRIANGLES, 0, hero.n);
}
function puff(pos, size, col, soft, seed) {
  gl.uniform3fv(P.puff.u('uP'), pos); gl.uniform1f(P.puff.u('uS'), size); gl.uniform4fv(P.puff.u('uCol'), col);
  gl.uniform1f(P.puff.u('uSoft'), soft); gl.uniform1f(P.puff.u('uSeed'), seed); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function render(t) {
  const cw = canvas.width, ch = canvas.height, asp = W / H;
  const env = span(t, 4.0, 5.3), fire = span(t, 4.6, 5.6) * (.9 + .1 * Math.sin(t * 13)), fade = span(t, 7.05, 7.45);
  const c = camera(Math.min(t, 7.8)), portrait = Math.max(1, Math.pow(1.45 / asp, c[7]));
  const dist = c[1] * portrait, yaw = c[2], pitch = c[3], target = [c[4], c[5], c[6]];
  const eye = [target[0] + Math.sin(yaw) * Math.cos(pitch) * dist, target[1] + Math.sin(pitch) * dist, target[2] + Math.cos(yaw) * Math.cos(pitch) * dist];
  const fovy = 40 * Math.PI / 180;
  const vp = mul(persp(fovy, asp, Math.max(.05, dist * .02), 700), lookAt(eye, target));
  const wide = lerp(1, .62, clamp((c[1] - 6) / 30));
  const sun = norm([lerp(-.45, -.62, env), lerp(.82, .46, env), lerp(.55, wide, env)]);
  const s = { eye, sun, env, fire, fade, light: null, open: span(t, 2.9, 4.1),
    fog: [lerp(.009, .17, env), lerp(.008, .062, env), lerp(.010, .055, env)],
    fogD: lerp(lerp(.1, .028, span(t, 2.9, 4.2)), .0075, env) / (env < 1 ? portrait : Math.sqrt(portrait)) };

  buildDynamic(t);
  /* shadow map, sized to what the camera is looking at */
  const R = clamp(c[1] * .75, 2.6, 36), lp = [target[0] + sun[0] * 80, sun[1] * 80, target[2] + sun[2] * 80];
  s.light = mul(ortho(-R, R, -R, R, 1, 200), lookAt(lp, [target[0], 0, target[2]]));
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo); gl.viewport(0, 0, Q.shadow, Q.shadow);
  gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
  gl.useProgram(P.depth); gl.uniformMatrix4fv(P.depth.u('uVP'), false, s.light);
  solids(P.depth, [[dBox, 0], [box, 0], [cyl, 1], [roof, 2]]);

  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cw, ch);
  gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  gl.depthMask(false); gl.useProgram(P.sky); gl.bindVertexArray(emptyVao);
  gl.uniformMatrix4fv(P.sky.u('uInv'), false, invert(vp)); gl.uniform3fv(P.sky.u('uCam'), eye); gl.uniform3fv(P.sky.u('uFog'), s.fog);
  gl.uniform1f(P.sky.u('uEnv'), env); gl.uniform1f(P.sky.u('uFade'), fade); gl.uniform1f(P.sky.u('uTime'), t); gl.uniform1f(P.sky.u('uAsp'), asp);
  gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true);

  if (fade < 1) {
    gl.useProgram(P.obj); setLit(P.obj, s); gl.uniformMatrix4fv(P.obj.u('uVP'), false, vp);
    if (s.open > 0) solids(P.obj, [[dBox, 0], [box, 0], [cyl, 1], [roof, 2]]); // the yard appears once the brick is made
    drawHero(t, vp, s);

    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    if (t < 5) {
      const d = P.dust; gl.useProgram(d); gl.bindVertexArray(emptyVao);
      gl.uniformMatrix4fv(d.u('uVP'), false, vp); gl.uniform1f(d.u('uTime'), t); gl.uniform1f(d.u('uPx'), ch / (2 * Math.tan(fovy / 2)));
      gl.uniform1f(d.u('uDrift'), 1 - span(t, 3.4, 4.4)); gl.uniform3f(d.u('uPos'), 0, .72, 0); gl.drawArrays(gl.POINTS, 0, Q.dust);
    }
    const fwd = norm(sub(target, eye)), rt = norm(cross(fwd, [0, 1, 0])), up = cross(rt, fwd);
    gl.useProgram(P.puff); gl.bindVertexArray(emptyVao);
    gl.uniformMatrix4fv(P.puff.u('uVP'), false, vp); gl.uniform3fv(P.puff.u('uRt'), rt); gl.uniform3fv(P.puff.u('uUp'), up); gl.uniform1f(P.puff.u('uFade'), fade);
    if (env > 0) {
      smokeAt.forEach(([x, y, z, k], n) => {
        for (let i = 0; i < Q.smoke; i++) {
          const a = (i / Q.smoke + t * .11 + n * .31) % 1, grow = .8 + a * 4;
          puff([x + a * a * 11 * k + Math.sin(a * 9 + i) * .5, y + a * 7.5 * k + .2, z - a * 2], grow * k * (small ? 1.2 : 1),
            [lerp(.45, .30, a), lerp(.33, .23, a), lerp(.29, .24, a), env * (small ? .52 : .4) * Math.min(1, a * 9) * (1 - a)], 0, i * 1.7 + n);
        }
      });
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      for (let x = -9.6, i = 0; x <= 10; x += 3.2, i++) puff([x, .85, KILN_Z + 6.1], 1.9, [1, .36, .06, fire * (.24 + .06 * Math.sin(t * 9 + i * 2))], 1, 0);
      for (let i = 0; i < (small ? 20 : 48); i++) { const p = (t * (.12 + rnd(i) * .2) + rnd(i + 4)) % 1; puff([(rnd(i + 1) - .5) * 24, 3.8 + p * 9, KILN_Z + (rnd(i + 2) - .5) * 9], .07, [1, .55, .15, fire * (1 - p)], 1, 0); }
    }
    gl.disable(gl.BLEND); gl.depthMask(true);
  }

  if (t > 7.45) {
    gl.clear(gl.DEPTH_BUFFER_BIT);
    logoBricks(t);
    const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -3000, 1]);
    const oy = H / 2 - L.cy; // shift so the logo centre matches the DOM mark
    const lvp = mul(ortho(-W / 2, W / 2, -H / 2 - oy, H / 2 - oy, 1, 6000), view);
    const ls = { open: 1, eye: [0, 0, 3000], sun: norm([-.4, .65, .65]), env: .25, fire: 0, fade: 0, fog: [0, 0, 0], fogD: 0, light: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 5, 5, 1]) };
    gl.useProgram(P.obj); setLit(P.obj, ls); gl.uniformMatrix4fv(P.obj.u('uVP'), false, lvp);
    if (t < 8.6) solids(P.obj, [[dBox, 0]]);
  }
  overlay(t, vp);
}

/* ---------- boot ---------- */
let scale = 1;
function resize() {
  W = Math.max(1, root.clientWidth); H = Math.max(1, root.clientHeight);
  const d = Math.min(devicePixelRatio || 1, Q.dpr, Math.sqrt(Q.maxPix / (W * H))) * scale;
  canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
  layout();
}
function init() {
  P = { obj: program(VS_OBJ, FS_OBJ), depth: program(VS_DEPTH, FS_DEPTH), hero: program(VS_HERO, FS_HERO), sky: program(VS_FULL, FS_SKY), dust: program(VS_DUST, FS_DUST), puff: program(VS_PUFF, FS_PUFF) };
  const cube = roundedCube(), cy = cylinder();
  box = mesh(cube); cyl = mesh(cy); roof = mesh(prism()); dBox = mesh(cube); dCyl = mesh(cy);
  /* dense cube for the morphing hero brick */
  const N = small ? 40 : 72, pts = [];
  for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const v = (a, b) => { const p = [0, 0, 0]; p[ax] = s; p[(ax + 1) % 3] = a / N * 2 - 1; p[(ax + 2) % 3] = b / N * 2 - 1; return p; };
    const q = [v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1)];
    for (const k of s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) pts.push(...q[k]);
  }
  hero = { n: pts.length / 3, vao: gl.createVertexArray() };
  gl.bindVertexArray(hero.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  emptyVao = gl.createVertexArray();
  shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, Q.shadow, Q.shadow);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  shadowFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  buildStatic();
}

try {
  init();
  root.appendChild(ui);
  root.appendChild(root.querySelector('button')); // keep Skip above the overlay
  cards = $$('.bk-m'); paths = $$('.bk-net path'); nodes = $$('.bk-net circle'); mark = $('.bk-mark'); brand = $('.bk-brand');
  resize();
} catch (e) { console.warn('intro:', e); return boot.end(); }

const onResize = () => resize();
addEventListener('resize', onResize);
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); boot.end(); });
boot.cleanup = () => { removeEventListener('resize', onResize); const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); };
boot.ready();

if (window.__introSeek) { boot.seek = t => { resize(); render(t); }; return; } // used to export preview videos

let start = 0, last = 0, slow = 0, frames = 0;
function frame(now) {
  if (boot.over) return;
  try {
    if (!start) { render(0); start = last = performance.now(); return requestAnimationFrame(frame); }
    const t = (now - start) / 1000, dt = now - last; last = now;
    // drop the render resolution if the device cannot hold the frame rate
    if (dt > 22) slow++; if (++frames === 20) { if (slow > 10 && scale > .5) { scale *= .78; resize(); } frames = slow = 0; }
    render(Math.max(0, t));
    if (t >= DUR) return boot.end();
  } catch (e) { console.warn('intro:', e); return boot.end(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
})();
