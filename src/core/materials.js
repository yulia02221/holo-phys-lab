// ============================================================================
// PBR 材质库：接近真实实验器材的金属/非金属材质（全部程序化，无外部贴图）
// ============================================================================
import * as THREE from 'three';
import * as T from './textures.js';

export function createMaterials() {
  const brushed = T.brushedMetalCanvas({ size: 512, seed: 7 });
  const brushedN = T.canvasTexture(T.heightToNormalCanvas(brushed, 1.5), { repeat: [2, 2] });
  const brushedR = T.canvasTexture(brushed, { repeat: [2, 2] });
  const micro = T.canvasTexture(T.noiseCanvas({ size: 256, cells: 24, seed: 9, octaves: 3 }), { repeat: [3, 3] });
  const carbon = T.carbonCanvases({ size: 128, cells: 4 });
  const carbonN = T.canvasTexture(T.heightToNormalCanvas(carbon.height, 1.4), { repeat: [10, 10] });
  const carbonC = T.canvasTexture(carbon.color, { repeat: [10, 10], srgb: true });
  // 材质库贴图为全局共享，实验销毁时不得释放
  for (const t of [brushedN, brushedR, micro, carbonN, carbonC]) t.userData.shared = true;

  const shared = (m) => {
    m.userData.shared = true;
    return m;
  };
  const std = (o) => shared(new THREE.MeshStandardMaterial(o));
  const phys = (o) => shared(new THREE.MeshPhysicalMaterial(o));
  const glow = (color, intensity = 2) =>
    shared(new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) }));

  return {
    tex: { brushedN, brushedR, micro, carbonN, carbonC },

    // —— 金属 ——
    steel: std({ color: 0xc6cbd1, metalness: 1, roughness: 0.34, roughnessMap: brushedR, normalMap: brushedN, normalScale: new THREE.Vector2(0.22, 0.22) }),
    aluminum: std({ color: 0xd8dce0, metalness: 1, roughness: 0.46, roughnessMap: micro, normalMap: brushedN, normalScale: new THREE.Vector2(0.12, 0.12) }),
    blackAnodized: std({ color: 0x1c1f24, metalness: 0.9, roughness: 0.4, roughnessMap: micro }),
    darkMetal: std({ color: 0x2c3138, metalness: 0.95, roughness: 0.5, roughnessMap: micro }),
    brass: std({ color: 0xe4b45c, metalness: 1, roughness: 0.2, roughnessMap: brushedR, normalMap: brushedN, normalScale: new THREE.Vector2(0.1, 0.1) }),
    copper: std({ color: 0xea956c, metalness: 1, roughness: 0.26, roughnessMap: brushedR }),
    chrome: std({ color: 0xf4f6f8, metalness: 1, roughness: 0.05 }),
    gold: std({ color: 0xffd47c, metalness: 1, roughness: 0.16 }),

    // —— 非金属 ——
    rubber: std({ color: 0x0d0e10, metalness: 0, roughness: 0.92 }),
    plasticBlack: std({ color: 0x14161a, metalness: 0, roughness: 0.5, roughnessMap: micro }),
    plasticWhite: std({ color: 0xe8ebee, metalness: 0, roughness: 0.48 }),
    plasticRed: std({ color: 0xd8392f, metalness: 0, roughness: 0.42 }),
    plasticBlue: std({ color: 0x2b6fe0, metalness: 0, roughness: 0.42 }),
    plasticAmber: std({ color: 0xf0a030, metalness: 0, roughness: 0.42 }),
    ceramic: std({ color: 0xf3f1ea, metalness: 0, roughness: 0.3 }),
    carbon: phys({ color: 0xffffff, map: carbonC, metalness: 0.15, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.1, normalMap: carbonN, normalScale: new THREE.Vector2(0.5, 0.5) }),
    glass: phys({ color: 0xc4ebff, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.07, envMapIntensity: 0.6, depthWrite: false, side: THREE.DoubleSide }),

    // —— 自发光（HDR，触发泛光）——
    glowCyan: glow(0x58dcff, 2.4),
    glowTeal: glow(0x3ff0d0, 2.2),
    glowWhite: glow(0xffffff, 3.2),
    glowWarm: glow(0xfff0d8, 3.0),
    glowAmber: glow(0xffb454, 2.4),
    glowMagenta: glow(0xff6fb5, 2.4),
    glowGreen: glow(0x7dffb0, 2.2),
    glowRed: glow(0xff5a5a, 2.4),

    /** 新建一个共享的自发光材质（实验可自定义颜色与强度） */
    glow,
    /** 新建带共享标记的标准材质 */
    std,
    phys,
  };
}

/** 全息体材质：菲涅尔边缘辉光 + 扫描线，加色混合 */
export function holoMaterial({ color = 0x6fe6ff, opacity = 0.55, rim = 1.6, scan = 0.25, speed = 2.5 } = {}) {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      color: { value: new THREE.Color(color) },
      opacity: { value: opacity },
      rim: { value: rim },
      scan: { value: scan },
      time: { value: 0 },
      speed: { value: speed },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vP;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        vP = position;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float opacity;
      uniform float rim;
      uniform float scan;
      uniform float time;
      uniform float speed;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vP;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float s = 1.0 - scan + scan * (0.5 + 0.5 * sin(vP.y * 260.0 - time * speed));
        vec3 c = color * (0.22 + f * rim) * s;
        gl_FragColor = vec4(c * opacity * (0.4 + f), opacity * (0.3 + f));
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  m.userData.holo = true;
  return m;
}
