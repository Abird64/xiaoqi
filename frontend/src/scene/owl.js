import { createAttention } from '../owl-attention.js';
import { heldGlass } from './glass.js';
import { makeUpperLid } from './owl-lid.js';
import { pile } from './owl-fleece.js';
import { cornea, eyeX, eyeY, eyeWidth, eyeHeight, knitRow, plume, skull, crownHeight, stuffed, cord, mask, maskPoint, faceDepth, beak } from './owl-shapes.js';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const brown = 0xb56c43, cinnamon = 0xbd7951, cream = 0xffe6cd, gold = 0xffb441;

const sides = [-1, 1];

function joint(parent, name, x, y, z) {
  const node = new T.Group();
  node.name = name;
  node.position.set(x,y,z);
  parent.add(node);
  return node;
}

// 每个关节的绒毛、缝线和羽片合并为一份几何体，共用顶点色材质。
function plush(parent, material) {
  const parts = [];
  function add(geo, hex, x, y, z, rx=0, ry=0, rz=0) {
    geo.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z);
    if (geo.hasAttribute('color')) {
      parts.push(geo);
      return;
    }
    const color = new T.Color(hex);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i=0; i<colors.length; i+=3) color.toArray(colors,i);
    geo.setAttribute('color', new T.BufferAttribute(colors,3));
    parts.push(geo);
  }
  function oval(hex,x,y,z,w,h,d,rz=0,rx=0,ry=0,n=16) {
    add(new T.SphereGeometry(1,n,n/2).scale(w,h,d),hex,x,y,z,rx,ry,rz);
  }
  function finish(fibers=0,trim) {
    const base = mergeGeometries(parts);
    const geometry = fibers ? mergeGeometries([base,pile(base,fibers,trim)]) : base;
    const mesh = new T.Mesh(geometry,material);
    if (fibers) mesh.userData.baseCount = base.index.count;
    mesh.castShadow = true;
    parent.add(mesh);
    parts.length = 0;
    return mesh;
  }
  return {add,oval,finish};
}

// 固定种子的短绒颗粒，只生成一次。高频部分交给 mipmap 在远景滤除。
function fleece() {
  const pixels = new Uint8Array(256*256*4);
  let seed = 47;
  const grain = new Float32Array(256*256);
  for (let i=0;i<grain.length;i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    grain[i] = seed/4294967296-.5;
  }
  // 相邻纤维成簇，沿布纹略微拉长。
  const at = (x,y)=>grain[(x&255)+256*(y&255)];
  for (let y=0;y<256;y++) for (let x=0;x<256;x++) {
    const i = (y*256+x)*4;
    const tuft = at(x,y)*.9 + .36*(at(x,y-1)+at(x,y+1)) +
      .21*(at(x-1,y)+at(x+1,y));
    pixels.fill(T.MathUtils.clamp(208+tuft*114,127,255),i,i+3);
    pixels[i+3] = 255;
  }
  const map = new T.DataTexture(pixels,256,256);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(3,1.5);
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return new T.MeshPhysicalMaterial({
    vertexColors:true, roughness:1, map, bumpMap:map, bumpScale:.004,
    sheen:.32, sheenColor:0xffdcc0, sheenRoughness:.85,
  });
}

