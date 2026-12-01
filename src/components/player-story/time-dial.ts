/**
 * The player story's one graphic: a large dial of the day, drawn in WebGL with the same
 * matte surface, film grain and restrained halo as the home hero's sphere. It begins as
 * the hero's morning sun and, as the page scrolls, is divided into slices, reconnected
 * into a ring, set beside a second dial, and resolved again into a lit disc.
 *
 * It draws only when asked (on scroll), never in a loop. Returns null without WebGL so
 * the static fallback can stay in place.
 */
export const SLICES=12;

export type DialFrame={
  // Primary dial: centre and radius in CSS pixels (y from the top).
  x:number;y:number;radius:number;
  inner:number;            // inner radius as a fraction of the radius (0 = a full pie)
  gap:number;              // gap between slices, in CSS pixels
  rotation:number;         // turns, clockwise
  bounds:readonly number[];// SLICES+1 slice boundaries in turns, clockwise from twelve o'clock
  presence:readonly number[];gold:readonly number[];value:readonly number[]; // per slice, 0..1
  sun:number;              // 0 = matte surface, 1 = the hero's luminous sun
  fill:number;             // how much of the centre (inside the ring) is filled with the sun surface
  grooves:number;grooveAmount:number; // concentric lines inside the band: management density
  growth:number;           // 0..1, outer rings of growth
  sweep:number;sweepAmount:number;sweepLength:number; // a point of light travelling clockwise
  windowStart:number;windowEnd:number;freeze:number;   // the slice of working hours that stays still
  light:readonly [number,number];
  // Second dial (same size): always continuous and dense.
  twin:number;twinX:number;twinY:number;twinGrooves:number;
  // Colours (0..255)
  tone1:readonly number[];tone2:readonly number[];goldColour:readonly number[];dim:readonly number[];
  line:readonly number[];core:readonly number[];edge:readonly number[];sweepColour:readonly number[];
  halo:readonly number[];haloAmount:number;room:readonly number[];roomAmount:number;
  // The clock of the opening scenes. All zero from the third chapter on.
  clock:number;            // 0..1, the 24 markers, the hand and the gold point as a whole
  intro:number;            // 0..1, markers settling into place clockwise when the page opens
  hand:number;handAmount:number;pointAmount:number; // hand position in turns from twelve o'clock
  focusStart:number;focusEnd:number;focusAmount:number; // the markers that receive the light
  shadeAmount:number;shadeDir:readonly [number,number]; // the evening terminator across the face
  mark:readonly number[];markGold:readonly number[];handColour:readonly number[];shadeColour:readonly number[];pointColour:readonly number[];
};

const vertex='attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

