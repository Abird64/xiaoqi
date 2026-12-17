import * as T from 'three';

// 统一经纬网的绒布密度，让小羽片也能保留可见的绒簇。
function fleeceUV(geometry,w,h,d) {
  const uv = geometry.attributes.uv;
  const u = Math.hypot(w,d)/.37, v = h/.22;
  for (let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)*u,uv.getY(i)*v);
}

// 用经纬网生成对称的填充玩偶曲面。纵向比横向更扁，下半部更饱满。
export function stuffed(w,h,d, taper=0, power=.85, segments=48, fineWeave=false) {
  const geo = new T.SphereGeometry(1,segments,segments/2);
  const p = geo.attributes.position;
  if (!fineWeave) fleeceUV(geo,w,h,d);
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
  [0,.076],[.047,.129],[.112,.153],[.169,.129],[.213,.067],
  [.234,-.022],[.218,-.092],[.17,-.13],[.092,-.155],[0,-.166],
].map(([x,y])=>new T.Vector3(x,y,0)));

// 眼球、眼睑与高光全部以脸盘为基准。眼白外沿埋入眼窝，角膜仅微微隆起。
export const eyeX = .111;
export const eyeY = .006;
export const eyeWidth = .053;
export const eyeHeight = .054;
export function cornea(x,y,z) {
  return faceDepth(x,y) + .012 + .009*z;
}

export function maskPoint(t,r=1) {
  const v = outline.getPoint(Math.abs(t));
  const x = Math.sign(t)*v.x*r;
  const y = -.041+(v.y+.041)*r;
  const distance = Math.hypot((Math.abs(x)-eyeX)/eyeWidth,(y-eyeY)/eyeHeight);
  const cushion = .028*Math.sqrt(1-r*r);
  const rim = T.MathUtils.smoothstep(distance,.83,1.31);
  const z = faceDepth(x,y)+T.MathUtils.lerp(.013,cushion,rim);
  return new T.Vector3(x,y,z);
}

export function mask() {
  const vertices = [], indices = [], uv = [];
  const rows = 56, cols = 160;
  for (let i=0;i<=rows;i++) {
    const r = Math.sin(i/rows*Math.PI/2);
    for (let j=0;j<cols;j++) {
      const p = maskPoint(2*j/cols-1,r);
      vertices.push(...p.toArray());
      uv.push((p.x+.5)*.56,p.y+.5);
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

// 羽片根部窄而薄，末端外翻。沿中轴压一道槽，两边呈弧形包住下层。
export function plume(side, width, length, thickness, curl) {
  const geometry = new T.SphereGeometry(1, 20, 14);
  fleeceUV(geometry,thickness,length,width);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const root = p.getY(i);
    const t = (1-root)*.5;
    const z = p.getZ(i);
    const groove = .003 * t * Math.exp(-z*z*75);
    const loft = .009*(1-z*z) + curl*t*t - groove;
    p.setXYZ(i, side*loft + p.getX(i)*thickness*(.48+t),
      root*length, z*width*(1-.4*root));
  }
  geometry.computeVertexNormals();
  return geometry;
}

// 领巾沿椭圆环绕颈部，正面在纽扣处收拢，后部向下自然垂落。
// 每行两股纱交替绕行，使外沿和针脚在侧光下能投出实际的阴影。
export function knitRow(row, strand) {
  const yarn = strand !== 0;
  const loops = yarn ? 360 : 96;
  const points = [];
  for (let j=0; j<loops; j++) {
    const a = Math.PI*2*j/loops;
    const x = Math.sin(a), z = Math.cos(a);
    const pinch = Math.max(0,z)**16;
    const fall = .015*pinch + .011*Math.max(0,-z)**6;
    const turn = 60*a + row*.9;
    const offset = yarn ? .014+.005*strand*Math.sin(turn) : 0;
    const r = .224+offset+.004*Math.cos(3*a+row);
    const y = .315+row*(.017-.007*pinch)-fall+.004*Math.sin(2*a+row)
      + .009*strand*Math.cos(turn);
    points.push(new T.Vector3(r*x, y, (.927*r+.012*pinch)*z));
  }
  return new T.TubeGeometry(new T.CatmullRomCurve3(points,true),loops,yarn ? .009 : .023,yarn ? 6 : 10,true);
}