function buildHead(head, fabric) {
  const {oval,add,finish} = plush(head,fabric);
  add(skull(),brown,0,0,0);
  add(mask(),cream,0,0,0);
  const eyes = [];
  const glass = new T.MeshStandardMaterial({vertexColors:true, roughness:.32});
  const shine = new T.MeshBasicMaterial({vertexColors:true});
  for (const s of sides) {
    // 冠部拼缝，针脚沿前后两片绒布的交界排列。
    for (let i=0;i<20;i++) {
      const a = .33+i*.063;
      const y = crownHeight*Math.sin(a);
      oval(0xf2c097,0,y,faceDepth(0,y,s)+s*.0008,.0016,.005,.0017,0,-s*a,0,8);
    }
    for (let i=0;i<33;i++) {
      const p = maskPoint(s*(i+.15)/33,.997);
      const q = maskPoint(s*(i+.73)/33,.997);
      add(cord([p.toArray(),q.toArray()],.0014,2),0xf6c89c,0,0,0);
    }
    for (let i=0;i<3;i++) {
      add(stuffed(.026,.077-i*.009,.026,-.12,.91,20),
        i===1 ? cinnamon : brown,s*(.121+i*.019),.257-i*.014,-.045+i*.019,
        -.72,0,-s*(.60+i*.34));
      const x = s*(.15+i*.015), y = -.068+i*.006;
      oval(0xf19870,x,y,faceDepth(x,y)+.021,.0038,.011,.004,-s*.65,0,s*.5);
    }
    // 颊羽的长轴沿头部切线向后下方延伸，根部藏在头壳内。
    for (let i=0; i<6; i++) {
      const a = .52-i*.294;
      const feather = stuffed(.017,.083-i*.001,.042,.07,.91,24);
      feather.rotateX(.8-.033*i).rotateZ(s*.16).rotateY(-s*a);
      add(feather,i%2 ? 0xae6d49 : 0xb77550,
        s*.265*Math.cos(a),-.031-.01*Math.cos(a*2),.239*Math.sin(a));
    }
    const eye = joint(head,'eye'+s,s*eyeX,eyeY,0);
    const iris = plush(eye,glass);
    // 虹膜、瞳孔与上眼睑共用球面，侧看不会产生悬空的黑线。
    const lens = new T.SphereGeometry(1,56,40);
    const xyz = lens.attributes.position;
    const pigments = [];
    const amber = new T.Color(0xcd8b48), espresso = new T.Color(0x45291f);
    for (let i=0; i<xyz.count; i++) {
      const x = xyz.getX(i), y = xyz.getY(i);
      const u = x*eyeWidth, v = y*eyeHeight;
      xyz.setXYZ(i,u,v,cornea(s*eyeX+u,eyeY+v,xyz.getZ(i)));
      const r = Math.hypot(x+.07*s,y-.058);
      const c = espresso.clone().lerp(amber,T.MathUtils.smoothstep(r,.72,.89));
      // 朝上的角膜映出一层柔和窗光。
      const reflection = T.MathUtils.smoothstep(y,.06,.45) * Math.max(0,1-x*x);
      c.addScalar(.052*reflection);
      c.multiplyScalar(1-.81*T.MathUtils.smoothstep(y,-.25,.8));
      c.lerp(espresso,T.MathUtils.smoothstep(y,.3,.45)*T.MathUtils.smoothstep(Math.hypot(x,y+.1),.93,1.02));
      pigments.push(c.r,c.g,c.b);
    }
    lens.setAttribute('color',new T.Float32BufferAttribute(pigments,3));
    lens.computeVertexNormals();
    iris.add(lens,0xffffff,0,0,0);
    iris.finish().castShadow = false;
    // 上眼缘沿眼窝弧度收进两侧，闭眼时随虹膜隐藏。
    const rim = [];
    for (let j=0;j<=24;j++) {
      const a = .07+j/24*2.76;
      const x = s*eyeWidth*Math.cos(a), y = eyeHeight*Math.sin(a);
      const z = faceDepth(s*eyeX+x,eyeY+y)+.016-.006*(1-T.MathUtils.smoothstep(Math.min(j,24-j),0,3));
      rim.push([x,y,z]);
    }
    const edge = plush(eye,glass);
    edge.add(cord(rim,.0036,36),0x502f20,0,0,0);
    const lash = edge.finish();
    lash.name = "open-lash";
    lash.castShadow = false;
    const glints = plush(eye,shine);
    for (const [gx,gy,radius] of [[-s*.015,.023,.0095],[.018,-.012,.0018]]) {
      const spot = new T.CircleGeometry(radius,20);
      const pos = spot.attributes.position;
      for (let i=0;i<pos.count;i++) {
        const x = gx+pos.getX(i), y = gy+pos.getY(i);
        const z = Math.sqrt(1-(x/eyeWidth)**2-(y/eyeHeight)**2);
        pos.setXYZ(i,x,y,cornea(s*eyeX+x,eyeY+y,z)+.00035);
      }
      glints.add(spot,0xfff2df,0,0,0);
    }
    const reflection = glints.finish();
    reflection.castShadow = false;
    // 星芒与圆形高光共用角膜曲面，斜看时也贴在瞳孔上。
    const sparks = plush(eye,shine);
    for (const [cx,cy,r] of [[-.005*s,.005,.025],[.023*s,-.013,.009]]) {
      const star = new T.CircleGeometry(r,8);
      const pos = star.attributes.position;
      for (let i=0;i<pos.count;i++) {
        const k = i%2 ? 1 : .36;
        const x = cx+k*pos.getX(i), y = cy+k*pos.getY(i);
        const z = Math.sqrt(1-(x/eyeWidth)**2-(y/eyeHeight)**2);
        pos.setXYZ(i,x,y,cornea(s*eyeX+x,eyeY+y,z)+.001);
      }
      sparks.add(star,0xffdb8b,0,0,0);
    }
    const sparkle = sparks.finish();
    sparkle.name = 'eye-sparkle';
    sparkle.castShadow = false;
    const lid = joint(head,'lid'+s,s*eyeX,eyeY,0);
    const line = plush(lid,glass);
    const arc = [-1,-.5,0,.5,1].map(t=>{
      const x = .044*t, y = .018*(1-t*t);
      return [x,y,faceDepth(s*eyeX+x,eyeY+y)+.023];
    });
    line.add(cord(arc,.0048),0x45271e,0,0,0);
    for (const [x,y,z] of [arc[0],arc[4]]) {
      line.oval(0x45271e,x,y,z,.0048,.0048,.0048,0,0,0,8);
    }
    line.finish().castShadow = false;
    eyes.push({eye,lid,lash,reflection,sparkle,lower:makeUpperLid(eye,fabric,s)});
  }
  for (let i=-10;i<6;i++) {
    const y = i*.014;
    add(cord([[0,y,faceDepth(0,y,-1)],[0,y+.008,faceDepth(0,y+.008,-1)]],.0016,2),
      0xe7b080,0,0,0);
  }
  add(beak(),gold,0,-.029,.268);
  // 闭眼后让绒布舒展回平顺的脸盘，连同短绒一起抬起，避免留下两个凹坑。
  // 眼窝和角膜的间距小于绒长，眼缘向外渐变修短。
  const face = finish(30000,({x,y,z})=>{
    if (z < .15) return 1;
    if (z > .262 && Math.abs(x)<.038 && y<.01) return 0;
    const r = Math.hypot((Math.abs(x)-eyeX)/eyeWidth,(y-eyeY)/eyeHeight);
    return T.MathUtils.smoothstep(r,1.1,1.36);
  });
  const {position} = face.geometry.attributes;
  const delta = new T.BufferAttribute(new Float32Array(position.count*3),3);
  for (let i=0;i<position.count;i++) {
    const x = position.getX(i), y = position.getY(i);
    const r = Math.hypot((Math.abs(x)-eyeX)/eyeWidth,(y-eyeY)/eyeHeight);
    if (r>1.31 || position.getZ(i)<faceDepth(x,y)+.006) continue;
    delta.setZ(i,.01*(1-T.MathUtils.smoothstep(r,.65,1.31)));
  }
  face.geometry.morphAttributes.position = [delta];
  face.geometry.morphTargetsRelative = true;
  face.updateMorphTargets();
  const jaw = joint(head,'lower-beak',0,-.045,.279);
  const mouth = plush(jaw,fabric);
  mouth.oval(gold,0,-.015,-.008,.028,.033,.022);
  mouth.oval(0x713528,0,-.012,.009,.023,.026,.01);
  mouth.oval(0xff9572,0,-.027,.016,.015,.008,.004);
  mouth.finish();
  return {eyes,face,jaw};
}

