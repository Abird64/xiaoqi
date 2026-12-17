import * as THREE from 'three';

// 保留 GLB 身体、骨骼和蒙皮。头由独立的圆润曲面组成，统一跟随 Head。
export function fitFace(model, head) {
  const meshes = [];
  model.traverse(obj => { if (obj.isSkinnedMesh) meshes.push(obj); });
  const body = meshes.find(mesh => mesh.material.name === 'MAT_Body');
  const geometry = body?.geometry;
  if (!head || !geometry?.index || !geometry.attributes.skinIndex) return;
  const joints = body.skeleton.bones;
  const isHead = joints.map(bone => bone === head || head.getObjectById(bone.id) !== undefined);
  const skin = geometry.attributes.skinIndex;
  const index = geometry.index.array;
  let count = 0;
  // 原模型的头部、角与躯干是独立壳体，按主骨骼剔除头部三角形。
  for (let i = 0; i < index.length; i += 3) {
    if (isHead[skin.getX(index[i])]) continue;
    index[count++] = index[i];
    index[count++] = index[i+1];
    index[count++] = index[i+2];
  }
  geometry.setDrawRange(0, count);
  for (const mesh of meshes) if (mesh !== body) mesh.visible = false;

  const face = new THREE.Group();
  face.position.y = .724;
  model.add(face);
  head.attach(face);

  const sphere = new THREE.SphereGeometry(1, 40, 28);
  const clay = (color, roughness = .86) => new THREE.MeshStandardMaterial({color, roughness});
  const ink = clay(0x19243a, .46);
  const cream = clay(0xfff4da);
  const blush = clay(0xf49c87);
  const light = new THREE.MeshBasicMaterial({color:0xfffcf4});
  function oval(parent, material, position, scale, shape = sphere) {
    const mesh = new THREE.Mesh(shape, material);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    mesh.castShadow = parent === face && shape !== sphere;
    parent.add(mesh);
    return mesh;
  }

  const chest = model.getObjectByName('Chest');
  if (chest) {
    const knit = clay(0xd88746);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(.126,.033,14,48),knit);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = .064;
    chest.add(collar);
    const end = oval(chest,knit,[.072,.012,.126],[.036,.075,.016]);
    end.rotation.z = .38;
    oval(chest,cream,[.051,.066,.151],[.022,.022,.012]);
  }

  const round = sphere.clone();
  const p = round.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const width = 1 - .085*y + .13*y*y;
    p.setXYZ(i, p.getX(i)*width, y, p.getZ(i)*width);
  }
  round.computeVertexNormals();
  oval(face, body.material, [0,0,0], [.287,.249,.25], round);
  const horn = clay(0xffd197);
  for (const side of [-1,1]) {
    const tip = oval(face,horn,[side*.192,.18,.004],[.061,.111,.059]);
    tip.rotation.z = -side*.36;
    const cheek = oval(face,blush,[side*.145,-.055,.215],[.043,.021,.011]);
    cheek.rotation.y = side*.51;
    cheek.rotation.x = .17;
  }

  const eye = new THREE.Group();
  eye.position.set(0,.042,.216);
  face.add(eye);
  oval(eye,cream,[0,0,0],[.124,.124,.067]);
  oval(eye,clay(0x29556a),[0,0,.046],[.085,.087,.034]);
  oval(eye,ink,[0,.005,.056],[.073,.075,.034]);
  oval(eye,light,[-.027,.038,.083],[.021,.021,.009]);
  oval(eye,light,[.031,-.019,.084],[.009,.009,.006]);

  function arc(points, radius) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
    const line = new THREE.Mesh(new THREE.TubeGeometry(curve,24,radius,8,false),ink);
    face.add(line);
    return line;
  }
  const lid = arc([[-.085,.031,.241],[0,.06,.249],[.085,.031,.241]],.008);
  const smile = arc([[-.062,-.092,.237],[0,-.112,.235],[.062,-.092,.237]],.007);
  const yawn = oval(face,ink,[0,-.109,.232],[.034,.04,.014]);
  return (blink, stretch, tired) => {
    eye.scale.set(1, Math.max(.02,1-blink-.18*tired), 1 - .65*blink);
    eye.visible = blink < .64;
    lid.visible = !eye.visible;
    smile.scale.y = 1 - 1.25*tired;
    smile.position.y = -.102*(1 - smile.scale.y);
    smile.visible = stretch < .48;
    yawn.visible = !smile.visible;
    yawn.scale.y = .04*stretch;
  };
}