const fragment=`
precision highp float;
#define N ${SLICES}
uniform vec2 uC,uC2;uniform float uR,uIn,uGap,uRot,uSun,uFill,uGrooves,uGrooveAmt,uGrowth;
uniform float uSweep,uSweepAmt,uSweepLen,uWin0,uWin1,uFreeze,uTwin,uTwinGrooves,uScale;
uniform float uB[N+1];uniform float uP[N];uniform float uG[N];uniform float uV[N];
uniform vec2 uLight;
uniform vec3 uTone1,uTone2,uGold,uDim,uLine,uCore,uEdge,uSweepC,uHalo,uRoom;
uniform float uHaloAmt,uRoomAmt;
uniform float uClock,uIntro,uHand,uHandAmt,uPointAmt,uFocus0,uFocus1,uFocusAmt,uShadeAmt;
uniform vec2 uShadeDir;
uniform vec3 uMark,uMarkGold,uHandC,uShadeC,uPoint;
const float TAU=6.2831853;
float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
// The hero sun's surface: brightest towards the page, falling off into amber at the edge.
vec3 sunSurface(vec2 d,float r){
 float z=sqrt(max(0.,1.-min(r*r,1.)));
 float glow=clamp(pow(z,.55)*.78+.22*max(dot(normalize(vec3(d,z)),normalize(vec3(uLight,1.2))),0.),0.,1.);
 return mix(uEdge,uCore,pow(glow,1.35));
}
// One dial. cont 0..1 forces a continuous ring (no slices, no gaps); grooves sets its density.
vec4 dial(vec2 frag,vec2 c,float R,float cont,float grooves,float grooveAmt,float grain){
 vec2 d=(frag-c)/R;float r=length(d);
 float aa=1.2/R;
 float band=smoothstep(uIn-aa,uIn+aa,r)*(1.-smoothstep(1.-aa,1.+aa,r));
 float inside=1.-smoothstep(uIn-aa,uIn+aa,r);
 if(r>1.+aa&&uGrowth<=0.)return vec4(0.);
 float turn=fract(atan(d.x,d.y)/TAU-uRot);
 // Which slice, and how far (in px along the arc) from its nearer edge.
 float pres=0.,gold=0.,val=0.,edge=1e4;
 for(int k=0;k<N;k++){
  float s=uB[k],e=uB[k+1];
  float inK=step(s,turn)*(1.-step(e,turn));
  pres+=inK*uP[k];gold+=inK*uG[k];val+=inK*uV[k];
  edge=mix(edge,min(turn-s,e-turn)*TAU*max(r,.02)*R,inK);
 }
 pres=mix(pres,1.,cont);gold=mix(gold,0.,cont);val=mix(val,.15,cont);
 float hg=uGap*.5*(1.-cont)*uScale;
 float gapMask=mix(1.,smoothstep(hg-1.,hg+1.,edge),clamp(hg,0.,1.));
 vec3 tone=mix(uTone1,uTone2,val);
 tone=mix(tone,uGold,gold);
 tone=mix(uDim,tone,pres);
 // Matte light: a gentle falloff across the surface, the side towards the light a little brighter.
 tone*=.95+.07*dot(d,uLight);
 vec3 col=mix(tone,sunSurface(d,r),uSun);
 // Late in the day the light comes low from one side: a soft terminator crosses the face.
 col=mix(col,uShadeC,uShadeAmt*(1.-smoothstep(-.62,.55,dot(d,normalize(uShadeDir)))));
 // What is left of the day's light: a thin warm rim on the side the light comes from.
 col=mix(col,uPoint,uShadeAmt*uClock*smoothstep(.9,1.,r)*pow(max(dot(d/max(r,.001),normalize(uShadeDir)),0.),2.)*.55);
 // A fine tooth bound to the dial, and film grain in screen space (as on the hero sphere).
 float tooth=noise(vec3(d*85.,1.3))*.6+noise(vec3(d*190.,4.1))*.4-.5;
 col*=1.+(1.-uSun)*.03*tooth+grain*.045;
 // The light that keeps moving: a bright head with a long tail behind it.
 float behind=fract(uSweep-turn);
 float win=smoothstep(uWin0-.004,uWin0+.004,turn)*(1.-smoothstep(uWin1-.004,uWin1+.004,turn));
 float sw=uSweepAmt*exp(-behind/max(uSweepLen,.001))*(1.-smoothstep(.985,1.,behind))*(1.-win*uFreeze*(1.-cont));
 col=mix(col,uSweepC,clamp(sw,0.,1.)*.85);
 // Concentric lines in the band: density.
 float rr=clamp((r-uIn)/max(1.-uIn,.001),0.,1.);
 float gr=max(grooves,1.);
 float lineDist=abs(fract(rr*gr+.5)-.5)/gr*(1.-uIn)*R;
 float lines=(1.-smoothstep(.45*uScale,1.25*uScale,lineDist))*step(1.5,grooves)*grooveAmt;
 col=mix(col,uLine,lines*.9);
 float a=band*gapMask;
 // The centre, filled with the sun's surface as the story resolves.
 vec3 centre=mix(uTone1,sunSurface(d,r),max(uSun,.6));
 centre*=1.+grain*.04;
 col=mix(col,centre,inside*uFill*(1.-a));
 a=max(a,inside*uFill);
 // Rings of growth outside the dial.
 float ring=0.;
 for(int j=1;j<=3;j++){
  float rj=1.+float(j)*.075;
  float show=clamp(uGrowth*3.-float(j-1),0.,1.);
  ring=max(ring,(1.-smoothstep(.5*uScale,1.3*uScale,abs(r-rj)*R))*show*(1.-float(j)*.18));
 }
 col=mix(col,uLine,ring*(1.-a));a=max(a,ring);
 return vec4(col*a,a);
}
void main(){
 vec2 frag=gl_FragCoord.xy;
 float grain=hash(vec3(floor(frag),3.))-.5;
 vec4 A=dial(frag,uC,uR,0.,uGrooves,uGrooveAmt,grain);
 vec4 B=vec4(0.);
 if(uTwin>.001)B=dial(frag,uC2,uR,1.,uTwinGrooves,1.,grain)*uTwin;
 vec4 col=A+B*(1.-A.a);
 // The clock: 24 markers outside the face, one every 15 degrees, longer every three and six
 // hours; a thin hand from the centre; a gold point travelling just inside the markers.
 if(uClock>.001){
  vec2 v=frag-uC;float rp=length(v)/uR;
  float idx=fract(atan(v.x,v.y)/TAU)*24.;float k=mod(floor(idx+.5),24.);
  float six=1.-step(.5,mod(k,6.)),three=1.-step(.5,mod(k,3.));
  float r0=1.055,len=mix(mix(.06,.092,three),.14,six);
  float px=uScale*clamp(uR/(400.*uScale),.7,1.25);
  float w=mix(mix(1.,1.3,three),2.,six)*px;
  float along=(idx-floor(idx+.5))/24.*TAU*rp*uR;
  float aaR=1.1/uR;
  float radial=smoothstep(r0-aaR,r0+aaR,rp)*(1.-smoothstep(r0+len-aaR,r0+len+aaR,rp));
  float m=(1.-smoothstep(w-.7*uScale,w+.7*uScale,abs(along)))*radial*clamp(uIntro*25.-k,0.,1.);
  float mt=k/24.;
  float focus=uFocusAmt*step(uFocus0-.001,mt)*step(mt,uFocus1+.001);
  // The hand leaves a short warmth on the markers it has just passed.
  float trail=uHandAmt*exp(-fract(uHand-mt)/.05)*.55;
  // Light gathered behind the focused hours: a soft warmth along the markers' track.
  float ft=fract(atan(v.x,v.y)/TAU);
  float mid=(uFocus0+uFocus1)*.5,span=(uFocus1-uFocus0)*.5+.022;
  float inArc=1.-smoothstep(span*.55,span,abs(fract(ft-mid+.5)-.5));
  float warm=uFocusAmt*uClock*inArc*exp(-abs(rp-(r0+len*.55))*uR/(26.*px))*.28;
  col=vec4(uMarkGold*warm,warm)+col*(1.-warm);
  float ma=m*uClock;
  col=vec4(mix(uMark,uMarkGold,clamp(focus+trail,0.,1.))*ma,ma)+col*(1.-ma);
  // The point's path: a fine arc on its track, fading behind it, so the time just passed shows.
  float behindP=fract(uHand-ft);
  float onTrack=1.-smoothstep(.35*px,1.1*px,abs(rp-1.028)*uR);
  float tail=onTrack*exp(-behindP/.035)*(1.-smoothstep(.97,1.,behindP))*uPointAmt*uClock*.55;
  col=vec4(uPoint*tail,tail)+col*(1.-tail);
  vec2 hd=vec2(sin(uHand*TAU),cos(uHand*TAU));
  float ah=dot(v,hd),perp=abs(v.x*hd.y-v.y*hd.x);
  float hm=(1.-smoothstep(.2*uScale,1.25*uScale,perp))*smoothstep(-.12*uR,-.12*uR+uScale,ah)*(1.-smoothstep(.9*uR-uScale,.9*uR+uScale,ah));
  float pivot=1.-smoothstep(2.6*uScale,3.8*uScale,length(v));
  float ha2=max(hm,pivot)*uHandAmt*uClock;
  col=vec4(uHandC*ha2,ha2)+col*(1.-ha2);
  float pd=length(v-hd*uR*1.028);
  float core=1.-smoothstep(3.2*px,4.4*px,pd);
  float pa=clamp(core+exp(-pd/(10.*px))*.32*(1.-core),0.,1.)*uPointAmt*uClock;
  col=vec4(uPoint*pa,pa)+col*(1.-pa);
 }
 // A restrained halo hugging the primary dial, and a wide wash of its light over the stage.
 float r=length(frag-uC)/uR;float o=max(r-1.,0.);
 float ha=uHaloAmt*(exp(-o*12.)*.18+exp(-o*2.2)*.55)*smoothstep(.99,1.01,r);
 col.rgb+=uHalo*ha*(1.-col.a);col.a+=ha*(1.-col.a);
 float rd=length(frag-uC)/(uR*2.9);
 float ra=uRoomAmt*pow(1.-smoothstep(0.,1.,rd),1.6)+(hash(vec3(frag,7.))-.5)/160.;
 ra=clamp(ra,0.,1.);
 col.rgb+=uRoom*ra*(1.-col.a);col.a+=ra*(1.-col.a);
 gl_FragColor=col;
}`;

