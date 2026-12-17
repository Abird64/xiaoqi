import * as T from 'three';

// 用经纬网生成对称的填充玩偶曲面。纵向比横向更扁，下半部更饱满。
export function stuffed(w,h,d, taper=0, power=.85, segments=48) {
  const geo = new T.SphereGeometry(1,segments,segments/2);
  const p = geo.attributes.position;
  const pow = v => Math.sign(v)*Math.abs(v)**power;
  for (let i=0; i<p.count; i++) {
    const y = pow(p.getY(i));
    const k = 1-taper*y;
    p.setXYZ(i,w*pow(p.getX(i))*k,h*y,d*pow(p.getZ(i))*k);
  }
  geo.computeVertexNormals();
  return geo;
}

export function cord(points,radius,segments=16) {
  const path = new T.CatmullRomCurve3(points.map(v=>new T.Vector3(...v)));
  return new T.TubeGeometry(path,segments,radius,6);
}

// 上半球按圆弧隆起，下颌保留扁圆轮廓。所有五官和拼缝从同一横截面取深度。
export const crownHeight = .25;
const chinDepth = .192;
function section(y) {
  const t = y / (y >= 0 ? crownHeight : chinDepth);
  const radius = Math.max(0, 1 - Math.abs(t) ** (y >= 0 ? 2 : 2.55)) ** .5;
  return {
    width: .274 * radius * (1 - .055*t),
    depth: .248 * radius * (1 - .06*t),
    center: -.031 * Math.max(0,t) ** 2,
  };
}

export function skull() {
  const geometry = new T.SphereGeometry(1, 96, 56);
  const p = geometry.attributes.position;
  for (let i=0; i<p.count; i++) {
    const y = p.getY(i) * (p.getY(i) >= 0 ? crownHeight : chinDepth);
    const {width, depth, center} = section(y);
    const a = Math.atan2(p.getZ(i), p.getX(i));
    p.setXYZ(i, width*Math.cos(a), y, center+depth*Math.sin(a));
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function faceDepth(x,y,side=1) {
  const {width, depth, center} = section(y);
  const u = width > 0 ? x / width : 0;
  return center + side * depth * Math.sqrt(Math.max(0,1-u*u));
}

const outline = new T.CatmullRomCurve3([
  [0,.073],[.047,.121],[.112,.135],[.169,.11],[.213,.054],
  [.234,-.022],[.218,-.092],[.17,-.13],[.092,-.155],[0,-.166],
].map(([x,y])=>new T.Vector3(x,y,0)));

export function maskPoint(t,r=1) {
  const v = outline.getPoint(Math.abs(t));
  const x = Math.sign(t)*v.x*r;
  const y = -.041+(v.y+.041)*r;
  const socket = ((Math.abs(x)-.111)/.063)**2+((y+.001)/.065)**2;
  const z = faceDepth(x,y)+.028*Math.sqrt(1-r*r)-.014*Math.exp(-socket);
  return new T.Vector3(x,y,z);
}

export function mask() {
  const vertices = [], indices = [], uv = [];
  const rows = 32, cols = 112;
  for (let i=0;i<=rows;i++) {
    const r = Math.sin(i/rows*Math.PI/2);
    for (let j=0;j<cols;j++) {
      const p = maskPoint(2*j/cols-1,r);
      vertices.push(...p.toArray());
      uv.push(p.x+.5,p.y+.5);
      if (i===0) continue;
      const a = i*cols+j, b = i*cols+(j+1)%cols;
      indices.push(a-cols,b,a,b-cols,b,a-cols);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function beak() {
  const geo = new T.SphereGeometry(1,32,24);
  const p = geo.attributes.position;
  for (let i=0;i<p.count;i++) {
    const t = (1-p.getY(i))/2;
    p.setXYZ(i,.035*p.getX(i)*(1-t*t),.027-.064*t,
      .024*p.getZ(i)*(1-t*t)+.032*Math.sin(t*2.3));
  }
  geo.computeVertexNormals();
  return geo;
}
