import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { AGENT_MARKS } from "../../../lib/agentMarks.js";
import { AGENTS, type AgentId } from "../../../lib/agents.js";
import { type CoreState, IN_CORE, type Lattice, rodPosition } from "./model.js";

/**
 * The Core's picture: an open-pool reactor seen from the crane level. This file only draws what it is
 * told (model.ts decides what is true). Loaded on its own, only when the Plant opens in 3D.
 */

export interface FuelState {
  id: string;
  state: CoreState;
  drill?: boolean | undefined;
  /** Position in the core, for a card that stands there. */
  cell?: number | undefined;
  /** Position in its rack. */
  slot?: number | undefined;
  /** Minutes since it was done, for the fading glow; undefined when not known. */
  age?: number | undefined;
  agent?: AgentId | undefined;
  project?: string | undefined;
}

interface Fuel {
  s: FuelState;
  g: THREE.Group;
  side: THREE.MeshStandardMaterial;
  top: THREE.MeshStandardMaterial;
  halo: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  plume: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  rod: THREE.Group;
  brass: THREE.Mesh[];
  ring: THREE.Mesh;
  probe: THREE.Mesh;
  tag: THREE.Sprite;
  tagged: AgentId | undefined;
  hit: THREE.Mesh;
  seed: number;
  glow: number;
  rodK: number;
  rodV: number;
  pos: THREE.Vector3 | undefined;
  from: THREE.Vector3;
  to: THREE.Vector3;
  k: number;
  dur: number;
  place: string;
}
interface Job { f: Fuel; to: THREE.Vector3; step: number; k: number; a: { x: number; y: number; z: number } }
export interface View { live: boolean; instant: boolean; focus: string | undefined; project: string | undefined; big: boolean; /** An organization SCRAM lights the room red. */ alarm: boolean; }
export type Knock = (kind: "in" | "out" | "grab") => void;
export type Engine = ReturnType<typeof createEngine>;

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const RIM = 5.55, W = 1.24, H = 3.5, TOP = -3.7, BASE = TOP - H, FLOOR = -8.5, SURF = -0.55;
const POOL = { x: 14, z0: -7.6, z1: 7.4 };
const ease = (k: number) => k * k * (3 - 2 * k);
const damp = (a: number, b: number, r: number, dt: number) => a + (b - a) * (1 - Math.exp(-r * dt));

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, repeat?: [number, number]) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

