import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NAME, clay, roundedBox } from './materials.js';

const ivory = 0xffefcf, sage = 0x92ad92, pine = 0x425e55, amber = 0xe8a459;

function at(parent,object,name,x,y,z) {
  object.name = name;
  object.position.set(x,y,z);
  parent.add(object);
  return object;
}

function block(parent,name,size,color,...pos) {
  const mesh = roundedBox(...size,clay(color));
  mesh.castShadow = mesh.receiveShadow = true;
  return at(parent,mesh,name,...pos);
}

function texture(w,h) {
  const canvas = document.createElement('canvas');
  canvas.width=w;
  canvas.height=h;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=4;
  return map;
}

// 字符和键帽共用排版数据。所有文字画进同一张透明贴图，键帽按颜色合批。
export function buildKeyboard() {
  const board = new T.Group();
  board.name = NAME.keyboard;
  board.position.set(-1.65,.619,-1.45);
  board.rotation.y = -Math.PI/2;
  block(board,'keyboard-base',[.42,.015,.14,.007],sage,0,-.0025,0);
  block(board,'key-well',[.407,.004,.128,.002],pine,0,.0055,0);
  const rows = [
    'Esc 1 2 3 4 5 6 7 8 9 0 - + ⌫:2',
    'Tab:1.5 Q W E R T Y U I O P [ ] |:1.5',
    "Caps:1.8 A S D F G H J K L ; ' Enter:2.2",
    'Shift:2 Z X C V B N M , . / ↑ Del:2',
    'Ctrl:1.5 Fn Alt:1.5 Space:6 Alt Fn ← ↓ →',
  ];
  const labels=texture(1600,500);
  const ctx=labels.image.getContext('2d');
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  const batches = new Map();
  rows.forEach((row,r)=>{
    let cursor=0;
    for (const token of row.split(' ')) {
      const [key,units] = token.split(':');
      const u = Number(units || 1);
      const x=(cursor+u/2)/15;
      cursor+=u;
      const accent = (u>1 && key!=='Space') || '↑←↓→'.includes(key);
      const color = ['Esc','Enter'].includes(key) ? amber : accent ? sage : ivory;
      const geo = roundedBox(u*.0264-.0024,.011,.0218,.003).geometry;
      geo.translate((x-.5)*.396,.0125,(r-2)*.0244);
      if (!batches.has(color)) batches.set(color,[]);
      batches.get(color).push(geo);
      if (key==='Space') continue;
      ctx.fillStyle='#354b42';
      ctx.font=key.length>1 ? '600 28px sans-serif' : '600 39px sans-serif';
      ctx.fillText(key,1600*x,100*r+50);
    }
  });
  for (const [color,keys] of batches) {
    const caps = new T.Mesh(mergeGeometries(keys),clay(color));
    caps.castShadow=caps.receiveShadow=true;
    at(board,caps,'keycaps-'+color,0,0,0);
  }
  const print = new T.Mesh(new T.PlaneGeometry(.396,.122),
    new T.MeshStandardMaterial({map:labels,transparent:true,depthWrite:false}));
  at(board,print,'key-legends',0,.0181,0).rotation.x=-Math.PI/2;
  return board;
}

export function buildMouse() {
  const mouse = new T.Group();
  mouse.name=NAME.mouse;
  mouse.position.set(-1.65,.627,-.999);
  mouse.rotation.y=-1.771;
  // 沿纵轴让掌托向后隆起，指尖一端收窄。
  function shell(name,color,w,h,d,y) {
    const geo=new T.SphereGeometry(1,40,28);
    const p=geo.attributes.position;
    for (let i=0;i<p.count;i++) {
      const z=p.getZ(i);
      p.setXYZ(i,w*p.getX(i)*(1+.09*z),h*Math.max(-.18,p.getY(i))*(1+.28*z),z*d);
    }
    geo.computeVertexNormals();
    const part=at(mouse,new T.Mesh(geo,clay(color)),name,0,y,0);
    part.castShadow=true;
  }
  shell('mouse-bottom',pine,.036,.012,.059,-.0155);
  shell('mouse-shell',ivory,.036,.033,.059,-.011);
  // 分缝依照鼠标上壳的椭球参数铺设，避开滚轮凹槽。
  function seam(name,points) {
    const curve = new T.CatmullRomCurve3(points);
    at(mouse,new T.Mesh(new T.TubeGeometry(curve,32,.00065,6),clay(0x667567)),name,0,0,0);
  }
  const line=[], arc=[];
  for (let i=0;i<=24;i++) {
    const a=Math.PI*i/24;
    const z=-Math.cos(a/2);
    line.push(new T.Vector3(0,.033*Math.sin(a/2)*(1+.28*z)-.011,.059*z));
    arc.push(new T.Vector3(.036*Math.cos(a),.033*Math.sin(a)-.011,0));
  }
  seam('mouse-split',line);
  seam('button-edge',arc);
  block(mouse,'wheel-well',[.013,.007,.026,.003],pine,0,.016,-.021).rotation.x=-.4;
  const wheel=new T.Mesh(new T.CylinderGeometry(.011,.011,.008,24),clay(sage));
  at(mouse,wheel,'scroll-wheel',0,.013,-.022).rotation.z=Math.PI/2;
  return mouse;
}

