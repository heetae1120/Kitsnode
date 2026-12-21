import * as T from 'three';

// Radius and height of the rolled edges and diamond-cut shoulder.
function disc() {
  const profile = [
    [0, -0.162], [0.835, -0.162], [0.885, -0.163], [0.927, -0.175], [0.952, -0.173],
    [0.975, -0.164], [0.994, -0.144], [1, -0.125], [1, 0.103], [0.997, 0.124],
    [0.986, 0.143], [0.96, 0.161], [0.932, 0.167], [0.907, 0.163],
    [0.891, 0.154], [0.872, 0.146], [0.838, 0.145], [0, 0.145],
  ];
  return new T.LatheGeometry(profile.map(([radius, height]) => new T.Vector2(radius, height)), 192);
}

const glyphs = {
  won: [
    [-0.62, 0.44], [-0.43, 0.44], [-0.28, -0.17], [-0.095, 0.44],
    [0.095, 0.44], [0.28, -0.17], [0.43, 0.44], [0.62, 0.44],
    [0.37, -0.44], [0.195, -0.44], [0, 0.185], [-0.195, -0.44], [-0.37, -0.44],
  ],
  k: [
    [-0.414, 0.51], [-0.166, 0.51], [-0.166, 0.048], [0.18, 0.414], [0.473, 0.414],
    [0.073, 0.01], [0.495, -0.424], [0.169, -0.424], [-0.166, -0.057],
    [-0.166, -0.424], [-0.414, -0.424],
  ],
};

function emboss(type: keyof typeof glyphs) {
  const glyph = new T.Shape(glyphs[type].map(([x, y]) => new T.Vector2(x, y)));
  glyph.closePath();
  const shape = new T.ExtrudeGeometry(glyph, {
    depth: 0.036,
    bevelEnabled: true,
    bevelSegments: 4,
    bevelThickness: 0.014,
    bevelSize: 0.013,
    curveSegments: 8,
  });
  shape.rotateX(-Math.PI / 2);
  shape.translate(0, 0.163, 0);
  return shape;
}

// An analytic studio environment keeps the highlights independent of external textures.
const vert = `
varying vec3 N;
varying vec3 loc;
void main(){
 vec4 a=modelViewMatrix*vec4(position,1.);
 loc=position;
 N=normalMatrix*normal;
 gl_Position=projectionMatrix*a;
}`;

