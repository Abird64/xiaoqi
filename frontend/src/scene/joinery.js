import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clay, NAME, roundedBox } from './materials.js';

function place(parent,part,name,x,y,z) {
  part.position.set(x,y,z);
  part.name=name;
  part.receiveShadow=true;
  part.raycast=()=>{};
  parent.add(part);
  return part;
}

function rail(parent,name,color,size,...position) {
  return place(parent,roundedBox(...size,.006,clay(color)),name,...position);
}

// 墙饰作为墙的子节点，剖面视角隐藏墙体时同步隐藏。
export function panelWall(wall) {
  const boards=[];
  const panel=roundedBox(.194,.71,.019,.005).geometry;
  for (let i=0;i<30;i++) boards.push(panel.clone().translate((i-14.5)*.2,0,0));
  const slats=new T.Mesh(mergeGeometries(boards),clay(0xb5c2ac));
  place(wall,slats,'wall-panels',0,-1.07,.013);
  rail(wall,'panel-cap',0xefe3c9,[6,.044,.056],0,-.71,.027);
  rail(wall,'panel-shadow',0x809486,[6,.024,.032],0,-.742,.017);
  rail(wall,'cornice',0xf5e9d0,[6,.095,.082],0,1.45,.04);
  rail(wall,'cornice-edge',0xd7be99,[6,.02,.049],0,1.395,.024);
}

export function trimWindow(frame) {
  const paint=clay(0xe9dfcb);
  const lining=clay(0x86958b);
  for (const part of frame.children) {
    if (!part.name.startsWith(NAME.windowFrame)) continue;
    part.material=lining;
    const vertical=part.name.includes('post');
    const cap=part.clone();
    cap.material=paint;
    cap.name='trim-'+part.name;
    cap.scale.set(vertical ? .73 : 1,vertical ? 1 : .72,.43);
    cap.position.set(0,0,vertical ? .036 : .041);
    part.add(cap);
  }
  rail(frame,'window-sill',0xc59569,[6,.048,.177],0,.073,.064);
  rail(frame,'window-track',0xede1c7,[6,.016,.08],0,.103,.043);
  rail(frame,'curtain-rod',0x99734a,[5.96,.029,.03],0,2.938,.178);
  // 右侧窗帘与左侧呼应。横梁下留出采光带。
  for (const side of [-1,1]) {
    const panel = new T.PlaneGeometry(1,1,64,36);
    const p=panel.attributes.position;
    for (let i=0;i<p.count;i++) {
      const u=p.getX(i)+.5, v=p.getY(i)+.5;
      const pinch=Math.exp(-(((v-.39)/.24)**2));
      const width=.56-.32*pinch;
      const fold=Math.sin(12*Math.PI*u);
      p.setXYZ(i,side*(2.985-u*width),.047+2.87*v+.019*fold*(1-v),
        .192+(.061-.034*pinch)*fold);
    }
    panel.computeVertexNormals();
    const fabric=clay(0xffefd6,{side:T.DoubleSide,transparent:true,opacity:.8,depthWrite:false});
    place(frame,new T.Mesh(panel,fabric),'linen-'+side,0,0,0);
    const tie=rail(frame,'curtain-tie',0x91a486,[.257,.073,.028],side*2.864,1.17,.228);
    tie.rotation.z=side*.11;
    const pin=new T.Mesh(new T.SphereGeometry(.018,16,10),clay(0xd99d54));
    place(tie,pin,'tie-pin',-side*.072,0,.014);
    for(let i=0;i<6;i++) {
      const ring=new T.Mesh(new T.TorusGeometry(.029,.005,6,16),clay(0xd6a468));
      place(frame,ring,'linen-ring',side*(2.94-i*.093),2.927,.178).rotation.y=Math.PI/2;
    }
  }
}

export function detailDesk(get) {
  const desk=get(NAME.desk);
  const top=get('desk-top-long');
  // 桌垫顶面在桌面之上 1mm，保持键帽与羽尖接触的原始高度。
  const mat=rail(top,'felt-pad',0x859d8e,[.294,.002,.91],-.15,.025,.176);
  mat.receiveShadow=true;
  for(const side of [-1,1]) {
    rail(mat,'felt-piping',0xcad0ad,[.002,.0005,.89],side*.138,.001,0);
    rail(mat,'felt-piping',0xcad0ad,[.276,.0005,.002],0,.001,side*.445);
  }
  rail(top,'oak-lip',0xbc845b,[.654,.023,2.47],0,-.027,0);
  for(const z of [-2.45,-.45]) {
    rail(desk,'trestle',0xb47c54,[.592,.079,.072],-1.5,.68,z);
    for (const s of [-1,1]) {
      const x=-1.5+s*.24;
      rail(desk,'leg-boot',0x708879,[.079,.04,.083],x+s*.031,.186,z);
    }
    rail(desk,'foot-rail',0xb98056,[.5,.04,.048],-1.5,.34,z);
  }
  const back=get('chair-back');
  const cloth=clay(0x92a791);
  back.material=cloth;
  get('chair-lumbar').material=clay(0xd5a473);
  for (const s of [-1,1]) {
    const cushion=rail(back,'chair-bolster',0xa3b59a,[.078,.395,.078],s*.174,0,-.034);
    cushion.rotation.y=s*.22;
    rail(back,'back-post',0xb77d54,[.032,.416,.032],s*.164,-.092,.022);
  }
  const clock=get(NAME.clock);
  get('clock-face-ring').material=clay(0x567465);
  get('clock-hand-cap').material=clay(0xd08a4e);
  const ring=new T.Mesh(new T.TorusGeometry(.081,.0015,6,64),clay(0xe2b66f));
  place(clock,ring,'dial-rim',0,.1165,.028);
}