function desktop() {
  const map=texture(1024,576);
  const ctx=map.image.getContext('2d');
  let last=-1;
  function update(minutes) {
    const m=Math.floor(minutes);
    if (m===last) return;
    last=m;
    const night=m<360 || m>=1140;
    const sky=ctx.createLinearGradient(0,0,0,576);
    sky.addColorStop(0,night?'#203451':'#83b7b3');
    sky.addColorStop(1,night?'#a17d97':'#ffe5b3');
    ctx.fillStyle=sky;
    ctx.fillRect(0,0,1024,576);
    ctx.fillStyle=night?'#fff6d6':'#ffdc92';
    ctx.beginPath();
    ctx.arc(764,171,65,0,2*Math.PI);
    ctx.fill();
    ['#729a8e','#426f68','#244b46'].forEach((color,i)=>{
      ctx.fillStyle=night?['#485779','#303d60','#182943'][i]:color;
      ctx.beginPath();
      ctx.moveTo(0,576);
      for(let x=0;x<=1024;x+=4) {
        ctx.lineTo(x,315+i*79+59*Math.cos(x/125+i*2)+22*Math.sin(x/67));
      }
      ctx.lineTo(1024,576);
      ctx.fill();
    });
    ctx.fillStyle='#fffbea';
    ctx.font='500 96px sans-serif';
    ctx.fillText([Math.floor(m/60),m%60].map(n=>String(n).padStart(2,'0')).join(':'),74,154);
    ctx.font='26px sans-serif';
    ctx.fillText('小 栖   ·   林 间 工 作 室',80,207);
    map.needsUpdate=true;
  }
  update(720);
  const mesh=new T.Mesh(new T.PlaneGeometry(.566,.318),
    new T.MeshBasicMaterial({map,toneMapped:false}));
  mesh.userData.updateTime=update;
  return mesh;
}

export function buildMonitor() {
  const monitor=new T.Group();
  monitor.name=NAME.monitor;
  monitor.position.set(-1.3,.609,-1.45);
  monitor.rotation.y=-Math.PI/2;
  monitor.scale.setScalar(1.2);
  block(monitor,'monitor-base',[.245,.016,.181,.008],sage,0,.008,0);
  block(monitor,'monitor-foot',[.232,.009,.166,.004],ivory,0,.019,0);
  block(monitor,'monitor-stem',[.067,.247,.035,.014],sage,0,.142,-.043);
  block(monitor,'monitor-hinge',[.119,.073,.057,.016],pine,0,.242,-.039);
  block(monitor,'monitor-body',[.6,.36,.03,.013],ivory,0,.37,0);
  block(monitor,'monitor-back',[.545,.302,.016,.008],0xebdfc8,0,.371,-.017);
  block(monitor,'monitor-trim',[.578,.33,.004,.002],pine,0,.375,.016);
  at(monitor,desktop(),NAME.screen,0,.375,.0185);
  at(monitor,new T.Object3D(),NAME.screenAnchor,0,.375,.02);
  block(monitor,'power-light',[.012,.003,.002,.001],sage,.26,.201,.015);
  const vents=[];
  for (const s of [-1,1]) {
    const leaf=new T.Mesh(new T.SphereGeometry(1,20,14),clay(s<0?pine:sage));
    leaf.scale.set(.014,.031,.004);
    at(monitor,leaf,'monitor-leaf'+s,s*.021,.38+s*.005,-.025).rotation.z=-s*.72;
    for(let i=0;i<9;i++) {
      vents.push(new T.BoxGeometry(.005,.019,.002).translate(s*(.15+i*.01),.249,-.025));
    }
  }
  at(monitor,new T.Mesh(mergeGeometries(vents),clay(0x958d78)),'monitor-vents',0,0,0);
  return monitor;
}