export function createTimeDial(canvas:HTMLCanvasElement){
  const gl=canvas.getContext('webgl',{premultipliedAlpha:true,antialias:false,alpha:true,preserveDrawingBuffer:false});
  if(!gl)return null;
  const compile=(type:number,source:string)=>{
    const shader=gl.createShader(type);
    if(!shader)return null;
    gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){console.warn(gl.getShaderInfoLog(shader));return null;}
    return shader;
  };
  const vs=compile(gl.VERTEX_SHADER,vertex),fs=compile(gl.FRAGMENT_SHADER,fragment);
  const program=gl.createProgram();
  if(!vs||!fs||!program)return null;
  gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))return null;
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  const position=gl.getAttribLocation(program,'p');
  gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  const u=(name:string)=>gl.getUniformLocation(program,name);
  const names=['uC','uC2','uR','uIn','uGap','uRot','uSun','uFill','uGrooves','uGrooveAmt','uGrowth','uSweep','uSweepAmt','uSweepLen','uWin0','uWin1','uFreeze','uTwin','uTwinGrooves','uScale','uB','uP','uG','uV','uLight','uTone1','uTone2','uGold','uDim','uLine','uCore','uEdge','uSweepC','uHalo','uRoom','uHaloAmt','uRoomAmt','uClock','uIntro','uHand','uHandAmt','uPointAmt','uFocus0','uFocus1','uFocusAmt','uShadeAmt','uShadeDir','uMark','uMarkGold','uHandC','uShadeC','uPoint'] as const;
  const loc=Object.fromEntries(names.map(name=>[name,u(name)])) as Record<typeof names[number],WebGLUniformLocation|null>;
  const unit=(c:readonly number[])=>[c[0]/255,c[1]/255,c[2]/255];
  // The surface is soft enough that 1.5x looks identical to 2x and costs less (as on the hero).
  let scale=1;
  function resize(){
    scale=Math.min(window.devicePixelRatio||1,1.5);
    const w=Math.round(canvas.clientWidth*scale),h=Math.round(canvas.clientHeight*scale);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    gl!.viewport(0,0,w,h);
  }
  resize();
  return {
    draw(f:DialFrame){
      if(canvas.width!==Math.round(canvas.clientWidth*Math.min(window.devicePixelRatio||1,1.5)))resize();
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      const H=canvas.height;
      gl.uniform2f(loc.uC,f.x*scale,H-f.y*scale);
      gl.uniform2f(loc.uC2,f.twinX*scale,H-f.twinY*scale);
      gl.uniform1f(loc.uR,f.radius*scale);
      gl.uniform1f(loc.uIn,f.inner);gl.uniform1f(loc.uGap,f.gap);gl.uniform1f(loc.uRot,f.rotation);
      gl.uniform1f(loc.uSun,f.sun);gl.uniform1f(loc.uFill,f.fill);
      gl.uniform1f(loc.uGrooves,f.grooves);gl.uniform1f(loc.uGrooveAmt,f.grooveAmount);gl.uniform1f(loc.uGrowth,f.growth);
      gl.uniform1f(loc.uSweep,f.sweep);gl.uniform1f(loc.uSweepAmt,f.sweepAmount);gl.uniform1f(loc.uSweepLen,f.sweepLength);
      gl.uniform1f(loc.uWin0,f.windowStart);gl.uniform1f(loc.uWin1,f.windowEnd);gl.uniform1f(loc.uFreeze,f.freeze);
      gl.uniform1f(loc.uTwin,f.twin);gl.uniform1f(loc.uTwinGrooves,f.twinGrooves);gl.uniform1f(loc.uScale,scale);
      gl.uniform1fv(loc.uB,f.bounds);gl.uniform1fv(loc.uP,f.presence);gl.uniform1fv(loc.uG,f.gold);gl.uniform1fv(loc.uV,f.value);
      gl.uniform2f(loc.uLight,f.light[0],f.light[1]);
      gl.uniform3fv(loc.uTone1,unit(f.tone1));gl.uniform3fv(loc.uTone2,unit(f.tone2));gl.uniform3fv(loc.uGold,unit(f.goldColour));
      gl.uniform3fv(loc.uDim,unit(f.dim));gl.uniform3fv(loc.uLine,unit(f.line));gl.uniform3fv(loc.uCore,unit(f.core));
      gl.uniform3fv(loc.uEdge,unit(f.edge));gl.uniform3fv(loc.uSweepC,unit(f.sweepColour));
      gl.uniform3fv(loc.uHalo,unit(f.halo));gl.uniform1f(loc.uHaloAmt,f.haloAmount);
      gl.uniform3fv(loc.uRoom,unit(f.room));gl.uniform1f(loc.uRoomAmt,f.roomAmount);
      gl.uniform1f(loc.uClock,f.clock);gl.uniform1f(loc.uIntro,f.intro);gl.uniform1f(loc.uHand,f.hand);gl.uniform1f(loc.uHandAmt,f.handAmount);gl.uniform1f(loc.uPointAmt,f.pointAmount);
      gl.uniform1f(loc.uFocus0,f.focusStart);gl.uniform1f(loc.uFocus1,f.focusEnd);gl.uniform1f(loc.uFocusAmt,f.focusAmount);
      gl.uniform1f(loc.uShadeAmt,f.shadeAmount);gl.uniform2f(loc.uShadeDir,f.shadeDir[0],f.shadeDir[1]);
      gl.uniform3fv(loc.uMark,unit(f.mark));gl.uniform3fv(loc.uMarkGold,unit(f.markGold));gl.uniform3fv(loc.uHandC,unit(f.handColour));
      gl.uniform3fv(loc.uShadeC,unit(f.shadeColour));gl.uniform3fv(loc.uPoint,unit(f.pointColour));
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    },
    resize,
    dispose(){gl.deleteProgram(program);gl.deleteBuffer(buffer);},
  };
}
