import * as T from 'three';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';

// 把每个关节的自遮蔽烘入顶点色。网格边长约一厘米，只在创建时构造，
// 沿法线半球取样，尽量不让背面或关节动画影响绒毛颜色。
function shadeFolds(geometry) {
  const {position,normal,color} = geometry.attributes;
  const size = 64, cells = new Uint8Array(size**3);
  const cell = (x,y,z) => (x+32)*size*size+(y+32)*size+z+32;
  const p = new T.Vector3(), n = new T.Vector3();
  for (let i=0;i<position.count;i++) {
    p.fromBufferAttribute(position,i).multiplyScalar(85).round();
    cells[cell(p.x,p.y,p.z)] = 1;
  }
  const offsets = [];
  for (let x=-3;x<=3;x++) for (let y=-3;y<=3;y++) for (let z=-3;z<=3;z++) {
    const distance = Math.hypot(x,y,z);
    if (distance>=1.5 && distance<=3.2) offsets.push({x,y,z,distance});
  }
  for (let i=0;i<position.count;i++) {
    p.fromBufferAttribute(position,i).multiplyScalar(85);
    n.fromBufferAttribute(normal,i);
    const a = Math.round(p.x), b = Math.round(p.y), c = Math.round(p.z);
    let amount = 0;
    for (const {x,y,z,distance} of offsets) {
      if (!cells[cell(a+x,b+y,c+z)]) continue;
      const cos = ((a+x-p.x)*n.x+(b+y-p.y)*n.y+(c+z-p.z)*n.z)/distance;
      amount += Math.max(0,cos-.22);
    }
    const k = Math.max(.32,1-amount*.065);
    color.setXYZ(i,color.getX(i)*k,color.getY(i)*k,color.getZ(i)*k);
  }
}

// 独立短绒三角片：跟随曲面法线，尖端沿重力方向略微下垂。
// 合并到原网格，避免逐根绘制。固定随机序列以便多视图对比。
export function pile(base, count, trim) {
  shadeFolds(base);
  let seed = 812;
  const random = () => {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    return seed/4294967296;
  };
  const sampler = new MeshSurfaceSampler(new T.Mesh(base,null)).setRandomGenerator(random).build();
  const p = new T.Vector3(), n = new T.Vector3(), tangent = new T.Vector3();
  const tint = new T.Color(), v = new T.Vector3(), uv = new T.Vector2();
  const positions = new Float32Array(count*9), normals = new Float32Array(count*9);
  const colors = new Float32Array(count*9), uvs = new Float32Array(count*6);
  const indices = [];
  for (let i=0;i<count;i++) {
    sampler.sample(p,n,tint,uv);
    tangent.set(random()-.5,random()-.5,random()-.5).cross(n).normalize();
    const length = (.0025+random()*.0055)*(trim ? trim(p) : 1);
    tint.multiplyScalar(.73+.54*random());
    for (let j=0;j<3;j++) {
      const k = i*3+j;
      v.copy(p).addScaledVector(tangent,(j-1)*.00125);
      if (j===1) {
        v.addScaledVector(n,length);
        v.y -= length*.38;
        v.addScaledVector(tangent,length*.38);
      } else v.addScaledVector(n,-.0006);
      v.toArray(positions,k*3);
      n.toArray(normals,k*3);
      // 根部藏在绒层暗部，末梢接收更多漫射光。
      const light = j===1 ? 1.32 : .85;
      colors[k*3] = tint.r*light;
      colors[k*3+1] = tint.g*light;
      colors[k*3+2] = tint.b*light;
      uv.toArray(uvs,k*2);
      indices.push(k);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position',new T.BufferAttribute(positions,3));
  geo.setAttribute('normal',new T.BufferAttribute(normals,3));
  geo.setAttribute('color',new T.BufferAttribute(colors,3));
  geo.setAttribute('uv',new T.BufferAttribute(uvs,2));
  return geo;
}