const frag = `
varying vec3 N;
varying vec3 loc;
uniform float kind;
uniform float phase;
uniform float tint;
const vec3 milk=vec3(1.,.998,1.);
const vec3 light=vec3(.91,.965,1.);
float ribbon(float x,float c,float spread){float t=(x-c)/spread;return exp(-t*t);}
vec3 softbox(vec3 r){
  float u=atan(r.x,r.z)+phase*.7;
  float v=r.y;
  vec3 c=mix(vec3(.10,.19,.36),vec3(.84,.92,1.),smoothstep(-.12,.64,v));
  c=mix(c,vec3(.84,.9,1.),smoothstep(.35,.97,-v));
  c=mix(c,vec3(.035,.09,.22),ribbon(v,-.41,.14)*.87);
  c+=milk*(ribbon(u,-1.78,.22)*1.1+ribbon(u,-1.43,.05)*.7+ribbon(u,.35,.59)*.45+ribbon(u,1.78,.36)*1.08);
  c+=light*ribbon(v,.28,.055)*.72;
  return c;
}
void main(){
 vec3 n=normalize(N);
 vec3 r=reflect(vec3(0.,0.,-1.),n);
 float f=pow(1.-clamp(n.z,0.,1.),3.);
 vec3 env=softbox(r);
 vec3 c;
 float an=atan(loc.x,loc.z);
 float x=loc.x;
 float z=loc.z;
 float y=loc.y;
 float rad=length(loc.xz);
 float u=an+phase*.45;
 vec3 deep=vec3(.027,.155,.58);
 vec3 mid=vec3(.025,.30,.96);
 vec3 lit=vec3(.23,.78,1.);
 vec3 pearl=vec3(.90,.99,1.);
 if (kind>.5 && kind<1.5) {
  deep=vec3(.078,.135,.29);mid=vec3(.47,.66,.88);lit=vec3(.81,.89,1.);pearl=vec3(.99,1.,1.);
 }
 if(kind>1.5 && kind<2.5){
  deep=mix(vec3(.008,.28,.42),vec3(.64,.075,.009),tint);
  mid=mix(vec3(.02,.69,.81),vec3(1.,.31,.011),tint);
  lit=mix(vec3(.52,1.,1.),vec3(1.,.746,.304),tint);
  pearl=mix(vec3(.87,1.,1.),vec3(1.,.97,.83),tint);
 }
 if(kind>2.5 && kind<3.5){
  deep=vec3(.026,.08,.27);mid=vec3(.076,.29,.78);lit=vec3(.09,.81,1.);pearl=vec3(.85,1.,1.);
 }
 if(kind<3.5){
   float sl=x*.83-z*.57+phase*.76;
   vec3 surf=mix(mid,lit,clamp(.23-sl*.72+.074*cos(z*6.+x),0.,1.));
   surf=mix(surf,deep,.38*smoothstep(.63,.86,rad));
   surf=mix(surf,pearl,.115+.48*ribbon(sl,-.6,.27)+.18*ribbon(sl,.78,.12));
   float lightbar=sin(2.*atan(x+.001,z)+phase+1.1);
   surf+=.132*pow(max(0.,lightbar),4.)*vec3(.5,.67,1.);
   surf+=vec3(.13,.105,.097)*ribbon(rad,.828,.006);
   surf+=pearl*.31*ribbon(rad,.795,.003);
   surf+=light*ribbon(rad,.80,.014)*.115*step(.87,cos(an*110.));
   if(kind<.5){ float k=abs(x-.02);
     float dd=abs(k-.33+z*.216);
     float glow=ribbon(dd,.0,.215)*(1.-smoothstep(.32,.6,abs(z)));
     surf*=1.-.17*glow;
   }
   float cut=clamp(.44+.36*cos(6.*u-.7)+.11*sin(u*16.),0.,1.);
   vec3 wall=mix(deep,mid,cut);
   wall=mix(wall,lit,.64*ribbon(u,.74,.36)+.52*ribbon(u,-.65,.19));
   float rib=cos(206.*an);
   float groove=smoothstep(.0,.03,.108-abs(y+.01));
   wall+=mix(vec3(.06,.048,.054),vec3(.12),.5+.5*cos(2.*u))*rib*groove;
   wall*=.78+.23*groove;
   wall+=pearl*(.39*ribbon(y,-.115,.006)+.28*ribbon(y,.102,.009));
   wall=mix(wall,pearl,clamp(.81*ribbon(u,-.87,.088)+.37*ribbon(u,-.72,.023)+.5*ribbon(u,.66,.16)+.38*ribbon(u,1.42,.038),0.,1.));
   wall*=1.-.25*ribbon(u,.27,.125);
   wall+=.24*f*milk;
   wall+=pearl*.35*ribbon(u,.54,.031);
   wall+=vec3(1.,.96,.89)*ribbon(u,-1.34,.09)*.51;
   wall*=1.-.33*ribbon(u,-.58,.08);
   wall+=light*.26*ribbon(u,-.26,.13);
   wall+=vec3(.02,.1,.15)*sin(19.*y+u*1.2);
   wall+=pearl*.6*ribbon(y,.072-.02*cos(u*4.),.006);
   wall*=1.-.32*ribbon(y,-.1,.016);

   float top=smoothstep(.097,.16,y);
   float bevel=smoothstep(.864,.922,rad);
   c=mix(wall,surf,top);
   c=mix(c,clamp(env*.62+.38*lit,0.,1.),bevel*max(smoothstep(.102,.148,y),smoothstep(.108,.16,-y)));
   c+=pearl*(.72*ribbon(rad,.968,.008)*top+.35*ribbon(rad,.89,.004)*top+.48*ribbon(y,-.138,.007));
   c+=milk*(.10*ribbon(sl,-.35,.12)+.065*ribbon(sl,.6,.16))*top;
   c+=pearl*.47*ribbon(u,.25,.025)*ribbon(y,.158,.022);
   c=mix(c,light,.08+f*.23);
   if(kind>.5&&kind<2.5)c*=1.-.35*top*smoothstep(-.04,.84,-z);
 }else{
   // Frosted silver inlay and a cool, polished bevel.
   c=mix(vec3(.17,.32,.52),vec3(.90,.95,1.),clamp(n.y*.74+.18,0.,1.));
   c=mix(c,env,.46);
   c=mix(c,vec3(.99,1.,1.),smoothstep(.895,.985,n.y)*.93);
   c=mix(c,vec3(.998,1.,1.),smoothstep(.451,.53,n.y)*.8);
   c+=.078*f;
 }
 gl_FragColor=vec4(clamp(c,0.,1.),1.);
}`;

