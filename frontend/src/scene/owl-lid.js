import * as T from 'three';
import { faceDepth, cornea, eyeX, eyeY, eyeWidth, eyeHeight } from './owl-shapes.js';

// 眼皮覆盖眼球上方的球冠。睑缘比角膜略高，闭合时保留原有虹膜比例。
export function makeUpperLid(eye, fabric, side) {
  const cols = 48, rows = 24;
  const geo = new T.PlaneGeometry(1,1,cols,rows);
  const {position,uv} = geo.attributes;
  const pigment = new T.BufferAttribute(new Float32Array(position.count*3),3);
  geo.setAttribute('color',pigment);
  const lash = new T.Color(0x49291f);
  const wool = new T.Color(0xffdebb);

  for (let i=0; i<position.count; i++) {
    const row = Math.floor(i/(cols+1));
    (row >= rows-2 ? lash : wool).toArray(pigment.array,i*3);
  }
  const lid = new T.Mesh(geo,fabric);
  lid.name = 'upper-lid';
  lid.frustumCulled = false;
  lid.visible = false;
  eye.add(lid);
  let previous = -1, previousRest = -1;
  return (rest, blink) => {
    const cover = Math.max(rest*.51,blink);
    lid.visible = cover > .002;
    if (!lid.visible || (Math.abs(previous-cover)<.001 && Math.abs(previousRest-rest)<.001)) return;
    previous = cover;
    previousRest = rest;
    const tilt = -side*.28*rest;
    const cos = Math.cos(tilt), sin = Math.sin(tilt);
    for (let row=0;row<=rows;row++) {
      // 等角采样，在上极点附近也保留足够的缝合环。
      const latitude = Math.acos(1-2*cover)*row/rows;
      const y = Math.cos(latitude), radius = Math.sin(latitude);
      for (let col=0;col<=cols;col++) {
        const i = row*(cols+1)+col;
        const a = Math.PI*(col/cols-.5);
        const x = radius*Math.sin(a), z = radius*Math.cos(a);
        // 先沿脸盘向外延展，再把整圈自由边折回头壳内部。
        // 折返点在虹膜之外，避免斜视时从上缘或眼角看到眼球。
        const reach = 1+.17*(1-T.MathUtils.smoothstep(z,0,.55));
        const u = (x*cos-y*sin)*eyeWidth*reach;
        const v = (y*cos+x*sin)*eyeHeight*reach;
        const px = side*eyeX+u, py = eyeY+v;
        const fold = T.MathUtils.smoothstep(z,0,.24);
        const surface = cornea(px,py,z)+.003+.001*z;
        const depth = T.MathUtils.lerp(faceDepth(px,py)-.003,surface,fold);
        position.setXYZ(i,u,v,depth);
        uv.setXY(i,(px+.5)*.56,py+.5);
      }
    }
    position.needsUpdate = true;
    uv.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  };
}
