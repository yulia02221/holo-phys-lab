// ============================================================================
// 通用器材部件：全息投影底座、螺旋弹簧、线缆等，供各实验复用
// ============================================================================
import * as THREE from 'three';

/** 全息沙盘投影底座：黑色阳极氧化圆盘 + 发光环 + 玻璃透镜 */
export function holoEmitter(mat, { radius = 0.32, height = 0.05 } = {}) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.08, height, 72), mat.blackAnodized);
  base.position.y = height / 2;
  base.castShadow = true;
  base.receiveShadow = true;
  g.add(base);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.84, 0.004, 12, 120).rotateX(Math.PI / 2), mat.glow(0x58dcff, 1.25));
  ring.position.y = height + 0.002;
  g.add(ring);
  const lensMat = mat.phys({ color: 0x06121c, metalness: 0.5, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.55 });
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.72, radius * 0.72, 0.004, 72), lensMat);
  lens.position.y = height + 0.003;
  lens.receiveShadow = true;
  g.add(lens);
  const glowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x0e3050).multiplyScalar(0.6),
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const inner = new THREE.Mesh(new THREE.RingGeometry(radius * 0.18, radius * 0.68, 72).rotateX(-Math.PI / 2), glowMat);
  inner.position.y = height + 0.006;
  g.add(inner);
  return g;
}

class HelixCurve extends THREE.Curve {
  constructor(radius, turns) {
    super();
    this.radius = radius;
    this.turns = turns;
  }
  getPoint(t, target = new THREE.Vector3()) {
    const a = t * this.turns * Math.PI * 2;
    return target.set(t, this.radius * Math.cos(a), this.radius * Math.sin(a));
  }
}

/**
 * 单位长度螺旋弹簧（沿 +X，从 x=0 到 x=1），使用时用 scale.x 拉伸到实际长度。
 * 两端带直线段，便于与挂钩衔接。
 */
export function helixSpring(material, { radius = 0.012, turns = 16, wire = 0.0016, segments = 360 } = {}) {
  const geo = new THREE.TubeGeometry(new HelixCurve(radius, turns), segments, wire, 8, false);
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  return m;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _x = new THREE.Vector3(1, 0, 0);

/** 把沿 +X 的单位长度物体摆到 a→b 之间（就地修改 position/quaternion/scale） */
export function placeAlongX(mesh, a, b) {
  _a.copy(a);
  _b.copy(b).sub(_a);
  const len = _b.length();
  if (len < 1e-9) return;
  mesh.position.copy(_a);
  mesh.quaternion.setFromUnitVectors(_x, _b.multiplyScalar(1 / len));
  mesh.scale.set(len, 1, 1);
}

/** 沿折线的线缆（样条管） */
export function tubeCable(points, radius, material, { segments = 64, radial = 10 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => (p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2]))));
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, radial, false), material);
  m.castShadow = true;
  return m;
}

/** 给一组网格统一开启投影/受影 */
export function setShadows(obj, cast = true, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
  return obj;
}