function material(kind: number) {
  return new T.ShaderMaterial({
    uniforms: { kind: { value: kind }, phase: { value: 0 }, tint: { value: 1 } },
    vertexShader: vert,
    fragmentShader: frag,
  });
}

function createForm(kind: number) {
  const group = new T.Group();
  const surface = material(kind);
  const inlay = kind === 0 || kind === 3 ? material(4) : null;
  const geometry: T.BufferGeometry[] = [];
  function add(shape: T.BufferGeometry, mat: T.ShaderMaterial) {
    geometry.push(shape);
    const mesh = new T.Mesh(shape, mat);
    group.add(mesh);
    return mesh;
  }
  add(disc(), surface);
  if (inlay) {
    add(emboss(kind === 0 ? 'won' : 'k'), inlay);
    if (kind === 0) {
      for (const sign of [-1, 1]) {
        add(new T.BoxGeometry(1.38, 0.046, 0.058), inlay).position.set(0, 0.175, sign * 0.088);
      }
    }
  }
  const stamp = kind === 3;
  const tilt = [0.202, 0.16, 0.11, -0.15][kind];
  const pitch = [0.568, 0.46, 0.395, 1.19][kind];
  const size = stamp ? 0.88 : 0.965;
  return {
    group,
    pose(t: number, px: number, py: number, spend: number) {
      const drift = Math.sin(t * 0.92 + kind * 0.72);
      const dx = px * (1 + kind * 0.18);
      group.rotation.set(
        pitch + 0.023 * drift + py * 0.06,
        (stamp ? -0.06 : -0.14) + 0.04 * Math.sin(t * 0.74) + 0.085 * dx,
        tilt + 0.017 * Math.sin(t * 0.68 + kind) + px * 0.035,
        'ZXY',
      );
      // Only the advertising layer encodes the spend. Its hue crosses over at break-even.
      group.scale.set(size, size * (kind === 2 ? 0.54 + 0.46 * spend / 10000 : 1), size);
      if (stamp) group.position.set(0, 0.032 * drift, 0);
      else group.position.set((1 - kind) * 0.083 + px * 0.025, (1 - kind) * 0.85 + 0.025 * drift, 0);
      const phase = 0.12 * Math.sin(t * 0.84 + kind) + dx * 0.22;
      surface.uniforms.phase.value = phase;
      surface.uniforms.tint.value = T.MathUtils.smoothstep(spend, 7700, 8300);
      if (inlay) inlay.uniforms.phase.value = phase;
    },
    dispose() {
      geometry.forEach(shape => shape.dispose());
      surface.dispose();
      inlay?.dispose();
    },
  };
}

export function makeProfitScene(medal: boolean) {
  const camera = new T.OrthographicCamera(-1.27, 1.27, 1.69, -1.69, 0.1, 50);
  camera.position.z = 8;
  const forms = (medal ? [3] : [0, 1, 2]).map(createForm);
  const scene = new T.Scene();
  scene.add(...forms.map(form => form.group));
  return { camera, forms, scene };
}