function buildBody(body,fabric) {
  const {oval,add,finish} = plush(body,fabric);
  add(stuffed(.255,.18,.207,.1,.81),brown,0,.177,0);
  add(stuffed(.18,.161,.109,.11,.86),cream,0,.16,.111);
  // 腹部绗缝和脚趾
  for (let row=0;row<3;row++) {
    for (let i=-1;i<=1;i++) {
      const x = i*.062, y = .115+row*.044;
      const path = [-1,0,1].map(t=>{
        const a = x+t*.028, b = y+.014*t*t;
        const k = 1-.11*(b-.16)/.161;
        const z = .111+.109*k*(1-Math.abs(a/(.18*k))**2.326-Math.abs((b-.16)/.161)**2.326)**.43;
        return [a,b,z];
      });
      add(cord(path,.0025,8),0xedc89f,0,0,0);
    }
  }
  const feet = sides.map(s=>{
    const foot = joint(body,'foot'+s,s*.115,0,.177);
    const pad = plush(foot,fabric);
    pad.add(stuffed(.062,.047,.051,-.08,.68,24,true),gold,0,.046,0);
    for (let i=-1;i<=1;i++) {
      pad.add(stuffed(.026,.055-.005*Math.abs(i),.039,-.09,.75,24,true),gold,
        s*i*.035,.053,.02,-.23,0,-s*i*.25);
    }
    pad.finish();
    return foot;
  });
  // 尾根埋入后腰，下层贴近坐面，中层向后翘，外层在背面展开。
  for (const s of sides) {
    add(stuffed(.045,.095,.029,0,.9,24),0xb77550,
      s*.037,.048,-.221,-1.58,-s*.22);
    add(stuffed(.05,.102,.032,.08,.9,24),0xc58459,
      s*.03,.074,-.18,-1.1,-s*.19);
  }
  for (let i=-2;i<=2;i++) {
    add(stuffed(.034,.094,.031,.13,.9,24),i%2 ? 0xd28e60 : 0xdd9d6f,
      i*.036,.083+.006*i*i,-.274+.008*i*i,.63,-i*.16,i*.37);
  }
  // 肩胛羽贴着背部弧面铺开，前翼抬起时仍覆盖肩根。
  for (const side of sides) {
    for (const row of [0,1]) {
      for (let i=0;i<6-row;i++) {
        const a = (i+row*.5)*.227-.345;
        const quill = stuffed(.027,.081-.018*row+.008*Math.sin(i*1.4),.041,.22,.92,16);
        quill.rotateX(.58+a*.24).rotateZ(side*.025).rotateY(side*a);
        const x = (.24+.014*row)*Math.cos(a);
        const z = -(.21+.013*row)*Math.sin(a);
        add(quill,row ? 0xc98253 : 0xd9996b,side*x,.169+.059*row+.037*a,z);
      }
    }
  }
  // 内折的围巾衬里填满领口，俯视转头时遮住肩颈间隙。
  add(stuffed(.217,.044,.201,0,.64),0x85865a,0,.32,0);
  for (const row of [-1,1]) {
    add(knitRow(row,0),0x73744e,0,0,0);
    for (const strand of sides) {
      add(knitRow(row,strand),strand > 0 ? 0x949365 : 0xa09c70,0,0,0);
    }
  }
  // 后颈的三角巾沿背部下垂。
  for (let i=-7;i<=7;i++) {
    const h = .054-Math.abs(i)*.006;
    const z = -.194+i*i*.00094;
    oval(0x798355,i*.021,.298-h,z,.017,h+.015,.017);
    for (let j=0;j<Math.ceil(h*100);j++) {
      oval(0x919969,i*.021,.294-j*.019,z-.014,.008,.015,.007,i%2 ? .56 : -.56,0,0,8);
    }
  }
  for (const s of sides) {
    const end = stuffed(.034,.062,.013,.02,.55,20);
    add(end,0x8d9460,s*.023,s>0 ? .237 : .254,s>0 ? .231 : .214,0,0,s*.59);
  }
  oval(0xc37b38,0,.307,.248,.039,.039,.013);
  oval(0xefa952,0,.307,.255,.034,.034,.011);
  add(new T.TorusGeometry(.032,.004,8,32),0xffcb78,0,.307,.266);
  for (const s of sides) {
    for (const t of sides) oval(0x61391c,s*.011,.307+t*.011,.266,.005,.005,.002);
    oval(0x573319,0,.307,.269,.0035,.017,.003,s*.78);
  }
  finish(16000);
  return feet;
}

