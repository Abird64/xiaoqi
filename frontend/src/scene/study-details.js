import * as THREE from 'three';
import { clay, NAME, roundedBox } from './materials.js';

// 装饰随所属家具移动，不占用点选入口。
function place(parent, mesh, x, y, z) {
  mesh.position.set(x, y, z);
  mesh.raycast = () => {};
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(parent, size, color, ...position) {
  return place(parent, roundedBox(...size, 0.006, clay(color)), ...position);
}

function stationery(desk) {
  const cup = place(desk, new THREE.Mesh(new THREE.CylinderGeometry(.053,.045,.105,24),
    clay(0x7a998d)), .21, .078, .61);
  place(cup, new THREE.Mesh(new THREE.CircleGeometry(.047,24), clay(0x514337)),
    0,.053,0).rotation.x = -Math.PI / 2;
  [0xdca24e,0x446d72,0xc37558,0xf1d6ac].forEach((color,i) => {
    const pencil = place(cup, new THREE.Mesh(new THREE.CylinderGeometry(.007,.007,.14,6),
      clay(color)), (i-1.5)*.018,.085 + .013*Math.sin(i*4),0);
    pencil.rotation.z = (.5-i/3)*.43;
    place(pencil,new THREE.Mesh(new THREE.ConeGeometry(.007,.024,6),clay(0xeac495)),0,.082,0);
  });
  const pad = box(desk,[.116,.012,.11],0xffdf96,.18,.031,.8);
  pad.rotation.y = -.2;
  for (let i=0;i<3;i++) box(pad,[.065-i*.01,.001,.003],0xb58950,0,.006,.02-i*.016);
}

export function furnishShelf(wall) {
  // 实体墙局部 x 轴指向窗户，z 轴朝室内。
  const shelf = box(wall,[.69,.034,.19],0xb88961,2.32,.07,.096);
  const colors = [0x637f73,0xf5dcb3,0xbd7550,0x45616e,0xe7b354];
  colors.forEach((color,i) => {
    const height = [.23,.195,.24,.27,.215][i];
    const book = box(shelf,[.05,height,.135],color,-.31+i*.054,.017+height/2,0);
    box(book,[.034,.009,.002],0xffe9c5,0,height*.28,.068);
  });
  const plant = place(shelf,new THREE.Group(),.19,.017,0);
  plant.name = NAME.plant;
  const pot = place(plant,new THREE.Mesh(new THREE.CylinderGeometry(.088,.063,.14,24),
    clay(0xe3be96)),0,.07,0);
  pot.name = NAME.plantPot;
  place(plant,new THREE.Mesh(new THREE.CylinderGeometry(.078,.078,.004,24),
    clay(0x71513d)),0,.141,0).name = 'plant-soil';
  const shape = new THREE.SphereGeometry(1,16,12);
  const greens = [clay(0x5b8866),clay(0x93ae67)];
  for (let i=0;i<9;i++) {
    const pivot = place(plant,new THREE.Group(),0,.14,0);
    pivot.name = 'plant-leaf-'+i;
    const leaf = place(pivot,new THREE.Mesh(shape,greens[i%2]),0,0,0);
    leaf.rotation.order = 'YXZ';
    leaf.rotation.y = i*2.4;
    leaf.rotation.x = .15+i*.16;
    leaf.scale.set(.037,.105+.018*Math.cos(i),.022);
    leaf.translateY(leaf.scale.y*.86);
  }
}

function curtain(frame) {
  const geo = new THREE.PlaneGeometry(1,1,64,16);
  const p = geo.attributes.position;
  for (let i=0;i<p.count;i++) {
    const u=p.getX(i)+.5, v=p.getY(i)+.5;
    const fold = Math.sin(u*10*Math.PI);
    const width = .45-.2*Math.sin(v*Math.PI);
    p.setXYZ(i,u*width,2.9*v+.052+.012*fold*(1-v),.06*fold);
  }
  geo.computeVertexNormals();
  const fabric = clay(0xffefd6,{side:THREE.DoubleSide,transparent:true,opacity:.74,depthWrite:false});
  place(frame,new THREE.Mesh(geo,fabric),-2.99,0,.13);
}

export function furnishStudy(get) {
  stationery(get('desk-top-long'));
  curtain(get(NAME.window));
}

// 云层和灯光共用一张静态贴图，帧间只更新偏移量或透明度。
export function cityMotion(city) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  const {night, dusk} = city.userData.cityTextures;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.filter = 'blur(7px)';
  ctx.fillStyle = '#fff9ef';
  for (const [x,y,r] of [[114,125,55],[328,70,32],[590,147,68],[856,94,42]]) {
    for (const [dx,dy,w,h] of [[0,0,1.55,.26],[-.42,-.19,.58,.46],[.28,-.33,.56,.56]]) {
      ctx.beginPath();
      ctx.ellipse(x+r*dx,y+r*dy,w*r,h*r,0,0,Math.PI*2);
      ctx.fill();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  const clouds = place(city,new THREE.Mesh(new THREE.PlaneGeometry(6,1.15),
    new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false})),0,.925,.005);
  const lights = [];
  for (const group of night.userData.windows) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(group,3));
    const material = new THREE.PointsMaterial({color:0xffdc96,size:.025,transparent:true,depthWrite:false});
    lights.push(place(city,new THREE.Points(geometry,material),0,0,.006));
  }
  return seconds => {
    const dark = city.material.map === night;
    clouds.visible = !dark;
    clouds.material.opacity = city.material.map === dusk ? .15 : .34;
    map.offset.x = (seconds / 260) % 1;
    lights.forEach((group,i) => {
      group.visible = dark;
      group.material.opacity = Math.max(0,Math.sin(seconds*.19+i*2))*.65;
    });
  };
}
