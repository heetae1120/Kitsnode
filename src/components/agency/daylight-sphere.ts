/**
 * Draws the hero's body as a lit sphere in WebGL: per-pixel surface normals, a lunar
 * reflectance model with a soft terminator, a restrained procedural surface, and an
 * emissive, limb-darkened sun that it gradually becomes. It draws only when asked (on
 * scroll), never in a loop. Returns null when WebGL is unavailable so the SVG version
 * can stay in place.
 */
export type SphereFrame={
  x:number;y:number;radius:number;       // centre and radius in CSS pixels, y from the top
  light:readonly [number,number,number]; // unit vector towards the light, y up
  sun:number;                            // 0 = moon surface, 1 = luminous sun
  lit:readonly number[];shadow:readonly number[];core:readonly number[];edge:readonly number[];halo:readonly number[];
  haloAmount:number;
  room:readonly number[];roomAmount:number;roomRadius:number; // the light the body casts across the whole stage
};

const vertex='attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

const fragment=`
precision highp float;
uniform vec2 uCenter;uniform float uRadius;uniform vec3 uLight;uniform float uSun;
uniform vec3 uLit,uShadow,uCore,uEdge,uHalo,uRoom;uniform float uHaloAmt,uRoomAmt,uRoomRadius;
float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<6;i++){s+=a*noise(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=.5;}return s;}
void main(){
 vec2 d=(gl_FragCoord.xy-uCenter)/uRadius;float r=length(d);
 float aa=mix(1.2/uRadius,.018,uSun);
 float cover=1.-smoothstep(1.-aa,1.+aa,r);
 vec3 col=vec3(0.);float a=0.;
 if(r<1.+aa){
  float z=sqrt(max(0.,1.-min(r*r,1.)));vec3 n=normalize(vec3(d,z));
  vec3 sp=n+vec3(3.1,1.7,.4);
  float tex=.8*(1.-uSun);
  float maria=smoothstep(.44,.66,fbm(sp*1.35));
  float mid=fbm(sp*5.5);
  float fine=noise(sp*38.)*.6+noise(sp*90.)*.4;
  // Face-on light shows the surface most, so it is quieted as the light comes round.
  float facing=smoothstep(-.2,.9,uLight.z);
  float albedo=1.-tex*((.14-.05*facing)*maria+(.05-.03*facing)*(mid-.5)*2.+.07*(fine-.5)*2.);
  float mu0=dot(n,uLight);
  float ls=mu0>0.?mu0/(mu0+z+.001):0.;
  float lit=min(mix(max(mu0,0.),ls*1.3,.42),1.);
  lit*=smoothstep(-.056,.14,mu0);
  vec3 dark=uShadow*(.92+.16*albedo)*(.82+.18*z);
  vec3 moon=mix(dark,uLit*albedo,lit);
  // The sun's brightest point leans towards the page, and its edge falls off into amber.
  float glow=clamp(pow(z,.55)*.78+.22*max(dot(n,normalize(uLight+vec3(0.,0.,1.2))),0.),0.,1.);
  // A broad falloff fills the disc with warmth, so it reads as one luminous mass rather than a ring.
  vec3 sun=mix(uEdge,uCore,pow(glow,1.35));
  col=mix(moon,sun,uSun)*cover;a=cover;
 }
 float o=max(r-1.,0.);
 float ha=uHaloAmt*(exp(-o*9.)*mix(.5,.18,uSun)+exp(-o*2.4)*mix(.5,.7,uSun))*smoothstep(1.-aa,1.+aa,r);
 col+=uHalo*ha*(1.-a);a+=ha*(1.-a);
 // Light falling across the whole stage, dithered so the long falloff never bands.
 float rd=length(gl_FragCoord.xy-uCenter)/uRoomRadius;
 float ra=uRoomAmt*pow(1.-smoothstep(0.,1.,rd),1.6)+(hash(vec3(gl_FragCoord.xy,7.))-.5)/160.;
 ra=clamp(ra,0.,1.);
 col+=uRoom*ra*(1.-a);a+=ra*(1.-a);
 gl_FragColor=vec4(col,a);
}`;

export function createSphereRenderer(canvas:HTMLCanvasElement){
  const gl=canvas.getContext('webgl',{premultipliedAlpha:true,antialias:false,alpha:true,preserveDrawingBuffer:false});
  if(!gl)return null;
  const compile=(type:number,source:string)=>{
    const shader=gl.createShader(type);
    if(!shader)return null;
    gl.shaderSource(shader,source);gl.compileShader(shader);
    return gl.getShaderParameter(shader,gl.COMPILE_STATUS)?shader:null;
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
  const loc={center:u('uCenter'),radius:u('uRadius'),light:u('uLight'),sun:u('uSun'),lit:u('uLit'),shadow:u('uShadow'),core:u('uCore'),edge:u('uEdge'),halo:u('uHalo'),haloAmt:u('uHaloAmt'),room:u('uRoom'),roomAmt:u('uRoomAmt'),roomRadius:u('uRoomRadius')};
  const unit=(c:readonly number[])=>[c[0]/255,c[1]/255,c[2]/255];
  // Resolution is capped: the surface is soft enough that 1.5x looks identical to 2x and costs less.
  let scale=1;
  function resize(){
    scale=Math.min(window.devicePixelRatio||1,1.5);
    const w=Math.round(canvas.clientWidth*scale),h=Math.round(canvas.clientHeight*scale);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    gl!.viewport(0,0,w,h);
  }
  resize();
  return {
    draw(frame:SphereFrame){
      if(canvas.width!==Math.round(canvas.clientWidth*Math.min(window.devicePixelRatio||1,1.5)))resize();
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(loc.center,frame.x*scale,canvas.height-frame.y*scale);
      gl.uniform1f(loc.radius,frame.radius*scale);
      gl.uniform3f(loc.light,frame.light[0],frame.light[1],frame.light[2]);
      gl.uniform1f(loc.sun,frame.sun);
      gl.uniform3fv(loc.lit,unit(frame.lit));gl.uniform3fv(loc.shadow,unit(frame.shadow));
      gl.uniform3fv(loc.core,unit(frame.core));gl.uniform3fv(loc.edge,unit(frame.edge));
      gl.uniform3fv(loc.halo,unit(frame.halo));gl.uniform1f(loc.haloAmt,frame.haloAmount);
      gl.uniform3fv(loc.room,unit(frame.room));gl.uniform1f(loc.roomAmt,frame.roomAmount);gl.uniform1f(loc.roomRadius,frame.roomRadius*scale);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    },
    resize,
    // The context itself stays: the same canvas may mount again (React re-runs effects in development).
    dispose(){gl.deleteProgram(program);gl.deleteBuffer(buffer);},
  };
}
