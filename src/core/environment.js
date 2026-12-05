// ============================================================================
// 实验室环境：程序化 HDR 环境贴图（IBL）+ 可见的科研实验室场景 + 灯光
// ============================================================================
import * as THREE from 'three';
import * as T from './textures.js';

export const LAB = {
  benchY: 0.9, // 实验台面高度（米）
  benchW: 2.8,
  benchD: 1.4,
  benchT: 0.1,
};

/** 生成 HDR 环境贴图：暗室 + 顶部柔光箱 + 青色灯带 + 数据大屏，供 IBL 与反射使用 */
export function buildEnvironmentMap(renderer) {
  const scene = new THREE.Scene();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const mats = [];
  const add = (color, intensity, pos, scale, rot = null) => {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
    mats.push(m);
    const mesh = new THREE.Mesh(box, m);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.scale.set(scale[0], scale[1], scale[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    scene.add(mesh);
  };
  // 以实验台面为原点。整体压暗：环境光只保留少量、小而明确的光源，
  // 让金属反射出"暗铬"质感，而不是满屏泛白
  const shell = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0x080b10, side: THREE.BackSide }));
  shell.position.set(0, 1.4, 0);
  shell.scale.set(16, 7.6, 14);
  scene.add(shell);
  mats.push(shell.material);
  add(0x0e1218, 1, [0, -0.88, 0], [16, 0.04, 14]); // 地面
  for (const x of [-3.4, 0, 3.4]) add(0xffffff, 4.5, [x, 3.4, 0.6], [2.0, 0.05, 0.9]); // 顶部柔光箱
  add(0xf4f7ff, 2.6, [0, 3.3, -2.6], [9, 0.05, 0.8]); // 后上方中性灯带（给台面一条柔和的拉丝高光）
  add(0xfff2e0, 13, [-3.2, 3.0, 3.6], [2.2, 0.05, 1.4], [-0.85, 0, -0.4]); // 主光柔光箱（暖）
  add(0xdcebff, 2, [3.9, 2.1, 3.0], [1.4, 0.9, 0.05], [0, -0.5, 0]); // 辅光
  add(0x1d3350, 0.5, [0, 1.4, -4.1], [7.5, 2.6, 0.05]); // 数据大屏（低饱和）
  add(0x3fd8ff, 2.6, [-4.6, 1.6, -4.0], [0.08, 3.6, 0.05]); // 青色灯带
  add(0x3fd8ff, 2.6, [4.6, 1.6, -4.0], [0.08, 3.6, 0.05]);
  add(0xffb070, 3, [6.5, 0.6, -1.0], [0.05, 0.5, 1.4]); // 暖色点缀
  add(0x6fe6ff, 1.6, [-6.5, 0.9, 1.5], [0.05, 0.3, 2.0]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.035);
  pmrem.dispose();
  box.dispose();
  mats.forEach((m) => m.dispose());
  return rt.texture;
}

