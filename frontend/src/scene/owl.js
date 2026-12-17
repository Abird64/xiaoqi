import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const brown = 0xad6543, cinnamon = 0xca8053, cream = 0xffdfb2, gold = 0xffb441;
const tau = Math.PI * 2;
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
    const color = new T.Color(hex);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i=0; i<colors.length; i+=3) color.toArray(colors,i);
    geo.setAttribute('color', new T.BufferAttribute(colors,3));
    parts.push(geo);
  }
  function oval(hex,x,y,z,w,h,d,rz=0,rx=0,ry=0,n=16) {
    add(new T.SphereGeometry(1,n,n/2).scale(w,h,d),hex,x,y,z,rx,ry,rz);
  }
  function finish() {
    const mesh = new T.Mesh(mergeGeometries(parts),material);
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
  for (let i=0; i<pixels.length; i+=4) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    pixels.fill(194+(seed>>>26)*.96,i,i+3);
    pixels[i+3] = 255;
  }
  const map = new T.DataTexture(pixels,256,256);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(3,2);
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return new T.MeshPhysicalMaterial({
    vertexColors:true, roughness:1, map, bumpMap:map, bumpScale:.0012,
    sheen:.48, sheenColor:0xffdcc0, sheenRoughness:.85,
  });
}

function buildHead(head, fabric) {
  const {oval,add,finish} = plush(head,fabric);
  oval(brown,0,0,0,.274,.21,.235,0,0,0,56);
  // 奶油脸盘两瓣在额头留出心形缺口，底部收成一个圆角。
  oval(cream,0,-.057,.164,.194,.121,.086,0,0,0,40);
  const eyes = [];
  const glass = new T.MeshStandardMaterial({vertexColors:true, roughness:.28});
  const shine = new T.MeshBasicMaterial({vertexColors:true});
  for (const s of sides) {
    oval(cream,s*.099,-.008,.175,.134,.142,.084,-s*.16,0,s*.32,48);
    for (let i=0;i<3;i++) {
      oval(i===1 ? cinnamon : brown,s*(.14+i*.023),.212-i*.012,-.012,
        .026,.064-i*.006,.032,-s*(.34+i*.36));
      oval(0xe9a074,s*(.15+i*.013),-.062+i*.004,.244-i*.006,.003,.009,.003,s*.56);
      oval(i===1 ? cinnamon : brown,s*(.244-i*.009),-.04-i*.027,.014+i*.039,
        .034,.065,.05,s*.32);
    }
    const eye = joint(head,'eye'+s,s*.104,.012,.253);
    eye.rotation.y = s*.3;
    const iris = plush(eye,glass);
    iris.oval(0x844425,0,0,0,.052,.056,.022,0,0,0,32);
    iris.oval(0x301e1b,0,.005,.007,.046,.048,.021,0,0,0,32);
    iris.finish().castShadow = false;
    const glints = plush(eye,shine);
    glints.oval(0xfff6df,-.015,.024,.027,.010,.010,.004);
    glints.oval(0xffe9bd,.017,-.014,.027,.004,.004,.002);
    glints.finish().castShadow = false;
    const lid = joint(head,'lid'+s,s*.104,.012,.258);
    lid.rotation.y = s*.3;
    const line = plush(lid,glass);
    const arc = new T.QuadraticBezierCurve3(new T.Vector3(-.044,0,0),
      new T.Vector3(0,.035,.008), new T.Vector3(.044,0,0));
    line.add(new T.TubeGeometry(arc,16,.005,6),0x422622,0,0,0);
    line.finish().castShadow = false;
    eyes.push({eye,lid});
  }
  oval(gold,0,-.015,.253,.026,.025,.034);
  add(new T.ConeGeometry(.022,.045,20),gold,0,-.041,.271,Math.PI-.19);
  finish();
  return eyes;
}

function buildBody(body,fabric) {
  const {oval,add,finish} = plush(body,fabric);
  oval(brown,0,.17,0,.223,.18,.191,0,0,0,40);
  oval(cream,0,.145,.091,.169,.144,.125,0,0,0,40);
  for (const s of sides) {
    for (let i=0;i<3;i++) {
      oval(gold,s*(.071+i*.027),.044,.17,.024,.047,.04,-s*.12,-.42);
      oval(cinnamon,s*(.022+i*.034),.084,-.186,.042,.036,.097,0,.3,-s*i*.29);
    }
  }
  for (let i=0;i<2;i++) {
    add(new T.TorusGeometry(.19,.029,12,64).scale(1,.93,1),
      i ? 0x869162 : 0x727e53,0,.316+i*.036,0,Math.PI/2);
    for (let j=0;j<60;j++) {
      const a = tau*j/60;
      oval(i ? 0x94a06e : 0x84915d,.213*Math.sin(a),.316+i*.036,.2*Math.cos(a),
        .009,.022,.008,(i ? 1 : -1)*.45,0,a,8);
    }
  }
  oval(0x82905a,.03,.272,.203,.033,.062,.018,.48);
  oval(0xdd9648,0,.33,.213,.035,.035,.012);
  add(new T.TorusGeometry(.03,.004,6,24),gold,0,.33,.223);
  for (const s of sides) oval(0x70402b,0,.33,.226,.003,.018,.003,s*.78);
  finish();
}