function buildWing(body,s,fabric) {
  const wing = joint(body,'wing'+s,s*.196,.267,.051);
  const {add,finish} = plush(wing,fabric);
  add(stuffed(.059,.115,.108,.08),brown,0,-.09,0);
  // 各排沿肩部扇形展开，后缘深色长羽、前缘浅色飞羽交错相叠。
  for (const row of [0,1,2]) {
    const count = 5-row;
    for (let i=0;i<count;i++) {
      const j = i-(count-1)/2;
      const t = j / ((count-1)/2);
      const feather = plume(s,.037+.005*row,.074-.011*row,.021,.004);
      const shade = row===0 ? [0xd38a5c,0xe49d69,0xedb17e,0xf7be8d,0xffce9d][i]
        : row===1 ? 0xd68b57 : 0xc47949;
      const x = .043+.016*row-.023*t*t;
      const y = -.176+.051*row+.006*t+.021*t*t;
      add(feather,shade,s*x,y,j*.05,-t*.17,-s*t*.48,s*(.08-.012*row));
    }
  }
  // 将掌面朝下，敲键时展示羽片背面；垂翼时通过腕部转回体侧。
  const surface = finish(5500);
  surface.name = "flight-feathers";
  return wing;
}

// 坐垫顶面在伙伴局部 y=.2；朝向 +z，所有转动绕对应关节。
const poses = {
  upright:    { lean:.03, pitch:.01, yaw:-.28, reach:1.26, rest:0, sip:0, away:0 },
  slouch:     { lean:-.17, pitch:-.18, yaw:-.34, reach:-.18, rest:1, sip:0, away:0 },
  desk_hunch: { lean:.255, pitch:.36, yaw:-.43, reach:1.607, rest:.45, sip:0, away:0 },
  away:       { lean:0, pitch:-.12, yaw:.4, reach:.08, rest:0, sip:0, away:1 },
  drinking:   { lean:0, pitch:.08, yaw:0, reach:1.96, rest:0, sip:1, away:0 },
  unknown:    { lean:0, pitch:.04, yaw:-.46, reach:-.14, rest:0, sip:0, away:0 },
};