export function createEngine(canvas: HTMLCanvasElement, { reduced, knock, onLost, onBadge }: { onBadge: () => void; reduced: boolean; knock: Knock; onLost: () => void }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05080a);
  const camera = new THREE.PerspectiveCamera(33, 1, .5, 120);
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .38, .75, .9); composer.addPass(bloom); composer.addPass(new OutputPass());

  const std = (color: number, rough = .5, metal = 0, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...more });
  const add = <G extends THREE.BufferGeometry, M extends THREE.Material | THREE.Material[]>(parent: THREE.Object3D, geo: G, mat: M, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z), cyl = (r: number, h: number, n = 20, r2 = r) => new THREE.CylinderGeometry(r2, r, h, n);

  /* ---------- light ---------- */
  const hemi = new THREE.HemisphereLight(0xbfd4dc, 0x10181a, .5); scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffe9c9, 1.15); key.position.set(-9, 18, 10); scene.add(key);
  const coreLight = new THREE.PointLight(0x2f9dff, 0, 34, 1.25); coreLight.position.set(0, TOP + 1.6, 0); scene.add(coreLight);
  const frontLight = new THREE.PointLight(0x2f9dff, 0, 22, 1.4); frontLight.position.set(0, BASE + 1, 6); scene.add(frontLight);
  const redLight = new THREE.PointLight(0xff2a1a, 0, 40, 1.1); redLight.position.set(0, 5, 2); scene.add(redLight);

  /* ---------- pool ---------- */
  const U = { t: { value: 0 }, power: { value: 0 }, red: { value: 0 } };
  const tile = (rx: number, ry: number) => canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#9fb0b2'; g.fillRect(0, 0, w, h);
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) { const v = 168 + ((a * 7 + b * 13) % 5) * 5; g.fillStyle = `rgb(${v},${v + 9},${v + 10})`; g.fillRect(a * 64 + 2, b * 64 + 2, 60, 60); }
  }, [rx, ry]);
  const depth = SURF - FLOOR, pw = POOL.x * 2, pd = POOL.z1 - POOL.z0, zc = (POOL.z0 + POOL.z1) / 2;
  type P3 = [number, number, number];
  const plane = (w: number, h: number, mat: THREE.Material, pos: P3, rot: P3) => { const m = add(scene, new THREE.PlaneGeometry(w, h), mat, ...pos); m.rotation.set(...rot); return m; };
  const wallMat = (rx: number, ry: number) => std(0x4d6065, .5, 0, { map: tile(rx, ry) });
  const wallH = -FLOOR;
  plane(pw, wallH, wallMat(9, 4), [0, FLOOR / 2, POOL.z0], [0, 0, 0]);
  plane(pd, wallH, wallMat(5, 4), [-POOL.x, FLOOR / 2, zc], [0, Math.PI / 2, 0]);
  plane(pd, wallH, wallMat(5, 4), [POOL.x, FLOOR / 2, zc], [0, -Math.PI / 2, 0]);
  plane(pw, pd, wallMat(9, 5), [0, FLOOR, zc], [-Math.PI / 2, 0, 0]);
  // moving light on the tiles, only as strong as the core
  const caus = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec3 p;void main(){vec4 w=modelMatrix*vec4(position,1.);p=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `uniform float t,power,red;varying vec3 p;
      float c(vec2 q){float v=0.;mat2 m=mat2(.8,.6,-.6,.8);for(int i=0;i<4;i++){q=m*q*1.35+vec2(t*.11,-t*.08);v+=abs(sin(q.x+sin(q.y*1.3+t*.4)));}return pow(1.-v/4.,3.)*6.;}
      void main(){vec2 q=abs(p.z-(${POOL.z0.toFixed(2)}))<.1?p.xy:(abs(abs(p.x)-${POOL.x.toFixed(1)})<.1?p.zy:p.xz);
      float d=length(p-vec3(0.,${(TOP - 1).toFixed(1)},0.));float f=exp(-d*.17);
      gl_FragColor=vec4(mix(vec3(.10,.55,1.),vec3(1.,.1,.05),red)*(c(q*.9)*f*.42+f*.10)*(power*1.0+red*.4),1.);}`,
  });
  const e = .03;
  plane(pw, depth, caus, [0, (SURF + FLOOR) / 2, POOL.z0 + e], [0, 0, 0]);
  plane(pd, depth, caus, [-POOL.x + e, (SURF + FLOOR) / 2, zc], [0, Math.PI / 2, 0]);
  plane(pd, depth, caus, [POOL.x - e, (SURF + FLOOR) / 2, zc], [0, -Math.PI / 2, 0]);
  plane(pw, pd, caus, [0, FLOOR + e, zc], [-Math.PI / 2, 0, 0]);

  // deck, lip, handrail
  const deckMat = std(0x5d6463, .85), lip = std(0xaab4b4, .35, .7), rail = std(0xd9dedd, .35, .8);
  add(scene, box(60, .6, 16), deckMat, 0, -.3, POOL.z0 - 8);
  for (const s of [-1, 1]) { add(scene, box(16, .6, pd + .02), deckMat, s * (POOL.x + 8), -.3, zc); add(scene, box(.22, .16, pd), lip, s * (POOL.x + .1), .06, zc); add(scene, box(.3, .22, pd + 8), std(0x3b4242, .4, .8), s * (POOL.x + 1.3), .1, zc - 4); }
  add(scene, box(pw + .4, .16, .22), lip, 0, .06, POOL.z0 - .1);
  for (let x = -26; x <= 26; x += 2) add(scene, cyl(.035, 1.15, 8), rail, x, .57, POOL.z0 - .7);
  for (const y of [.6, 1.13]) { const r = add(scene, cyl(.04, 52, 8), rail, 0, y, POOL.z0 - .7); r.rotation.z = Math.PI / 2; }
  // back wall of the hall: dark panels, a door and two tall windows into the gallery
  add(scene, box(70, 16, .4), std(0x20282a, .9), 0, 8, POOL.z0 - 13);
  for (let i = -5; i <= 5; i++) add(scene, box(.12, 16, .1), std(0x2c3638, .8), i * 5.4, 8, POOL.z0 - 12.7);
  const gallery = std(0x0b1113, .4, 0, { emissive: 0xffd9a0, emissiveIntensity: .32 });
  for (let i = -2; i <= 2; i++) add(scene, box(4.4, 1.5, .1), gallery, i * 5.4 + 0, 4.6, POOL.z0 - 12.7);

  // the front of the pool is cut away: one bright line marks the cut
  const cut = new THREE.MeshBasicMaterial({ color: 0x3d5a61 });
  add(scene, box(pw, .08, .08), cut, 0, FLOOR, POOL.z1);
  for (const s of [-1, 1]) add(scene, box(.08, -FLOOR, .08), cut, s * POOL.x, FLOOR / 2, POOL.z1);

  // water surface
  const rip = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -99, 0)); let ripN = 0;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(pw, pd), new THREE.ShaderMaterial({
    uniforms: { ...U, rip: { value: rip } }, transparent: true, depthWrite: false,
    vertexShader: 'varying vec3 p;void main(){vec4 w=modelMatrix*vec4(position,1.);p=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
    fragmentShader: `uniform float t,power,red;uniform vec4 rip[6];varying vec3 p;
      vec2 g(vec2 q){vec2 n=vec2(0.);float a=1.;mat2 m=mat2(.8,.6,-.6,.8);for(int i=0;i<5;i++){n+=a*vec2(cos(q.x+sin(q.y*.7+t*.5)+t*.6),cos(q.y*1.1+sin(q.x*.8-t*.4)-t*.45));q=m*q*1.7;a*=.62;}return n;}
      void main(){vec2 n=g(p.xz*.75)*.022;
      for(int i=0;i<6;i++){float a=t-rip[i].z;if(a>0.&&a<5.){vec2 d=p.xz-rip[i].xy;float r=length(d)+.001;n+=d/r*sin((r-a*2.4)*7.)*exp(-abs(r-a*2.4)*1.6)*exp(-a*.8)*.22;}}
      vec3 N=normalize(vec3(n.x,1.,n.y)),E=normalize(cameraPosition-p),R=reflect(-E,N);
      float f=.03+.97*pow(1.-max(dot(N,E),0.),5.);
      // two rows of ceiling lamps mirrored in the water
      vec2 h=p.xz+R.xz/max(R.y,.05)*15.;float lamp=smoothstep(1.1,.2,abs(abs(h.y+15.)-4.))*smoothstep(.42,.36,abs(fract(h.x/7.)-.5));
      vec3 c=vec3(.02,.06,.07)*f*3.+vec3(1.,.9,.74)*lamp*0.+mix(vec3(.08,.42,.8),vec3(.9,.1,.05),red)*(power+red*.3)*max(0.,n.x+n.y)*1.6*exp(-length(p.xz)*.12);
      gl_FragColor=vec4(c,clamp(.10+f*.7,0.,.9)*smoothstep(7.4,1.5,p.z));}`,
  }));
  water.rotation.x = -Math.PI / 2; water.position.set(0, SURF, zc); water.renderOrder = 20; scene.add(water);
  const ripple = (x: number, z: number) => { rip[ripN++ % 6]!.set(x, z, U.t.value, 0); };

  /* ---------- core structure ---------- */
  const steel = std(0x8d9a9c, .38, .75), dark = std(0x39464a, .6, .5);
  add(scene, cyl(RIM, .5, 64), dark, 0, BASE - .3, 0); add(scene, cyl(5.62, .12, 64), steel, 0, BASE - .02, 0);
  add(scene, cyl(1.4, 1.1, 32, 4.6), dark, 0, BASE - 1.0, 0);
  const holeGeo = cyl(.42, .05, 24), holeMat = std(0x0a1012, .9);
  let holes: THREE.InstancedMesh | undefined, cellAt: { x: number; z: number }[] = [], scale = 1, lattice: Lattice | undefined;
  /** Lays out the core for as many positions as it needs; the rim stays where it is. */
  function setLattice(l: Lattice) {
    if (l === lattice) return;
    lattice = l;
    const pitch = 4.62 / l.radius; scale = pitch / 1.46;
    cellAt = l.cells.map((c) => ({ x: c.i * pitch, z: c.j * pitch }));
    if (holes) { scene.remove(holes); holes.dispose(); }
    holes = new THREE.InstancedMesh(holeGeo, holeMat, cellAt.length);
    cellAt.forEach((c, n) => holes!.setMatrixAt(n, new THREE.Matrix4().makeScale(scale, 1, scale).setPosition(c.x, BASE + .05, c.z)));
    scene.add(holes);
  }
  // half a core barrel at the back, so the cut shows the fuel standing in it
  add(scene, new THREE.CylinderGeometry(5.7, 5.7, H * .62, 64, 1, true, Math.PI * .56, Math.PI * .88), std(0x6d7c80, .42, .7, { side: THREE.DoubleSide }), 0, BASE + H * .31, 0);
  add(scene, new THREE.TorusGeometry(5.7, .07, 10, 64, Math.PI * .88), steel, 0, BASE + H * .62, 0).rotation.set(-Math.PI / 2, 0, Math.PI * .06);

  /* ---------- fuel ---------- */
  const plates = (g: CanvasRenderingContext2D, w: number, h: number, on: boolean) => { g.fillStyle = on ? '#000' : '#93a2a5'; g.fillRect(0, 0, w, h); const n = 11, m = w * .1, s = (w - 2 * m) / n; for (let i = 0; i < n; i++) { g.fillStyle = on ? '#fff' : '#2b383c'; g.fillRect(m + i * s + s * .28, h * .0, s * .44, h); } };
  const sideTex = (on: boolean) => canvasTex(128, 512, (g, w, h) => { plates(g, w, h, on); g.fillStyle = on ? '#000' : '#b4c0c2'; for (const y of [0, .1, .49, .89, 1]) g.fillRect(0, y * h - 13, w, 26); if (on) { const l = g.createLinearGradient(0, 0, 0, h); l.addColorStop(0, 'rgba(0,0,0,0)'); l.addColorStop(1, 'rgba(0,0,0,.72)'); g.fillStyle = l; g.fillRect(0, 0, w, h); } });
  const topTex = (on: boolean) => canvasTex(128, 128, (g, w, h) => { plates(g, w, h, on); g.fillStyle = on ? '#000' : '#a9b6b8'; g.fillRect(0, 0, w, 12); g.fillRect(0, h - 12, w, 12); });
  const T = { s: sideTex(false), se: sideTex(true), t: topTex(false), te: topTex(true) };
  const fuelGeo = box(W, H, W), bailGeo = new THREE.TorusGeometry(.34, .05, 8, 20, Math.PI), pickGeo = box(1.46, 1, 1.46);
  const haloGeo = box(W + .14, H + .2, W + .14), plumeGeo = new THREE.CylinderGeometry(1.5, .62, 4.2, 4, 1, true); plumeGeo.rotateY(Math.PI / 4);
  const haloMat = (kind: 'halo' | 'plume') => new THREE.ShaderMaterial({
    uniforms: { a: { value: 0 }, col: { value: new THREE.Color(0x1f8dff) }, t: U.t }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 o;varying vec3 n;varying vec3 e;void main(){o=position;n=normalize(normalMatrix*normal);vec4 m=modelViewMatrix*vec4(position,1.);e=normalize(-m.xyz);gl_Position=projectionMatrix*m;}',
    fragmentShader: kind === 'plume'
      ? 'uniform float a,t;uniform vec3 col;varying vec3 o,n,e;void main(){float h=(o.y+2.1)/4.2;float w=.82+.18*sin(o.y*3.-t*2.+o.x*4.);gl_FragColor=vec4(col*a*w*pow(1.-h,2.2)*.42*pow(abs(dot(normalize(n),normalize(e))),1.2),1.);}'
      : `uniform float a,t;uniform vec3 col;varying vec3 o,n,e;void main(){float h=(o.y+${(H / 2).toFixed(2)})/${H.toFixed(2)};gl_FragColor=vec4(col*a*.26*smoothstep(-.05,.9,h),1.);}`,
  });
  const brass = new THREE.MeshStandardMaterial({ color: 0xffb020, roughness: .3, metalness: .45, emissive: 0xff8a00, emissiveIntensity: .32 });
  const rodSteel = std(0xd6dedf, .25, .9, { emissive: 0x26343a, emissiveIntensity: .7 });
  const scramRed = new THREE.MeshStandardMaterial({ color: 0xff4a36, roughness: .35, emissive: 0xff2010, emissiveIntensity: .8 });
  const ROD = SURF + 2.0 - TOP;
  const shaftGeo = cyl(.075, ROD, 12), collarGeo = box(W * .78, .16, W * .78), headGeo = cyl(.2, .5, 24), ringGeo = new THREE.TorusGeometry(.27, .06, 10, 28), probeGeo = new THREE.TorusGeometry(.98, .035, 8, 4);
  const probeMat = new THREE.MeshBasicMaterial({ color: 0xf2fbff }), hitMat = new THREE.MeshBasicMaterial({ visible: false });

  const badges = new AbortController();
  const blank = new THREE.SpriteMaterial({ visible: false });
  const changed = new THREE.MeshBasicMaterial({ color: 0xc499ff });
  const logo = new Map<AgentId, THREE.SpriteMaterial>();
  const badge = (agent: AgentId) => {
    const made = logo.get(agent); if (made) return made;
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
    g.fillStyle = '#0b1316'; g.beginPath(); g.arc(64, 64, 60, 0, 7); g.fill(); g.lineWidth = 4; g.strokeStyle = 'rgba(214,232,238,.75)'; g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const mark = AGENT_MARKS[agent];
    fetch(mark.src, { signal: badges.signal }).then((r) => r.text()).then((svg) => {
      if (badges.signal.aborted) return;
      const im = new Image();
      im.onload = () => { if (badges.signal.aborted) return; g.save(); g.beginPath(); g.roundRect(32, 32, 64, 64, agent === 'codex' ? 14 : 0); g.clip(); g.drawImage(im, 32, 32, 64, 64); g.restore(); t.needsUpdate = true; onBadge(); };
      im.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg.replaceAll('currentColor', '#f2f7f8').replace('<svg', '<svg width="64" height="64"'));
    }).catch(() => undefined); // The badge stays blank; the label says which agent it is.
    const m = new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, toneMapped: false });
    logo.set(agent, m); return m;
  };

  let seeds = 0;
  function makeFuel(s: FuelState): Fuel {
    const g = new THREE.Group();
    const side = new THREE.MeshStandardMaterial({ map: T.s, emissiveMap: T.se, emissive: 0x2a97ff, emissiveIntensity: 0, roughness: .4, metalness: .55 });
    const top = new THREE.MeshStandardMaterial({ map: T.t, emissiveMap: T.te, emissive: 0x5ab4ff, emissiveIntensity: 0, roughness: .4, metalness: .55 });
    add(g, fuelGeo, [side, side, top, side, side, side]);
    add(g, bailGeo, steel, 0, H / 2, 0);
    const halo = add(g, haloGeo, haloMat('halo')), plume = add(g, plumeGeo, haloMat('plume'), 0, H / 2 + 2.05, 0);
    halo.renderOrder = 8; plume.renderOrder = 9;
    const rod = new THREE.Group(); rod.position.y = H / 2; g.add(rod);
    add(rod, shaftGeo, rodSteel, 0, ROD / 2, 0);
    const collar = add(rod, collarGeo, brass, 0, .1, 0), head = add(rod, headGeo, brass, 0, ROD, 0), ring = add(rod, ringGeo, brass, 0, ROD + .5, 0);
    const probe = add(g, probeGeo, probeMat); probe.rotation.set(Math.PI / 2, 0, Math.PI / 4);
    const tag = new THREE.Sprite(blank); tag.position.y = H / 2 + .95; tag.scale.setScalar(.82); tag.renderOrder = 40; tag.visible = false; g.add(tag);
    const hit = add(g, pickGeo, hitMat); hit.userData['id'] = s.id;
    scene.add(g);
    return { s, g, side, top, halo, plume, rod, brass: [collar, head, ring], ring, probe, tag, tagged: undefined, hit, seed: seeds++, glow: 0, rodK: rodPosition(s.state), rodV: 0, pos: undefined, from: V(0, 0, 0), to: V(0, 0, 0), k: 1, dur: 1, place: '' };
  }
  function dropFuel(f: Fuel) { scene.remove(f.g); f.side.dispose(); f.top.dispose(); f.halo.material.dispose(); f.plume.material.dispose(); }

  /* ---------- racks ---------- */
  const DONE: THREE.Vector3[] = [], FRESH: THREE.Vector3[] = [], rackY = FLOOR + H / 2 + .35;
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) DONE.push(V(9 + c * 1.55, rackY, -5.4 + r * 1.75));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) FRESH.push(V(-11.9 + c * 1.6, rackY, -5.4 + r * 1.75));
  const CAGE = V(-10.9, rackY, 3), STOPPED = [V(-11.7, rackY, 3), V(-10.1, rackY, 3)];
  const rack = (x: number, z: number, w: number, d: number, m: THREE.Material) => { for (const y of [.35, 1.7]) { for (const s of [-1, 1]) { add(scene, box(w, .1, .08), m, x, FLOOR + y, z + s * d / 2); add(scene, box(.08, .1, d), m, x + s * w / 2, FLOOR + y, z); } } for (const a of [-1, 1]) for (const b of [-1, 1]) add(scene, box(.12, 1.8, .12), m, x + a * w / 2, FLOOR + .9, z + b * d / 2); };
  rack(10.55, -2.78, 4.9, 7.2, steel); rack(-11.1, -2.78, 3.4, 7.2, steel);
  // the cage for stopped work: magenta and yellow, the colours of a real posted boundary. Shown only when it holds something.
  const cage = new THREE.Group(); scene.add(cage);
  const mag = std(0xd6187a, .5, 0, { emissive: 0xd6187a, emissiveIntensity: .35 }), yel = std(0xffd21f, .5, 0, { emissive: 0xffd21f, emissiveIntensity: .3 });
  for (const a of [-1, 1]) for (const b of [-1, 1]) for (let i = 0; i < 5; i++) add(cage, cyl(.07, .85, 10), i % 2 ? mag : yel, CAGE.x + a * 1.75, FLOOR + .42 + i * .85, CAGE.z + b * 1.1);
  for (const y of [1.3, 2.7, 4.2]) for (const s of [-1, 1]) { add(cage, box(3.5, .06, .06), yel, CAGE.x, FLOOR + y, CAGE.z + s * 1.1); add(cage, box(.06, .06, 2.2), mag, CAGE.x + s * 1.75, FLOOR + y, CAGE.z); }

  /* ---------- bridge and crew ---------- */
  const orange = std(0xf08a16, .5, .15), bridge = new THREE.Group(); scene.add(bridge);
  const span = POOL.x * 2 + 2.6;
  for (const z of [-.75, .75]) { add(bridge, box(span, .5, .16), orange, 0, 1.05, z); add(bridge, box(span, .06, .06), rail, 0, 2.55, z); add(bridge, box(span, .05, .05), rail, 0, 2.0, z); for (let x = -POOL.x; x <= POOL.x; x += 2) add(bridge, box(.05, 1.3, .05), rail, x, 1.9, z); }
  add(bridge, box(span, .06, 1.4), std(0x4a5456, .7, .5), 0, 1.3, 0);
  for (const s of [-1, 1]) { add(bridge, box(.5, .9, 2.2), orange, s * (POOL.x + 1.3), .7, 0); for (const z of [-.8, .8]) { const w = add(bridge, cyl(.26, .3, 20), dark, s * (POOL.x + 1.3), .4, z); w.rotation.z = Math.PI / 2; } }
  const trolley = new THREE.Group(); bridge.add(trolley);
  add(trolley, box(1.1, .5, .7), orange, 0, 1.15, 1.15); add(trolley, box(.5, 1.6, .5), std(0xe7ecec, .5), 0, 2.0, 1.15);
  const mast = add(trolley, cyl(.11, 1, 14), rodSteel, 0, 0, 1.15), grab = add(trolley, cyl(.3, .3, 20, .2), orange, 0, 0, 1.15);
  const lamp = add(trolley, new THREE.SphereGeometry(.12, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffb35c }), 0, 2.95, 1.15);
  const crew = new Map<AgentId, { p: THREE.Group; s: THREE.Sprite; on: number; base: number }>();
  const suit = std(0xe9ecea, .8), skin = std(0xb98767, .8), hat = std(0xffd21f, .4), vest = std(0x2f6f86, .8), boot = std(0x22282a, .8);
  const crewX = [-4.4, -2, 2.2, 4.6, 7];
  AGENTS.forEach(({ id: a }, n) => {
    const x = crewX[n] ?? 7 + (n - 4) * 2.3;
    const p = new THREE.Group(); p.position.set(x, 1.33, .1); p.rotation.y = (n - 2) * -.16; p.scale.setScalar(1.12); bridge.add(p);
    for (const s of [-1, 1]) { add(p, cyl(.1, .75, 10, .12), suit, s * .13, .45, 0); add(p, box(.17, .12, .3), boot, s * .13, .06, .05); const arm = add(p, cyl(.065, .62, 8), suit, s * .31, 1.08, .16); arm.rotation.x = -.75; }
    add(p, new THREE.CapsuleGeometry(.23, .42, 6, 14), vest, 0, 1.08, 0); add(p, new THREE.SphereGeometry(.17, 16, 12), skin, 0, 1.6, .02);
    add(p, new THREE.SphereGeometry(.205, 18, 10, 0, 7, 0, 1.6), hat, 0, 1.64, 0); add(p, cyl(.26, .03, 20), hat, 0, 1.65, .05);
    const s = new THREE.Sprite(badge(a).clone()); s.position.y = 2.45; s.scale.setScalar(.85); s.renderOrder = 41; p.add(s);
    crew.set(a, { p, s, on: 0, base: x });
  });

  // specks drifting in the water
  const N = 260, sp = new Float32Array(N * 3); for (let i = 0; i < N; i++) sp.set([(Math.random() - .5) * 24, FLOOR + Math.random() * depth, (Math.random() - .5) * 13], i * 3);
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const specks = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x9fd8ff, size: .045, transparent: true, opacity: .4, depthWrite: false })); scene.add(specks);
  const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: canvasTex(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.35, 'rgba(255,255,255,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); }), color: 0x1478e0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, opacity: 0 }));
  aura.scale.set(22, 15, 1); aura.position.set(0, TOP - .5, 0); aura.renderOrder = 7; scene.add(aura);

  /* ---------- state ---------- */
  const fuel = new Map<string, Fuel>(), view: View = { live: true, instant: true, focus: undefined, project: undefined, big: false, alarm: false };
  let jobs: Job[] = [], job: Job | undefined;
  const br = { z: -6.4, x: 0, y: .2 };
  const home = { t: V(0, -2.7, 0), d: 31.5, az: 0, el: .45 }, cam = { t: home.t.clone(), d: home.d, az: home.az, el: home.el, uAz: 0, uEl: 0, zoom: 1 };
  let fitCamera = true;
  let size: [number, number] = [1, 1], frames = 0, took = 0, slow = false;

  const target = (s: FuelState): THREE.Vector3 | undefined => {
    if (s.state === 'fresh') return FRESH[s.slot ?? -1];
    if (s.state === 'done') return DONE[s.slot ?? -1];
    if (s.state === 'stopped') return STOPPED[s.slot ?? -1];
    const c = cellAt[s.cell ?? -1]; return c && V(c.x, BASE + H / 2 + .05, c.z);
  };

  /** What every card is doing. A card that is gone leaves the pool. */
  function sync(states: readonly FuelState[]) {
    const now = new Set(states.map((s) => s.id));
    for (const [id, f] of fuel) if (!now.has(id)) { dropFuel(f); fuel.delete(id); jobs = jobs.filter((j) => j.f !== f); if (job?.f === f) job = undefined; }
    for (const s of states) { const f = fuel.get(s.id); if (f) f.s = s; else if (target(s)) fuel.set(s.id, makeFuel(s)); }
    cage.visible = states.some((s) => s.state === 'stopped');
  }

  function update(dt: number, clock: number) {
    // A seek must not leave light from a different moment in a gap.
    const snap = !view.live || view.instant;
    const quick = reduced ? 1e3 : 1; let work = 0; const busy = new Set<AgentId>();
    for (const [id, f] of fuel) {
      const s = f.s, to = target(s);
      f.g.visible = Boolean(to); if (!to) { f.pos = undefined; continue; }
      const place = `${to.x.toFixed(2)},${to.z.toFixed(2)}`, sc = IN_CORE.has(s.state) ? scale : 1;
      f.g.scale.set(damp(f.g.scale.x, sc, 4 * quick, dt), 1, damp(f.g.scale.z, sc, 4 * quick, dt));
      if (!f.pos) { f.pos = to.clone(); f.k = 1; f.g.scale.set(sc, 1, sc); }
      else if (f.place !== place) {
        const near = f.pos.distanceTo(to) < 3.4;
        jobs = jobs.filter((j) => j.f !== f);
        if (view.live && !near && !reduced && jobs.length < 3 && !view.instant && job?.f !== f) jobs.push({ f, to, step: 0, k: 0, a: { ...br } });
        else { if (job?.f === f) job = undefined; f.from = f.pos.clone(); f.k = 0; f.dur = near ? .5 : .9; }
      }
      f.place = place; f.to = to;
      const waiting = jobs.some((j) => j.f === f) || job?.f === f;
      if (!waiting && f.k < 1) { f.k = Math.min(1, f.k + dt * quick / f.dur); const k = ease(f.k); f.pos.lerpVectors(f.from, f.to, k); if (f.dur > .6) f.pos.y = Math.max(THREE.MathUtils.lerp(f.from.y, f.to.y, k), Math.min(TOP + H / 2 + .9, f.from.y + Math.sin(Math.PI * f.k) * 7)); }
      else if (!waiting) f.pos.copy(f.to);
      f.g.position.copy(f.pos);

      const active = s.state === 'work' || s.state === 'check';
      const flick = reduced ? 1 : .9 + .1 * Math.sin(clock * 1.7 + f.seed * 2.1) * Math.sin(clock * .9 + f.seed);
      const want = active ? flick : s.state === 'done' ? (s.age === undefined ? 0 : .34 * Math.exp(-s.age / 150)) + .05 : 0;
      f.glow = snap || s.state === 'unverified' ? want : damp(f.glow, want, (s.state === 'trip' ? .55 : 2.4) * quick, dt); if (active) work += f.glow;
      const dim = view.project !== undefined && s.project !== view.project ? .22 : 1;
      f.side.emissiveIntensity = f.glow * 2.5 * dim; f.top.emissiveIntensity = f.glow * 1.9 * dim;
      f.halo.material.uniforms['a']!.value = f.glow * dim; f.plume.material.uniforms['a']!.value = f.glow * dim * (s.state === 'done' ? .3 : 1);
      f.halo.visible = f.plume.visible = f.glow > .02;
      const shade = dim < 1 ? .35 : 1; f.side.color.setScalar(shade); f.top.color.setScalar(shade);

      // rods: in when it waits on you (or in a SCRAM), and they fall fast and rise slowly
      const inCore = IN_CORE.has(s.state), rodWant = rodPosition(s.state);
      if (rodWant < f.rodK) { f.rodV += dt * 5; f.rodK -= f.rodV * dt * quick; if (f.rodK <= 0) { f.rodK = 0; if (f.rodV > .6) knock('in'); f.rodV = 0; } }
      else if (rodWant > f.rodK) { if (f.rodK === 0) { knock('out'); ripple(f.pos.x, f.pos.z); } f.rodV = 0; f.rodK = Math.min(1, f.rodK + dt * quick * .62); }
      const k = ease(f.rodK); f.rod.visible = f.rodK < .995 && inCore; f.rod.position.y = H / 2 + k * 5.2; const thin = f.rodK > .8 ? (1 - f.rodK) / .2 : 1; f.rod.scale.set(thin, 1, thin);
      for (const m of f.brass) m.material = s.state === 'trip' && !s.drill ? scramRed : brass;
      const sel = view.focus === id; f.ring.scale.setScalar(sel ? 1.35 + (reduced ? 0 : .12 * Math.sin(clock * 5)) : 1);
      f.probe.material = s.state === 'changed' ? changed : probeMat;
      f.probe.visible = (s.state === 'check' || s.state === 'changed') && f.k >= 1 && !waiting; f.probe.position.y = H / 2 + .5 + (reduced || s.state === 'changed' ? 0 : Math.sin(clock * 1.5 + f.seed) * .42);
      if (s.agent !== f.tagged) { f.tagged = s.agent; if (s.agent) f.tag.material = badge(s.agent); }
      f.tag.visible = active && s.agent !== undefined && dim === 1 && !waiting;
      f.hit.scale.y = rodWant === 0 ? H + ROD + 1 : H + 1.6; f.hit.position.y = (f.hit.scale.y - H) / 2;
      if (active && s.agent) busy.add(s.agent);
    }

    /* bridge: carries one assembly at a time */
    if (!job && jobs.length) job = { ...jobs.shift()!, a: { ...br } };
    if (!view.live) { job = undefined; jobs = []; }
    if (job && job.f.pos) {
      const f = job.f, at = job.f.pos, up = TOP + H - .1, low = (p: THREE.Vector3) => p.y + H / 2 + .35;
      // over the card, down, lift, across, set down, clear: whether it carries the card, and seconds
      const [carry, dur] = ([[false, 1.5], [false, .9], [true, 1.5], [true, 2], [true, 1.5], [false, .8]] as const)[job.step]!; job.k = Math.min(1, job.k + dt / dur); const k = ease(job.k), a = job.a;
      if (job.step === 0) { br.x = THREE.MathUtils.lerp(a.x, at.x, k); br.z = THREE.MathUtils.lerp(a.z, at.z, k); br.y = THREE.MathUtils.lerp(a.y, .2, k); }
      if (job.step === 1) br.y = THREE.MathUtils.lerp(a.y, low(at), k);
      if (job.step === 2) br.y = THREE.MathUtils.lerp(a.y, up, k);
      if (job.step === 3) { br.x = THREE.MathUtils.lerp(a.x, job.to.x, k); br.z = THREE.MathUtils.lerp(a.z, job.to.z, k); }
      if (job.step === 4) br.y = THREE.MathUtils.lerp(a.y, low(job.to), k);
      if (job.step === 5) br.y = THREE.MathUtils.lerp(a.y, .2, k);
      if (carry) { at.set(br.x, br.y - H / 2 - .35, br.z); f.g.position.copy(at); }
      if (job.k >= 1) { if (job.step === 1 || job.step === 4) knock('grab'); if (job.step === 4) { at.copy(f.to); f.k = 1; } job.step++; job.k = 0; job.a = { ...br }; if (job.step > 5) job = undefined; }
    } else if (!jobs.length) { br.z = damp(br.z, -6.4, .8, dt); br.x = damp(br.x, 0, .8, dt); br.y = damp(br.y, .2, 3, dt); }
    bridge.position.z = br.z - 1.15; trolley.position.x = br.x; const len = 1.2 - br.y; mast.scale.y = len; mast.position.y = br.y + len / 2; grab.position.y = br.y;
    lamp.material.color.setHex(job && Math.sin(clock * 9) > 0 ? 0xffd9a0 : 0x7a4a14);
    for (const [a, c] of crew) { c.p.visible = c.s.visible = size[0] >= 640; c.on = damp(c.on, busy.has(a) ? 1 : 0, 3 * quick, dt); c.s.material.opacity = .28 + .72 * c.on; c.p.position.x = c.base + (reduced ? 0 : Math.sin(clock * .35 + c.base) * .25 * c.on); c.p.rotation.y = c.base * -.035; }

    /* light follows the work */
    if (!reduced && work > 0) U.t.value = clock;
    const power = Math.pow(Math.min(1, work / 9), .7);
    U.power.value = snap ? power : damp(U.power.value, power, 2 * quick, dt);
    U.red.value = damp(U.red.value, view.alarm ? 1 : 0, 3 * quick, dt); const p = U.power.value;
    coreLight.intensity = p * 34; frontLight.intensity = p * 4; aura.material.opacity = p * .13; redLight.intensity = U.red.value * (reduced ? 90 : 75 + 45 * Math.sin(clock * 3)); hemi.intensity = .5 - .22 * U.red.value; key.intensity = 1.15 - .75 * U.red.value;
    if (!reduced && work > 0) { specks.rotation.y = Math.sin(clock * .03) * .08; specks.position.y = Math.sin(clock * .12) * .3; } specks.material.opacity = .12 + p * .45;

    /* camera */
    const phone = size[0] < 640, sel = view.focus === undefined ? undefined : fuel.get(view.focus)?.pos;
    const asp = Math.max(.35, size[0] / size[1]);
    const fit = Math.max(1, (phone ? 1.62 : 1.72) / asp);
    let t = home.t.clone(), d = home.d * fit, az = home.az, el = home.el;
    if (sel) { t.lerp(V(sel.x, TOP + 1.2, sel.z), .55); d *= phone ? 1.02 : .74; el = .46; az = THREE.MathUtils.clamp(sel.x * .018, -.12, .12); }
    if (view.big) { el = .42; t.y += .3; }
    // Frame the first picture and any new layout immediately. Ease only a viewer's move.
    const elevation = THREE.MathUtils.clamp(el + cam.uEl, .3, 1.25);
    if (fitCamera || reduced) {
      cam.t.copy(t);
      cam.d = d * cam.zoom;
      cam.az = az + cam.uAz;
      cam.el = elevation;
      fitCamera = false;
    } else {
      cam.t.lerp(t, 1 - Math.exp(-1.9 * dt));
      cam.d = damp(cam.d, d * cam.zoom, 1.9, dt);
      cam.az = damp(cam.az, az + cam.uAz, 1.9 * 1.6, dt);
      cam.el = damp(cam.el, elevation, 1.9 * 1.6, dt);
    }
    camera.position.set(cam.t.x + Math.sin(cam.az) * Math.cos(cam.el) * cam.d, cam.t.y + Math.sin(cam.el) * cam.d, cam.t.z + Math.cos(cam.az) * Math.cos(cam.el) * cam.d); camera.lookAt(cam.t);
  }

  const ray = new THREE.Raycaster();
  const lost = (e: Event) => { e.preventDefault(); badges.abort(); onLost(); };
  canvas.addEventListener('webglcontextlost', lost);
  const resize = (w: number, h: number) => {
    fitCamera = true;
    size = [w, h];
    const dpr = Math.min(window.devicePixelRatio || 1, slow ? 0.8 : w * h > 2.2e6 ? 1.5 : 2);
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); composer.setPixelRatio(dpr); composer.setSize(w, h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  return {
    view, cam, setLattice, sync, update, resize,
    render: () => composer.render(),
    /** Told how long each frame took: lower the resolution after sustained slow frames. */
    pace(ms: number) {
      if (slow || ++frames <= 40) return;
      took += Math.min(ms, 300);
      if (frames === 120) { if (took / 80 > 40) { slow = true; resize(...size); } frames = took = 0; }
    },
    /** Whether something is being carried or moving, so the picture is worth drawing at full rate. */
    moving: () => job !== undefined || jobs.length > 0 || [...fuel.values()].some((f) => f.k < 1 || (f.rodK > 0 && f.rodK < 1)),
    pick(x: number, y: number): string | undefined {
      ray.setFromCamera(new THREE.Vector2(x / size[0] * 2 - 1, 1 - y / size[1] * 2), camera);
      const hit = ray.intersectObjects([...fuel.values()].filter((f) => f.g.visible).map((f) => f.hit))[0];
      return hit?.object.userData['id'] as string | undefined;
    },
    dispose() {
      badges.abort();
      canvas.removeEventListener('webglcontextlost', lost);
      // A rack may already be empty. Its shared resources outlive individual assemblies.
      const geometries = new Set<THREE.BufferGeometry>([holeGeo, fuelGeo, bailGeo, pickGeo, haloGeo, plumeGeo, shaftGeo, collarGeo, headGeo, ringGeo, probeGeo]);
      const materials = new Set<THREE.Material>([blank, changed, holeMat, brass, rodSteel, scramRed, probeMat, hitMat, ...logo.values()]);
      const textures = new Set<THREE.Texture>(Object.values(T));
      holes?.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) geometries.add(m.geometry);
        for (const mat of m.material ? [m.material].flat() : []) materials.add(mat);
      });
      for (const g of geometries) g.dispose();
      for (const mat of materials) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) textures.add(v);
        mat.dispose();
      }
      for (const t of textures) t.dispose();
      // The bloom pass leaves its high pass material to the caller in three 0.187.
      bloom.materialHighPassFilter.dispose();
      for (const pass of composer.passes) pass.dispose();
      composer.dispose();
      renderer.dispose();
      // The view replaces this canvas when its rendering mode changes. Release the
      // context only once detached, after removing the genuine loss listener.
      if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
    },
  };
}
