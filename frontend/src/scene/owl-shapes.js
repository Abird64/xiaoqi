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

// 与头部超椭球同一曲面方程，奶油色面片沿边缘回卷，眼窝向内凹。
export function faceDepth(x,y) {
  const n = 2/.85;
  const k = 1-.14*y/.192;
  const r = 1-Math.abs(y/.192)**n-Math.abs(x/(.285*k))**n;
  return .246*k*Math.max(0,r)**(1/n);
}

const outline = new T.CatmullRomCurve3([
  [0,.051],[.047,.094],[.112,.107],[.169,.088],[.213,.04],
  [.237,-.03],[.227,-.092],[.18,-.133],[.092,-.157],[0,-.166],
].map(([x,y])=>new T.Vector3(x,y,0)));

export function maskPoint(t,r=1) {
  const v = outline.getPoint(Math.abs(t));
  const x = Math.sign(t)*v.x*r;
  const y = -.041+(v.y+.041)*r;
  const socket = ((Math.abs(x)-.111)/.063)**2+((y+.017)/.065)**2;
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