export function createOwl({height=1.15, reducedMotion=false}={}) {
  const group = new T.Group();
  group.name = 'partner';
  group.scale.setScalar(height);
  const fabric = fleece();
  const body = joint(group,'owl-body',0,.2,0);
  const head = joint(body,'owl-head',0,.508,0);
  const attention = createAttention();
  const feet = buildBody(body,fabric);
  const {eyes,face,jaw} = buildHead(head,fabric);
  const wings = sides.map(s=>buildWing(body,s,fabric));
  const cup = joint(body,'owl-cup',0,.31,.355);
  const sipTilt = -.28;
  cup.add(heldGlass(sipTilt));
  let state = 'upright';
  const pose = {...poses.upright};
  const keys = Object.keys(pose);
  const patches = [];
  group.traverse(mesh => {
    if (mesh.userData.baseCount) patches.push(mesh);
  });
  function setDetail(distance) {
    // 短绒按随机顺序排在主体索引后方，渐进剔除不需要额外绘制调用。
    const fraction = 1-T.MathUtils.smoothstep(distance,1.85,3.25);
    for (const mesh of patches) {
      const base = mesh.userData.baseCount;
      const count = (mesh.geometry.index.count-base)/3;
      mesh.geometry.setDrawRange(0,base+3*Math.round(count*fraction));
    }
  }
  let travel = 0;
  let time = 0, stretch = 0, glance = 0;
  // 桌杯位于伙伴局部左前方。先转头，再伸翼，整个手势独立于协议姿态。
  const pointDuration = 2.45;
  let cueStart = -Infinity, stretchStart = -Infinity;
  let helloStart = -Infinity;
  function greet() {
    if (!reducedMotion) helloStart=time;
  }
  let joyStart = -Infinity;
  function celebrate() {
    if (!reducedMotion && state !== 'away' && state !== 'drinking') joyStart = time;
  }
  function remind(kind) {
    if (reducedMotion || state === 'away' || state === 'drinking') return;
    // 同时到达时先指杯再伸展，不让两个动作争用左翼。
    if (kind === 'water') {
      cueStart = time;
      if (time-stretchStart < 3) stretchStart = time+pointDuration;
    } else if (kind === 'standup') {
      stretchStart = Math.max(time,cueStart+pointDuration);
    }
  }
  function update(dt=1/60, interactive=false) {
    if (dt < 0) return; // 首帧时间戳可能早于场景组装完成时刻
    if (!reducedMotion) time += dt;
    const k = 1-Math.exp(-6*dt);
    for (const key of keys) pose[key] += (poses[state][key]-pose[key])*k;
    const elapsed = time-cueStart;
    const release = 1-T.MathUtils.smoothstep(elapsed,1.7,pointDuration);
    const look = T.MathUtils.smoothstep(elapsed,0,.42)*release;
    const point = T.MathUtils.smoothstep(elapsed,.18,.72)*release;
    const phase = (time+46)%53;
    const idle = state === 'upright';
    const age = time-stretchStart;
    const goal = age < 3
      ? T.MathUtils.smoothstep(age,0,1)*(1-T.MathUtils.smoothstep(age,1.8,3))
      : !look && idle && phase < 4 ? Math.sin(Math.PI*phase/4)**2 : 0;
    stretch += (goal-stretch)*k;
    glance += ((idle && time%17 < 3 ? Math.sin(Math.PI*(time%17)/3)**2 : 0) - glance)*k;
    const wave = Math.sin(time*2.3);
    // 前半程跳离座垫，后半程沿窗边交替迈步。反向沿原路返回，支持中途切换。
    travel = reducedMotion ? poses[state].away
      : T.MathUtils.clamp(travel+(state==='away' ? dt : -dt)/1.55,0,1);
    const hop = Math.min(1,travel*2);
    const walk = Math.max(0,travel*2-1);
    const stride = Math.sin(4*Math.PI*walk);
    const bob = .014*stride*stride;
    const distance = Math.hypot(.26,.27);
    const lift = .21*Math.sin(Math.PI*hop);
    const drop = T.MathUtils.smoothstep(hop,.5,1);
    const turn = T.MathUtils.smoothstep(hop,.3,1);
    body.position.set(.55*hop+.26*walk,.2-.344*drop+lift+bob,
      -.03-.13*T.MathUtils.smoothstep(hop,.45,1)-.27*walk);
    body.rotation.set((pose.lean-.11*stretch)*(1-turn),Math.atan2(.26,-.27)*turn,.045*stride);
    feet.forEach((foot,i)=>{
      // 四个支撑区间，每只脚只在自己的摆动期前移，首尾各收半步。
      const phase = T.MathUtils.clamp(walk*4-i,0,3);
      const swing = Math.sin(Math.PI*phase);
      const step = Math.max(0,swing);
      const first = i ? .625 : .375;
      const planted = first*T.MathUtils.smoothstep(phase,0,1)
        + (1-first)*T.MathUtils.smoothstep(phase,2,3);
      // 抵消身体摇摆，支撑脚在世界空间保持不动。
      const x = sides[i]*.115, y = -.047*drop+.026*step-bob;
      const roll = body.rotation.z;
      foot.position.x = x*Math.cos(roll)+y*Math.sin(roll);
      foot.position.y = y*Math.cos(roll)-x*Math.sin(roll);
      foot.position.z = .177-.100*turn+distance*(planted-walk);
      foot.rotation.set(.65*turn-.48*step,0,-roll,"ZXY");
    });
    head.position.y = .508+.003*wave+.009*stretch;
    head.rotation.set(pose.pitch-.18*stretch,pose.yaw-.57*glance,
      .055*Math.sin(time*1.1)+.15*glance+.095*pose.rest);
    head.rotation.y = T.MathUtils.lerp(head.rotation.y,-1.17,look);
    head.rotation.x = T.MathUtils.lerp(head.rotation.x,.39-pose.lean,look);
    const joyAge = time-joyStart;
    const joy = T.MathUtils.smoothstep(joyAge,0,.24)*(1-T.MathUtils.smoothstep(joyAge,1.35,1.8))*(1-look);
    head.rotation.x -= .12*joy;
    head.rotation.z += .09*joy;
    head.rotation.y -= 1.16*turn;
    // 初见时先转向书桌外的来客，再轻点一下头。叠加动作不切换姿态。
    const greeting = time-helloStart;
    if (greeting < 2.8 && !pose.sip && !pose.away) {
      const turnToGuest = T.MathUtils.smoothstep(greeting,0,.55) * (1-T.MathUtils.smoothstep(greeting,2,2.8));
      head.rotation.y = T.MathUtils.lerp(head.rotation.y,-.76,turnToGuest);
      head.rotation.z += .14*turnToGuest;
      head.rotation.x += .14*Math.sin(greeting*5)*turnToGuest;
    }
    // 只叠加到空闲头部，不改变姿态或抢占提醒、喝水和导览。
    const attentive = interactive && !reducedMotion && greeting >= 2.8 &&
      state !== 'away' && state !== 'drinking' && !look && !joy && stretch < .1;
    const gaze = attention.tick(dt, attentive);
    head.rotation.y += gaze.yaw * .6;
    head.rotation.x -= gaze.pitch * .55;
    head.rotation.z += gaze.roll * .65;
    const blink = 1-T.MathUtils.smoothstep(Math.abs(time%4.7-3.6),.03,.14);
    const closed = Math.max(blink,stretch,pose.sip);
    jaw.scale.y = Math.max(.05,joy);
    jaw.visible = joy > .05;
    face.morphTargetInfluences[0] = closed >= .65 ? 1 : 0;
    for (const {eye,lid,lash,reflection,sparkle,lower} of eyes) {
      eye.visible = closed < .65;
      sparkle.visible = joy>.3 && closed<.1 && pose.rest<.2;
      reflection.visible = !sparkle.visible;
      lower(pose.rest,closed);
      lash.position.z = -.014*T.MathUtils.smoothstep(Math.max(pose.rest*.51,closed),0,.12);
      lash.visible = lash.position.z > -.014;
      lid.visible = !eye.visible;
      lid.scale.y = pose.sip > .5 ? -1 : 1;
    }
    const typing = T.MathUtils.smoothstep(pose.reach,.2,1.3)*(1-pose.sip)*(1-stretch);
    // 收翼时肩部前移，羽尖顺着胸腹向内扣。敲键、捧杯和伸展保留各自动作。
    const fold = (1-T.MathUtils.smoothstep(pose.reach,0,1))*(1-stretch)*(1-pose.away);
    wings.forEach((wing,i)=>{
      const tapping = (idle || state==='desk_hunch') ? Math.sin(time*11+i*Math.PI)*.035 : 0;
      wing.rotation.order = 'ZYX';
      wing.scale.y = 1.04 + .13*stretch + .25*typing + .14*pose.sip - .19*fold;
      wing.position.x = sides[i]*(.196+.044*fold-.048*pose.sip);
      wing.position.y = .267-.115*fold;
      wing.scale.z = 1-.28*fold;
      wing.position.z = .051+.078*fold+.025*typing*(1-T.MathUtils.smoothstep(pose.lean,.04,.25));
      wing.getObjectByName("flight-feathers").rotation.y = -sides[i]*(1.52*typing + .14 + .45*fold + 1.3*stretch);
      wing.rotation.x = -T.MathUtils.lerp(pose.reach+tapping,1.79,fold)*(1-stretch);
      wing.rotation.z = sides[i]*(stretch*2.34-.29*fold);
      wing.rotation.y = -sides[i]*(.24+.32*pose.sip+1.03*fold);
    });
    if (point) {
      const wing = wings[0];
      wing.position.y = T.MathUtils.lerp(wing.position.y,.277,point);
      wing.rotation.x = T.MathUtils.lerp(wing.rotation.x,-1.56-pose.lean,point);
      wing.rotation.y = T.MathUtils.lerp(wing.rotation.y,-1.08,point);
      wing.rotation.z *= 1-point;
      const wrist = wing.getObjectByName('flight-feathers');
      wrist.rotation.y = T.MathUtils.lerp(wrist.rotation.y,1.45,point);
    }
    cup.rotation.x = sipTilt-body.rotation.x;
    cup.visible = pose.sip>.1;
    cup.scale.setScalar(pose.sip);
    cup.position.y = .24+.137*pose.sip+.003*wave;

  }
  update(0);
  return {group,update,setDetail,remind,celebrate,greet,attention,getState:()=>state,getPose:()=>({...pose}),setState(next) {
    if (!Object.hasOwn(poses,next)) return false;
    if (next === 'away' || next === 'drinking') cueStart = stretchStart = joyStart = -Infinity;
    state = next;
    return true;
  }};
}
