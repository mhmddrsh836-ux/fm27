import * as T from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { clone } from './vendor/utils/SkeletonUtils.js';

// World: +X downfield toward away goal, +Z toward near touchline, +Y up.
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n)), V=(x,y,z)=>new T.Vector3(x,y,z);
const N = ['hips','chest','head','lShoulder','lElbow','rShoulder','rElbow','lHip','lKnee','lBoot','rHip','rKnee','rBoot'];
const parent=[-1,0,1,1,3,1,5,0,7,8,0,10,11];
const offset=[[0,.92,0],[0,.19,0],[0,.46,0],[-.23,.26,0],[0,-.26,0],[.23,.26,0],[0,-.26,0],[-.11,-.005,0],[0,-.43,0],[0,-.43,0],[.11,-.005,0],[0,-.43,0],[0,-.43,0]];
const absolute = offset.map((a,i)=>{let p=V(...a);for(let j=parent[i];j>=0;j=parent[j]) p.add(V(...offset[j]));return p;});
function geometry(){
  const pos=[],norm=[],skin=[],weights=[],palette=[];
  function add(g,j,p,c,sx=1,sy=1,sz=1,blend=null){
    const q=g.attributes.position, n=g.attributes.normal,a=g.index?.array;
    for(let k=0;k<(a?.length||q.count);k++){
      const i=a?a[k]:k,x=q.getX(i),y=q.getY(i),z=q.getZ(i);
      pos.push(x*sx+p.x,y*sy+p.y,z*sz+p.z);
      const u=V(n.getX(i)/sx,n.getY(i)/sy,n.getZ(i)/sz).normalize();norm.push(u.x,u.y,u.z);
      const w=blend?blend[1]*(y+.5):0; skin.push(j,blend?.[0]??0,0,0);weights.push(1-w,w,0,0);palette.push(c);
    }
  }
  const sphere=new T.SphereGeometry(1,10,6), box=new T.BoxGeometry(1,1,1), tube=new T.CylinderGeometry(1,1,1,8,2);
  const at=(j,x=0,y=0,z=0)=>absolute[j].clone().add(V(x,y,z));
  add(sphere,0,at(0,0,.04,0),1,.245,.16,.145);
  add(sphere,1,at(1,0,.115,0),0,.255,.295,.15);
  add(sphere,2,at(2,0,.067,0),2,.119,.147,.111);
  add(sphere,2,at(2,0,.151,-.018),3,.123,.087,.114);
  for(const [a,b,h,k,f] of [[3,4,7,8,9],[5,6,10,11,12]]){
    add(sphere,a,at(a,0,-.04,0),0,.098,.136,.095);
    add(tube,a,at(a,0,-.177,0),2,.058,.17,.059,[b, .20]);
    add(sphere,b,at(b,0,-.107,0),2,.050,.155,.049);
    add(sphere,h,at(h,0,-.119,0),1,.123,.20,.11);
    add(tube,h,at(h,0,-.31,0),2,.074,.23,.084,[k,.17]);
    add(sphere,k,at(k,0,-.165,0),0,.077,.247,.076);
    add(sphere,f,at(f,0,-.015,.045),4,.082,.051,.159);
  }
  sphere.dispose();tube.dispose();box.dispose();
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.setAttribute('normal',new T.Float32BufferAttribute(norm,3));
  geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(skin,4));geo.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
  return {geo,palette};
}
const rad=Math.PI/180;
// Cycle bounds measured from matched poses in CMU captures. Normalized phase interpolates by distance traveled.
const gait={jog:{start:7/30,du:23/30,stride:1.8769},sprint:{start:0,du:22/30,stride:2.3844}};
function frame(r,clip,t){
  const b=r.bones; for(const j of b)j.rotation.set(0,0,0); b[0].position.set(...offset[0]);
  const ph=t*Math.PI*2;
  if(clip==='run'||clip==='jog'){
    const a=clip==='run'? .91:.57, d=Math.sin(ph);
    b[0].position.y+=.035*(1-Math.cos(ph*2));b[1].rotation.x=.15;
    for(const [q,s] of [[0,1],[1,-1]]){const w=d*s, sh=3+2*q,h=7+3*q;
      b[h].rotation.x=a*w;b[h+1].rotation.x=Math.max(0,-w)*1.08;
      b[sh].rotation.x=-w*.72;b[sh+1].rotation.x=-.82;
      b[sh].rotation.z=(q===0?-1:1)*.10;
    }
  } else if (clip==='shot'||clip==='pass'){
    const u=clamp(t,0,1); const wind=Math.sin(Math.PI*clamp(u/.42,0,1)), swing=Math.sin(Math.PI*clamp((u-.30)/.7,0,1));
    b[10].rotation.x=.56*wind-(clip==='shot'?1.18:.70)*swing;b[11].rotation.x=1.2*wind+.10*swing;b[1].rotation.x=.23*swing;
    b[3].rotation.z=-.60*wind-.25*swing;b[5].rotation.z=.4*wind+.25*swing;
  } else if(clip==='celebrate'){
    const u=Math.sin(Math.PI*clamp(t,0,1)*.88);b[3].rotation.z=-2.60*u;b[5].rotation.z=2.60*u;b[4].rotation.z=-.45*u;b[6].rotation.z=.45*u;b[0].position.y+=Math.max(0,Math.sin(t*18))*.18*u;
  } else { b[1].rotation.y=.05*Math.sin(ph);b[1].rotation.z=.035*Math.sin(ph); }
}
function kitGeometry(base,colors){
  const g=new T.BufferGeometry();for(const [k,a] of Object.entries(base.geo.attributes))g.setAttribute(k,a);
  const cs=colors.map(c=>new T.Color(c)),arr=[];
  for(const k of base.palette){const c=cs[k];arr.push(c.r,c.g,c.b);}
  g.setAttribute('color',new T.Float32BufferAttribute(arr,3));return g;
}
function rig(g,m){
  const b=N.map((n,i)=>{const k=new T.Bone();k.name=n;k.position.set(...offset[i]);return k;});
  b.forEach((k,i)=>{if(parent[i]>=0)b[parent[i]].add(k);});
  const mesh=new T.SkinnedMesh(g,m);mesh.add(b[0]);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton(b));mesh.frustumCulled=false;
  return {mesh,bones:b,x:0,z:0,phase:0,placed:false};
}
function pitchMap(){
  const c=document.createElement('canvas');c.width=1024;c.height=640;const g=c.getContext('2d');
  for(let i=0;i<14;i++){g.fillStyle=i%2?'#36774b':'#326e45';g.fillRect(i*1024/14,0,1024/14+1,640);}
  g.lineWidth=2;g.strokeStyle='#d1e4c9';g.fillStyle=g.strokeStyle;g.strokeRect(30,28,964,584);
  g.beginPath();g.moveTo(512,28);g.lineTo(512,612);g.stroke();g.beginPath();g.arc(512,320,84,0,Math.PI*2);g.stroke();
  for(const x of [30,994]){const sign=x<500?1:-1;g.strokeRect(x,139,sign*162,362);g.strokeRect(x,240,sign*54,160);g.beginPath();g.arc(x+sign*108,320,2.5,0,7);g.fill();}
  g.beginPath();g.arc(512,320,3,0,7);g.fill();
  const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;return t;
}
export function createMatchRenderer({ maxDpr=1.25, camera='broadcast', assetUrl=null }={}){
  let el,r,scene,cam,raf,ro,live=null,matchId,lastSeq=-1,lastTime=0,activeTime=0,frameNo=0,special=null;
  let base,ball,ground,shadow,mat,rigs=new Map(),teams={},metrics=[],measuring=false,measureStarted=0,reportFrameTime;
  let lod=null, inflight=null, epoch=0, scaleCap=maxDpr, profiling=false;
  const ballspeed=1.25;
  function prepare(){
    if(!assetUrl)return Promise.resolve(); if(inflight)return inflight;
    const myEpoch=epoch;
    inflight=(assetUrl instanceof ArrayBuffer ? new GLTFLoader().parseAsync(assetUrl,'') : new GLTFLoader().loadAsync(assetUrl)).then(value=>{ if(myEpoch!==epoch)return;lod=value;findAtlas();
      if(live){for(const o of rigs.values())remove(o);rigs.clear();update(live,[]);}
    });return inflight;
  }
  let atlas=null;
  function findAtlas(){atlas=null;if(!lod)return;const mats=new Set();let map=null;
    lod.scene.traverse(o=>{if(!o.isMesh)return;for(const m of (Array.isArray(o.material)?o.material:[o.material])){if(m)mats.add(m);if(m?.map)map=m.map;}});
    if(mats.size===1&&map)atlas=map;}
  function atlasMaterial(shirt,shorts){
    const key='atlas|'+shirt+'|'+shorts;if(teams[key])return teams[key];
    const m=new T.MeshStandardMaterial({map:atlas,vertexColors:true,roughness:.78,metalness:0,alphaTest:.5,side:T.DoubleSide});
    m.onBeforeCompile=sh=>{sh.uniforms.uKitA={value:new T.Color(shirt)};sh.uniforms.uKitB={value:new T.Color(shorts)};
      sh.fragmentShader='uniform vec3 uKitA;\nuniform vec3 uKitB;\n'+sh.fragmentShader.replace('#include <color_fragment>',
        'float kSh=step(0.5,vColor.g);\nfloat kOn=step(0.5,max(vColor.r,vColor.g));\ndiffuseColor.rgb=mix(diffuseColor.rgb,mix(uKitA,uKitB,kSh),kOn);');};
    m.customProgramCacheKey=()=>key;teams[key]=m;return m;}
  function makeLod(team){
    const model=clone(lod.scene);model.rotation.y=Math.PI;const mesh=new T.Group();mesh.add(model);
    const cl=live.teamColours?.[team]||{};
    if(atlas){const m=atlasMaterial(cl.shirt||(team==='away'?'#5caefa':'#b51c45'),cl.shorts||(team==='away'?'#162747':'#efe9d3'));
      model.traverse(o=>{if(!o.isMesh)return;o.frustumCulled=false;o.material=m;});}
    else{let kits=teams['lod:'+kitKey(cl,team)];
    if(!kits){kits=teams['lod:'+kitKey(cl,team)]={};}
    model.traverse(o=>{if(!o.isMesh)return;o.frustumCulled=false;const bind=m=>{
      if(!m?.name.match(/^(Jersey|Shorts|Sock)/))return m;if(!kits[m.uuid]){const n=m.clone();const isSh=m.name.startsWith('Shorts');n.color.set(isSh?(cl.shorts||(team==='away'?'#162747':'#efe9d3')):(cl.shirt||(team==='away'?'#5caefa':'#b51c45')));kits[m.uuid]=n;}return kits[m.uuid];};o.material=Array.isArray(o.material)?o.material.map(bind):bind(o.material);});}
    const mixer=new T.AnimationMixer(model), clips={};
    if(!lod.compiled){lod.compiled={};for(const c of lod.animations){const k=c.name.replace('CMU_','').toLowerCase(),v=c.clone();
      v.tracks=v.tracks.filter(t=>!(/(?:^|\.)Root\.position$/.test(t.name)));lod.compiled[k]=v;}}
    for(const [k,c] of Object.entries(lod.compiled)){const a=mixer.clipAction(c);a.setEffectiveWeight(0);clips[k]={a, seam:gait[k]?mixer.clipAction(c.clone()):null};if(clips[k].seam)clips[k].seam.setEffectiveWeight(0);}
    return {mesh,model,mixer,clips,x:0,z:0,phase:0,placed:false,kind:null,fade:1,loopPhase:0,pace:0};
  }
  const classOf=k=>({run:'sprint',jog:'jog',shot:'shot',celebrate:'idle',idle:'idle',pass:'idle'}[k]??k);
  function pose(o,kind,t,dt=0,dist=0){
    if(!o.mixer){frame(o,kind,t);return;}
    let name=classOf(kind);if(!o.clips[name])name='jog';
    if(name!==o.kind){o.from=o.kind;o.fromTime=o.poseTime??0;o.kind=name;o.fade=o.from?0:1;}
    o.fade=Math.min(1,o.fade+dt/.18);
    const fw=o.fade*o.fade*(3-2*o.fade);
    if(fw>=1)o.from=null;
    const cyc=gait[name];
    if(cyc)o.loopPhase=(o.loopPhase+dist/cyc.stride)%1;
    o.poseTime=cyc?o.loopPhase:t;
    for(const k in o.clips){if(k!==o.kind&&k!==o.from){const c=o.clips[k];if(c.a.isRunning())c.a.stop();if(c.seam&&c.seam.isRunning())c.seam.stop();}}
    mixOne(o,o.kind,o.poseTime,o.from?fw:1);
    if(o.from)mixOne(o,o.from,o.fromTime,1-fw);
    o.mixer.update(0);
  }
  function mixOne(o,n,time,w){
    const c=o.clips[n];if(!c||w<=0)return;const a=c.a,seam=c.seam,spec=gait[n];
    if(!a.isRunning())a.play();
    a.enabled=true;
    if(spec){
      const ts=time*spec.du,width=.11;
      if(time>1-width&&seam){
        let k=(time-(1-width))/width;k=k*k*(3-2*k);
        a.time=spec.start+ts;a.setEffectiveWeight(w*(1-k));
        if(!seam.isRunning())seam.play();
        seam.enabled=true;seam.time=spec.start;seam.setEffectiveWeight(w*k);
      }else{
        a.time=spec.start+ts;a.setEffectiveWeight(w);
        if(seam&&seam.isRunning())seam.setEffectiveWeight(0);
      }
    }else{
      const d=a.getClip().duration;
      a.time=n==='idle'?((time%d)+d)%d:clamp(time+(n==='shot'?.70:0),0,d-.001);
      a.setEffectiveWeight(w);
      if(seam&&seam.isRunning())seam.setEffectiveWeight(0);
    }
  }
  const px=v=>clamp(Number(v)||0,-52,52), pz=v=>clamp(Number(v)||0,-33,33);
  const kitKey=(a,s)=>[s,a?.shirt|| (s==='home'?'#b51c45':'#5caefa'),a?.shorts||(s==='home'?'#efe9d3':'#162747')].join('|');
  function getKit(team,s){
    const c=live.teamColours?.[team],k=kitKey(c,s);
    if(!teams[k])teams[k]=kitGeometry(base,[c?.shirt||(s==='home'?'#b51c45':'#5caefa'),c?.shorts||(s==='home'?'#efe9d3':'#162747'),'#bf855c','#322721','#101628']);
    return teams[k];
  }
  function remove(obj){scene.remove(obj.mesh);obj.mixer?.stopAllAction();obj.mesh.traverse(o=>{if(o.isSkinnedMesh)o.skeleton.dispose();});}
  function mount(container){
    if(r||el)throw new Error('Already mounted'); el=container;
    try{
      r=new T.WebGLRenderer({antialias:false,alpha:false,powerPreference:'high-performance'});
      r.outputColorSpace=T.SRGBColorSpace; r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1.24;
      r.domElement.style.cssText='display:block;width:100%;height:100%;touch-action:manipulation';
      el.append(r.domElement);scene=new T.Scene();scene.background=new T.Color('#14272b');
      cam=new T.PerspectiveCamera(camera==='tactical'?51:38,1,.25,250);
      scene.add(new T.HemisphereLight('#eaf3ff','#586838',2.1));const sun=new T.DirectionalLight('#ffe1aa',2.4);sun.position.set(-18,48,26);scene.add(sun);
      ground=new T.Mesh(new T.PlaneGeometry(112,72),new T.MeshStandardMaterial({map:pitchMap(),roughness:1}));ground.rotation.x=-Math.PI/2;scene.add(ground);
      const post=new T.BoxGeometry(.13,2.45,.13),bar=new T.BoxGeometry(.13,.13,7.32),white=new T.MeshBasicMaterial({color:'#e4f6e8'});
      const rails=new T.BoxGeometry(2,.06,.06),netmat=new T.MeshBasicMaterial({color:'#87a695'});
      for(const x of [-52.7,52.7]){for(const z of [-3.66,3.66]){const o=new T.Mesh(post,white);o.position.set(x,1.225,z);scene.add(o);const a=new T.Mesh(rails,netmat);a.position.set(x+Math.sign(x),.035,z);scene.add(a);}const o=new T.Mesh(bar,white);o.position.set(x,2.45,0);scene.add(o);}
      ball=new T.Mesh(new T.SphereGeometry(.23,12,8),new T.MeshBasicMaterial({color:'#fff4c0'}));scene.add(ball);ball.position.y=.23;
      base=geometry();mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.78});
      shadow=new T.InstancedMesh(new T.CircleGeometry(.52,10),new T.MeshBasicMaterial({color:'#152d22',transparent:true,opacity:.42,depthWrite:false}),22);shadow.count=0;shadow.frustumCulled=false;scene.add(shadow);
      r.domElement.addEventListener('webglcontextlost',loss); r.domElement.addEventListener('webglcontextrestored',restore);
      ro=new ResizeObserver(resize);ro.observe(el);resize();raf=requestAnimationFrame(tick);
    }catch(e){dispose();throw e;}
    return api;
  }
  function setScale(v){scaleCap=clamp(Number(v)||1,.55,4);resize();}
  function loss(e){e.preventDefault();if(raf)cancelAnimationFrame(raf);raf=0;if(measuring)finishBenchmark('webgl-context-lost');}
  function restore(){if(r&&!raf){lastTime=0;raf=requestAnimationFrame(tick);}}
  function resize(){if(!r)return;const w=Math.max(1,el.clientWidth),h=Math.max(1,el.clientHeight);r.setPixelRatio(clamp(devicePixelRatio||1,.55,scaleCap));r.setSize(w,h,false);cam.aspect=w/h;
    const extra=Math.max(0,1.7/cam.aspect-1);
    if(camera==='side'){cam.fov=43;cam.position.set(-7.5,1.6,7);cam.lookAt(-7.5,1.05,15);}
    else if(camera==='touchline'){cam.fov=43;cam.position.set(11,14,28);cam.lookAt(1,0,13);}
    else if(camera==='tactical'){cam.fov=51;cam.position.set(0,58+extra*25,53+extra*18);cam.lookAt(0,0,0);}
    else {cam.fov=38;updateCamera(0,true);}
    cam.updateProjectionMatrix();}
  // Broadcast framing: low side/three-quarter camera that follows the ball, so
  // a 390x272 backing store still shows a match rather than a full-pitch map.
  // Tight ball-following broadcast camera: at 390x272 (or a smaller panel) the
  // players have to read as people, so the frame covers roughly a 24x17 unit
  // window of the pitch instead of the whole 105x68 pitch.
  let camX=0,camZ=0;
  function updateCamera(dt=0,snap=false){
    if(!cam||(camera!=='broadcast'&&camera!=='follow'))return;
    const bx=live?.ball?.x!=null?px(live.ball.x):0;
    const bz=live?.ball?.z!=null?pz(live.ball.z):0;
    const tx=clamp(bx*0.92,-44,44), tz=clamp(bz*0.55,-16,16);
    const k=snap||!dt?1:Math.min(1,dt/380);
    camX+=(tx-camX)*k; camZ+=(tz-camZ)*k;
    // Camera sits on the +z touchline side, 21 units up and 24 back from the
    // ball zone: ~41 degrees down, ~22 units of pitch height in frame, so a
    // player is ~8% of frame height (11 px on a 142 px panel, 22 px on 272).
    cam.position.set(camX,21,camZ+24);
    cam.lookAt(camX,1.1,camZ);
    cam.updateProjectionMatrix();
  }
  function update(snapshot,newEvents=[]){
    if(!r||!snapshot||snapshot.matchId==null)return;
    if(snapshot.matchId!==matchId){for(const o of rigs.values())remove(o);rigs.clear();matchId=snapshot.matchId;lastSeq=-1;special=null;activeTime=0;ball.position.set(0,.23,0);}
    live=snapshot;
    const incoming=new Set();
    for(const p of (snapshot.activePlayers||[]).slice(0,22)){
      if(p.id==null||incoming.has(p.id))continue;incoming.add(p.id);
      const side=p.team==='away'?'away':'home',g=lod?null:getKit(p.team,side);let o=rigs.get(p.id);
      if(!o){o=lod?makeLod(side):rig(g,mat);o.phase=rigs.size*.31;rigs.set(p.id,o);scene.add(o.mesh);}else if(g&&o.mesh.geometry!==g)o.mesh.geometry=g;
      o.data=p;
    }
    for(const [id,o] of rigs)if(!incoming.has(id)){remove(o);rigs.delete(id);}
    for(const e of [...newEvents].sort((a,b)=>a.seq-b.seq)){
      if(!Number.isSafeInteger(e.seq)||e.seq<=lastSeq||(e.matchId!=null&&e.matchId!==matchId))continue;
      lastSeq=e.seq;
      if(['shot','goal','card','substitution'].includes(e.type))special={e,start:activeTime};
    }
  }
  const temp=new T.Object3D();
  let calls=0, tris=0;
  function tick(ms){
    if(profiling){raf=requestAnimationFrame(tick);return;}
    const dt=lastTime?ms-lastTime:0;lastTime=ms;raf=requestAnimationFrame(tick);
    frameStep(dt);
  }
  function frameStep(dt){
    if(document.hidden||!live)return;
    updatePlayers(dt);
    updateCamera(dt);
    r.render(scene,cam);frameNo++;
    if(measuring&&dt>0){metrics.push(dt);calls+=r.info.render.calls;tris+=r.info.render.triangles;if(performance.now()-measureStarted>=measuring)finishBenchmark();}
  }
  function updatePlayers(dt){
    if(!live)return;
    const speed=clamp(Number(live.speed??1)||0,0,5),run=!live.paused&&!live.modalOpen&&speed>0;
    if(run)activeTime+=Math.min(.10,dt/1000)*speed;
    const eventAge=special? activeTime-special.start: Infinity;
    let count=0;
    for(const [id,o] of rigs){
      const p=o.data, targetX=px(p.x),targetZ=pz(p.z), ox=o.x,oz=o.z;
      if(!o.placed){o.x=targetX;o.z=targetZ;o.placed=true;}
      else if(run){const w=1-Math.exp(-Math.min(dt,.10*1000)*.006*Math.max(1,speed));o.x+=(targetX-o.x)*w;o.z+=(targetZ-o.z)*w;}
      const dx=o.x-ox,dz=o.z-oz,d=o.posed?Math.hypot(dx,dz):0;
      if(Number.isFinite(p.facing))o.mesh.rotation.y=p.facing;
      else if(d>.012)o.mesh.rotation.y=Math.atan2(dx,dz);
      else if(!o.lastFacing)o.mesh.rotation.y=p.team==='away'?-Math.PI/2:Math.PI/2;
      o.lastFacing=true;
      const actor=special?.e.actorId===id, event=special?.e.type;
      const direction=({veerLeft:'runveerleft',veerRight:'runveerright',turnLeft:'runturnleft',turnRight:'runturnright',sidestepLeft:'sidestepleft',sidestepRight:'sidestepright'})[p.locomotion];
      const step=Math.min(.10,dt/1000), inst=step>0?d/step:0;
      o.pace=(o.pace??0)+(inst-(o.pace??0))*Math.min(1,step*11);
      if(actor&&eventAge<2.48&&(event==='goal'||event==='shot'))pose(o,'shot',eventAge,step,d);
      else if(run||!o.posed){
        const moving=o.kind==='jog'||o.kind==='sprint'?o.pace>.48:o.pace>.69;
        const fast=o.kind==='sprint'?o.pace>2.62:o.pace>2.98;
        let motion=direction||(moving?(fast?'run':'jog'):'idle');
        if(direction!==o.lastDirection){o.moveStart=activeTime;o.lastDirection=direction;}
        const time=Number.isFinite(p.motionTime)?p.motionTime:(direction?activeTime-o.moveStart:activeTime*.75+o.phase);
        pose(o,motion,time,step,d);
      }
      o.posed=true;
      o.mesh.position.set(o.x,0,o.z);
      temp.position.set(o.x,.018,o.z);temp.rotation.set(-Math.PI/2,0,0);temp.scale.set(1.35,.82,1);temp.updateMatrix();shadow.setMatrixAt(count++,temp.matrix);
    }
    shadow.count=count;shadow.instanceMatrix.needsUpdate=true;
    if(run||frameNo===0){const x=px(live.ball?.x),z=pz(live.ball?.z); const w=frameNo===0?1:clamp(dt*.010,0,1);ball.position.x+=(x-ball.position.x)*w;ball.position.z+=(z-ball.position.z)*w;ball.position.y=.23+Math.max(0,Number(live.ball?.height)||0);ball.rotation.x+=dt/1000*ballspeed;}
  }
  function finishBenchmark(error){
    const a=metrics.sort((x,y)=>x-y), n=a.length;const at=p=>n?a[Math.min(n-1,Math.floor((n-1)*p))]:null;
    const out={error,model:lod?'mpfb-broadcast':'procedural-fallback',players:rigs.size,frames:n,elapsedMs:n?a.reduce((x,y)=>x+y,0):0,medianMs:at(.50),p95Ms:at(.95),avgFPS:n?1000*n/a.reduce((x,y)=>x+y,0):null,drawCalls:n?Math.round(calls/n):null,triangles:n?Math.round(tris/n):null,width:r?.domElement.width,height:r?.domElement.height,dpr:r?.getPixelRatio(),renderer:r?.getContext().getParameter(r.getContext().getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL??r.getContext().RENDERER)};
    measuring=false;reportFrameTime?.(out);reportFrameTime=null;
  }
  // Real draw cost: render one frame synchronously and force the GPU to finish
  // before stopping the clock. Not a rAF interval: the clock starts after the
  // callback would have started and stops only once the pixels are read back.
  function measureDraw(frames=90){
    if(!r||!live)return Promise.reject(new Error('measureDraw needs a live scene'));
    const gl=r.getContext(); if(!gl)return Promise.reject(new Error('no gl context'));
    const px=new Uint8Array(4), wasLive=measuring; measuring=0;
    try{
      for(let i=0;i<6;i++){ updatePlayers(16); r.render(scene,cam); gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px); }
      const times=[]; const n=clamp(Math.round(frames),10,400);
      for(let i=0;i<n;i++){
        const t0=performance.now();
        updatePlayers(16);
        r.render(scene,cam);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
        times.push(performance.now()-t0);
      }
      times.sort((a,b)=>a-b);
      const at=p=>times[Math.min(times.length-1,Math.floor(p*times.length))];
      return Promise.resolve({drawMedianMs:at(.5),drawP95Ms:at(.95),frames:times.length,triangles:r.info.render.triangles,drawCalls:r.info.render.calls,width:r.domElement.width,height:r.domElement.height});
    }catch(e){ return Promise.reject(e); } finally { measuring=wasLive; }
  }
  function benchmark(ms=12000){if(!r||!live||document.hidden||measuring)return Promise.reject(new Error('Start an active, visible match and wait for any current benchmark.')); metrics=[];calls=0;tris=0;measureStarted=performance.now();measuring=clamp(ms,1000,30000);return new Promise(resolve=>reportFrameTime=resolve);}
  function dispose(){
    if(raf)cancelAnimationFrame(raf);raf=0;ro?.disconnect();document.removeEventListener('visibilitychange',visibility);if(measuring)finishBenchmark('disposed');
    if(scene){for(const o of rigs.values())remove(o);const gs=new Set(),ms=new Set(),ts=new Set();scene.traverse(o=>{if(o.geometry)gs.add(o.geometry);if(o.material)ms.add(o.material);});for(const g of Object.values(teams)){if(g.isBufferGeometry)gs.add(g);else if(g.isMaterial)ms.add(g);else for(const m of Object.values(g))ms.add(m);}if(lod)lod.scene.traverse(o=>{if(o.geometry)gs.add(o.geometry);for(const m of (Array.isArray(o.material)?o.material:[o.material]))if(m)ms.add(m);});if(base)gs.add(base.geo);if(mat)ms.add(mat);for(const m of ms){if(m.map)ts.add(m.map);m.dispose();}for(const g of gs)g.dispose();for(const t of ts)t.dispose();}
    r?.domElement.removeEventListener('webglcontextlost',loss);r?.domElement.removeEventListener('webglcontextrestored',restore);r?.domElement.remove();r?.dispose();r=null;scene=null;el=null;ro=null;rigs.clear();teams={};live=null;matchId=null;special=null;lastSeq=-1;lastTime=0;activeTime=0;frameNo=0;epoch++;lod=null;inflight=null;
  }
  function visibility(){lastTime=0;if(document.hidden&&measuring)finishBenchmark('tab-hidden');}
  function profile(n=12){
    if(!r||!scene||!cam||!live)return null;
    const gl=r.getContext(),px=new Uint8Array(4);
    profiling=true;
    try{
      frameStep(16.7);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
      let sub=0,tot=0;
      for(let i=0;i<n;i++){
        const t0=performance.now();
        frameStep(16.7);
        const tS=performance.now();
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
        const t1=performance.now();
        sub+=tS-t0;tot+=t1-t0;
      }
      return {frames:n,submitMs:sub/n,totalMs:tot/n,calls:r.info.render.calls,tris:r.info.render.triangles,sync:'readpixels'};
    }finally{profiling=false;}
  }
  function profileCpu(n=60){
    if(!live)return null;
    profiling=true;
    try{
      updatePlayers(16.7);
      const t0=performance.now();
      for(let i=0;i<n;i++)updatePlayers(16.7);
      const t1=performance.now();
      return {frames:n,cpuMs:(t1-t0)/n};
    }finally{profiling=false;}
  }
  function diag(){
    let inView=0;if(el){const b=el.getBoundingClientRect(),h=window.innerHeight||1,w=window.innerWidth||1;
      const vis=Math.max(0,Math.min(b.bottom,h)-Math.max(b.top,0))*Math.max(0,Math.min(b.right,w)-Math.max(b.left,0));
      inView=b.width*b.height>0?vis/(b.width*b.height):0;}
    return {hidden:!!document.hidden,visibility:document.visibilityState,inView:+inView.toFixed(2),dpr:devicePixelRatio||1,scale:scaleCap,
      cores:navigator.hardwareConcurrency||null,ua:/Android/i.test(navigator.userAgent)?'android':'other'};
  }
  const api={mount:(container)=>{const val=mount(container);document.addEventListener('visibilitychange',visibility);return val;},update,resize,dispose,benchmark,measureDraw,prepare,setScale,profile,profileCpu,diag,stats:()=>({aspect:cam.aspect,fov:cam.fov,pos:[cam.position.x,cam.position.y,cam.position.z],rigs:rigs.size,calls:r?r.info.render.calls:0,tris:r?r.info.render.triangles:0,scale:scaleCap})};return api;
}
const selfBase=(import.meta&&import.meta.url)||'';
const renderer=selfBase?createMatchRenderer({assetUrl:new URL('./assets/player.glb',selfBase).href}):null;
export const mount=renderer?.mount, update=renderer?.update, resize=renderer?.resize, dispose=renderer?.dispose, benchmark=renderer?.benchmark, measureDraw=renderer?.measureDraw, prepare=renderer?.prepare;