function buildWing(body,s,fabric) {
  const wing = joint(body,'wing'+s,s*.185,.27,.045);
  const {oval,finish} = plush(wing,fabric);
  oval(brown,0,-.094,0,.064,.128,.095);
  for (let row=0;row<2;row++) {
    for (let i=-1;i<=1;i++) {
      oval(row ? cinnamon : 0xe6a56d,s*(.037+row*.014),-.195+row*.078+.018*i*i,
        i*.053,.026,.069,.04,0,-i*.19);
    }
  }
  finish();
  return wing;
}

// 坐垫顶面在伙伴局部 y=.2；朝向 +z，所有转动绕对应关节。
const poses = {
  upright:    { lean:.03, pitch:.01, yaw:-.28, reach:1.19, rest:0, sip:0, away:0 },
  slouch:     { lean:-.14, pitch:.28, yaw:-.34, reach:.42, rest:1, sip:0, away:0 },
  desk_hunch: { lean:.255, pitch:.36, yaw:-.43, reach:1.35, rest:.45, sip:0, away:0 },
  away:       { lean:0, pitch:-.12, yaw:.4, reach:.08, rest:0, sip:0, away:1 },
  drinking:   { lean:0, pitch:.08, yaw:0, reach:1.96, rest:0, sip:1, away:0 },
  unknown:    { lean:0, pitch:.04, yaw:-.46, reach:.56, rest:0, sip:0, away:0 },
};

export function createOwl({height=1.15, reducedMotion=false}={}) {
  const group = new T.Group();
  group.name = 'partner';
  group.scale.setScalar(height);
  const fabric = fleece();
  const body = joint(group,'owl-body',0,.2,0);
  const head = joint(body,'owl-head',0,.529,0);
  buildBody(body,fabric);
  const eyes = buildHead(head,fabric);
  const wings = sides.map(s=>buildWing(body,s,fabric));
  const cup = joint(body,'owl-cup',0,.31,.284);
  const mug = plush(cup,fabric);
  mug.add(new T.CylinderGeometry(.064,.05,.126,24),0x96c3bf,0,0,0);
  mug.add(new T.TorusGeometry(.062,.005,8,24),cream,0,.063,0,Math.PI/2);
  mug.finish();
  let state = 'upright';
  const pose = {...poses.upright};
  const keys = Object.keys(pose);
  let time = 0, stretch = 0, glance = 0;
  function update(dt=1/60) {
    if (!reducedMotion) time += dt;
    const k = 1-Math.exp(-6*dt);
    for (const key of keys) pose[key] += (poses[state][key]-pose[key])*k;
    const phase = (time+46)%53;
    const idle = state === 'upright';
    const goal = idle && phase < 4 ? Math.sin(Math.PI*phase/4)**2 : 0;
    stretch += (goal-stretch)*k;
    glance += ((idle && time%17 < 3 ? Math.sin(Math.PI*(time%17)/3)**2 : 0) - glance)*k;
    const wave = Math.sin(time*2.3);
    body.position.set(.81*pose.away,.2-.41*pose.away+.21*Math.sin(Math.PI*pose.away),-.03-.40*pose.away);
    body.rotation.set(pose.lean-.11*stretch,1.08*pose.away,0);
    head.position.y = .529+.004*wave+.015*stretch;
    head.rotation.set(pose.pitch-.18*stretch,pose.yaw-.57*glance,
      .055*Math.sin(time*1.1)+.15*glance+.095*pose.rest);
    const blink = 1-T.MathUtils.smoothstep(Math.abs(time%4.7-3.6),.03,.14);
    const closed = Math.max(blink,stretch,pose.sip);
    for (const {eye,lid} of eyes) {
      eye.visible = closed < .65;
      eye.scale.y = (1-.48*pose.rest)*(1-closed);
      lid.visible = !eye.visible;
      lid.scale.y = pose.sip > .5 ? -1 : 1;
    }
    wings.forEach((wing,i)=>{
      const tapping = (idle || state==='desk_hunch') ? Math.sin(time*11+i*Math.PI)*.055 : 0;
      wing.rotation.order = 'ZYX';
      wing.scale.y = 1.24 - .24*pose.away - .06*pose.sip;
      wing.rotation.x = -(pose.reach+tapping)*(1-stretch);
      wing.rotation.z = sides[i]*stretch*2.34;
      wing.rotation.y = -sides[i]*(.24+.32*pose.sip);
    });
    cup.visible = pose.sip>.1;
    cup.scale.setScalar(pose.sip);
    cup.position.y = .24+.145*pose.sip+.005*wave;
    cup.rotation.x = -.28*pose.sip;
  }
  update(0);
  return {group,update,getState:()=>state,getPose:()=>({...pose}),setState(next) {
    if (!Object.hasOwn(poses,next)) return false;
    state = next;
    return true;
  }};
}