const DataWallShader = {
  uniforms: { time: { value: 0 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform float time;
    varying vec2 vUv;
    void main() {
      vec2 uv = vUv;
      vec2 g1 = abs(fract(uv * vec2(56.0, 20.0)) - 0.5);
      float grid = smoothstep(0.46, 0.5, max(g1.x, g1.y));
      vec2 g2 = abs(fract(uv * vec2(14.0, 5.0)) - 0.5);
      float grid2 = smoothstep(0.485, 0.5, max(g2.x, g2.y));
      float y1 = 0.56 + 0.17 * sin(uv.x * 8.0 + time * 0.55) * sin(uv.x * 2.1 - time * 0.19) + 0.035 * sin(uv.x * 37.0 - time * 1.4);
      float y2 = 0.36 - 0.10 * sin(uv.x * 5.0 - time * 0.37) * cos(uv.x * 11.0 + time * 0.15);
      float w1 = smoothstep(0.0045, 0.0, abs(uv.y - y1));
      float w2 = smoothstep(0.003, 0.0, abs(uv.y - y2));
      float sweep = smoothstep(0.07, 0.0, abs(fract(uv.x - time * 0.035) - 0.5));
      float vig = smoothstep(0.0, 0.2, uv.x) * smoothstep(1.0, 0.8, uv.x) * smoothstep(0.0, 0.18, uv.y) * smoothstep(1.0, 0.82, uv.y);
      vec3 col = vec3(0.004, 0.014, 0.028);
      col += vec3(0.06, 0.26, 0.44) * (grid * 0.05 + grid2 * 0.16);
      col += vec3(0.16, 0.46, 0.60) * (w1 * 0.42 + w2 * 0.18);
      col += vec3(0.08, 0.32, 0.58) * sweep * 0.16;
      gl_FragColor = vec4(col * vig * 0.34, 1.0);
    }`,
};

export function createLab(scene, mats) {
  const group = new THREE.Group();
  group.name = 'lab';
  scene.add(group);

  scene.background = new THREE.Color(0x020407);
  scene.fog = new THREE.FogExp2(0x020407, 0.066);

  const add = (mesh, cast = true, receive = true) => {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    group.add(mesh);
    return mesh;
  };

  // —— 地面 ——
  const fl = T.floorCanvases({ size: 512 });
  const floorColor = T.canvasTexture(fl.color, { repeat: [20, 16], srgb: true });
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 16),
    new THREE.MeshStandardMaterial({ map: floorColor, roughness: 0.62, metalness: 0, envMapIntensity: 0.5 })
  );
  floor.rotation.x = -Math.PI / 2;
  add(floor, false, true);

  // —— 后墙与数据大屏 ——
  const wallTex = T.canvasTexture(T.wallCanvas(), { repeat: [16, 4], srgb: true });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(20, 5), new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.8, metalness: 0.1 }));
  wall.position.set(0, 2.5, -4.2);
  add(wall, false, true);

  const wallMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(DataWallShader.uniforms),
    vertexShader: DataWallShader.vertexShader,
    fragmentShader: DataWallShader.fragmentShader,
  });
  const dataWall = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 2.7), wallMat);
  dataWall.position.set(0, 2.3, -4.13);
  group.add(dataWall);
  const frameGeo = new THREE.BoxGeometry(1, 1, 1);
  const frame = (x, y, sx, sy) => {
    const m = new THREE.Mesh(frameGeo, mats.darkMetal);
    m.position.set(x, y, -4.12);
    m.scale.set(sx, sy, 0.06);
    group.add(m);
  };
  frame(0, 3.68, 7.76, 0.07);
  frame(0, 0.92, 7.76, 0.07);
  frame(-3.85, 2.3, 0.07, 2.83);
  frame(3.85, 2.3, 0.07, 2.83);

  // 墙面灯带：低亮度（低于泛光阈值），只作为空间轮廓的提示
  const stripMat = mats.glow(0x3fd8ff, 0.85);
  for (const x of [-4.5, 4.5]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.035, 3.4, 0.03), stripMat);
    strip.position.set(x, 2.0, -4.14);
    group.add(strip);
  }

  // —— 顶部灯板 ——
  const panelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(1.8) });
  for (const x of [-3.4, 0, 3.4]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.1), panelMat);
    p.rotation.x = Math.PI / 2;
    p.position.set(x, 4.4, 0.6);
    group.add(p);
  }

  // —— 机柜 ——
  const rackTex = T.canvasTexture(T.rackLightsCanvas(), { srgb: true, wrap: false });
  const rackMat = new THREE.MeshStandardMaterial({
    color: 0x11151b,
    metalness: 0.8,
    roughness: 0.42,
    emissive: 0xffffff,
    emissiveMap: rackTex,
    emissiveIntensity: 1.1,
  });
  for (const [x, z] of [
    [-6.9, -3.4],
    [-5.85, -3.4],
    [5.85, -3.4],
    [6.9, -3.4],
  ]) {
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.2, 0.85), rackMat);
    r.position.set(x, 1.1, z);
    add(r, true, true);
  }

  // —— 光学实验平台 ——
  const bench = new THREE.Group();
  bench.name = 'bench';
  group.add(bench);
  const bTop = LAB.benchY;
  const body = new THREE.Mesh(new THREE.BoxGeometry(LAB.benchW, LAB.benchT, LAB.benchD), mats.darkMetal);
  body.position.set(0, bTop - LAB.benchT / 2 - 0.002, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  bench.add(body);

  const bb = T.breadboardCanvases({ size: 256 });
  const rep = [LAB.benchW / 0.025, LAB.benchD / 0.025];
  const bbColor = T.canvasTexture(bb.color, { repeat: rep, srgb: true, aniso: 16 });
  const bbRough = T.canvasTexture(bb.rough, { repeat: rep, aniso: 16 });
  const bbNormal = T.canvasTexture(T.heightToNormalCanvas(bb.height, 3.0), { repeat: rep, aniso: 16 });
  const top = new THREE.Mesh(
    new THREE.PlaneGeometry(LAB.benchW, LAB.benchD),
    new THREE.MeshStandardMaterial({
      map: bbColor,
      // 深色阳极氧化台面：金属的镜面反射率由基色决定，压低基色即可把台面高光收敛到
      // "暗铬"水平（否则从侧面看时轮廓光会在台面上打出一大片发白的高光）
      color: 0x3a3f46,
      roughnessMap: bbRough,
      normalMap: bbNormal,
      normalScale: new THREE.Vector2(0.9, 0.9),
      metalness: 0.85,
      roughness: 1,
      envMapIntensity: 0.62,
    })
  );
  top.rotation.x = -Math.PI / 2;
  top.position.y = bTop;
  top.receiveShadow = true;
  bench.add(top);

  const edge = new THREE.Mesh(new THREE.BoxGeometry(LAB.benchW + 0.004, 0.008, 0.008), mats.glow(0x3fd8ff, 1.0));
  edge.position.set(0, bTop - LAB.benchT - 0.012, LAB.benchD / 2 + 0.002);
  bench.add(edge);

  const legGeo = new THREE.CylinderGeometry(0.06, 0.06, bTop - LAB.benchT - 0.05, 28);
  const footGeo = new THREE.CylinderGeometry(0.09, 0.1, 0.05, 28);
  const ringGeo = new THREE.TorusGeometry(0.066, 0.012, 12, 36);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (LAB.benchW / 2 - 0.24);
      const z = sz * (LAB.benchD / 2 - 0.2);
      const leg = new THREE.Mesh(legGeo, mats.darkMetal);
      leg.position.set(x, (bTop - LAB.benchT - 0.05) / 2 + 0.05, z);
      leg.castShadow = true;
      bench.add(leg);
      const foot = new THREE.Mesh(footGeo, mats.rubber);
      foot.position.set(x, 0.025, z);
      foot.castShadow = true;
      bench.add(foot);
      for (const ry of [0.32, 0.62]) {
        const ring = new THREE.Mesh(ringGeo, mats.steel);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(x, ry, z);
        bench.add(ring);
      }
    }
  }
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(LAB.benchW - 0.5, 0.03, LAB.benchD - 0.42), mats.darkMetal);
  shelf.position.set(0, 0.24, 0);
  shelf.castShadow = true;
  shelf.receiveShadow = true;
  bench.add(shelf);

  // —— 灯光 ——
  const key = new THREE.SpotLight(0xfff4e6, 130, 0, 0.46, 0.7, 2);
  key.position.set(-2.2, 4.3, 2.7);
  key.target.position.set(0, bTop, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.camera.near = 1.5;
  key.shadow.camera.far = 9;
  key.shadow.bias = -0.00012;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 3;
  group.add(key, key.target);

  const fill = new THREE.SpotLight(0xcfe6ff, 16, 0, 0.62, 0.9, 2);
  fill.position.set(3.0, 3.3, 2.5);
  fill.target.position.set(0, bTop, 0);
  group.add(fill, fill.target);

  const rim = new THREE.DirectionalLight(0x66ddff, 0.55);
  rim.position.set(2.6, 2.8, -3.2);
  group.add(rim);

  const rim2 = new THREE.DirectionalLight(0xffc890, 0.3);
  rim2.position.set(-3.0, 1.8, -2.4);
  group.add(rim2);

  // —— 主光体积光束 + 浮尘（营造电影感空气感）——
  const beamFrom = key.position.clone();
  const beamTo = new THREE.Vector3(0.1, bTop, -0.1);
  const beamDir = beamFrom.clone().sub(beamTo);
  const beamLen = beamDir.length();
  const beamGeo = new THREE.CylinderGeometry(0.22, 1.55, beamLen, 56, 1, true);
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(0xfff0dc) }, opacity: { value: 0.045 } },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      varying vec2 vUv;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        vUv = uv;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float opacity;
      varying vec3 vN;
      varying vec3 vV;
      varying vec2 vUv;
      void main() {
        float f = abs(dot(normalize(vN), normalize(vV)));
        float edge = pow(f, 1.6);
        float fall = smoothstep(0.0, 0.2, vUv.y) * (0.3 + 0.7 * vUv.y);
        gl_FragColor = vec4(color * opacity * edge * fall, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.copy(beamTo).addScaledVector(beamDir, 0.5);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), beamDir.normalize());
  beam.renderOrder = 1;
  group.add(beam);

  const DUST = 320;
  const dustPos = new Float32Array(DUST * 3);
  const dustVel = new Float32Array(DUST * 3);
  const rnd = T.mulberry32(77);
  const placeDust = (i, k) => {
    const u = 0.08 + rnd() * 0.86; // 沿光束方向
    const r = (0.22 + (1.55 - 0.22) * (1 - u)) * Math.sqrt(rnd()) * 0.9;
    const a = rnd() * Math.PI * 2;
    // 光束局部坐标 → 世界坐标
    const p = new THREE.Vector3(Math.cos(a) * r, (u - 0.5) * beamLen, Math.sin(a) * r).applyQuaternion(beam.quaternion).add(beam.position);
    dustPos[k] = p.x;
    dustPos[k + 1] = p.y;
    dustPos[k + 2] = p.z;
    dustVel[k] = (rnd() - 0.5) * 0.012;
    dustVel[k + 1] = (rnd() - 0.5) * 0.008;
    dustVel[k + 2] = (rnd() - 0.5) * 0.012;
  };
  for (let i = 0; i < DUST; i++) placeDust(i, i * 3);
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustTex = T.canvasTexture(
    (() => {
      const c = T.makeCanvas(64, 64);
      const g = c.getContext('2d');
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.4, 'rgba(255,255,255,0.35)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
      return c;
    })(),
    { wrap: false, srgb: true }
  );
  const dust = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({ size: 0.012, map: dustTex, color: 0xfff0dc, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true })
  );
  dust.frustumCulled = false;
  group.add(dust);

  return {
    group,
    keyLight: key,
    update(t, dt = 0.016) {
      wallMat.uniforms.time.value = t;
      // 浮尘缓慢漂移
      for (let i = 0; i < DUST; i++) {
        const k = i * 3;
        dustPos[k] += dustVel[k] * dt;
        dustPos[k + 1] += dustVel[k + 1] * dt;
        dustPos[k + 2] += dustVel[k + 2] * dt;
        if (Math.abs(dustPos[k] - beam.position.x) > 1.7 || Math.abs(dustPos[k + 1] - beam.position.y) > beamLen * 0.5 || Math.abs(dustPos[k + 2] - beam.position.z) > 1.7) placeDust(i, k);
      }
      dustGeo.attributes.position.needsUpdate = true;
    },
    setShadowSize(n) {
      if (key.shadow.mapSize.x === n) return;
      key.shadow.mapSize.set(n, n);
      key.shadow.map?.dispose();
      key.shadow.map = null;
    },
  };
}
