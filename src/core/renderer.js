// ============================================================================
// 渲染管线：HDR 线性工作流 → 多重采样(MSSA) → 泛光 → 色调映射 → SMAA → 锐化/暗角
//
// 物理优先原则：物理步进由 SimulationClock 独立调度（固定步长、先于渲染执行），
// 渲染端只通过"动态分辨率阶梯"出让算力——帧率不足时降低渲染分辨率/采样数，
// 绝不降低物理步长或物理频率。
// ============================================================================
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const RESOLUTION_MODES = [
  { id: 'auto', label: '自动 · 原生像素' },
  { id: 'ss2', label: '超采样 2×' },
  { id: 'uhd4k', label: '4K 超清 · 3840' },
  { id: 'uhd8k', label: '8K 极限 · 7680' },
];

// 动态分辨率阶梯：帧率不足时逐级出让渲染算力
const LADDER = [
  { ratio: 1.0, msaaCap: Infinity, smaa: true, bloom: true },
  { ratio: 0.85, msaaCap: Infinity, smaa: true, bloom: true },
  { ratio: 0.72, msaaCap: 4, smaa: true, bloom: true },
  { ratio: 0.62, msaaCap: 4, smaa: true, bloom: true },
  { ratio: 0.52, msaaCap: 4, smaa: false, bloom: true },
  { ratio: 0.44, msaaCap: 0, smaa: true, bloom: false },
];

const TONE = {
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
};

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null },
    texel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
    sharpen: { value: 0.32 },
    vignette: { value: 0.46 },
    grain: { value: 0.012 },
    time: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 texel;
    uniform float sharpen;
    uniform float vignette;
    uniform float grain;
    uniform float time;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // 十字四邻域反锐化掩模：抵消缩放与抗锯齿带来的柔化，保证边缘锐利
      vec3 n = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb
             + texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb
             + texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb
             + texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
      vec3 s = c + (c - n * 0.25) * sharpen;
      s = clamp(s, 0.0, 1.0);
      // 电影感暗角
      vec2 p = (vUv - 0.5) * vec2(1.0, 0.86);
      float v = smoothstep(0.86, 0.28, length(p));
      s *= mix(1.0 - vignette, 1.0, v);
      // 极轻微胶片颗粒（抑制色带）
      float g = fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.7, vec2(12.9898, 78.233))) * 43758.5453);
      s += (g - 0.5) * grain;
      gl_FragColor = vec4(s, 1.0);
    }`,
};

export class RenderPipeline {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // 抗锯齿由 MSAA 离屏目标 + SMAA 承担
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = TONE.aces;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.info.autoReset = false;

    const caps = renderer.capabilities;
    this.caps = {
      maxTexture: caps.maxTextureSize,
      maxSamples: caps.maxSamples || 0,
      isWebGL2: renderer.capabilities.isWebGL2 !== false,
    };
    this.rendererName = this._gpuName();

    this.settings = {
      mode: 'auto', // auto | ss2 | uhd4k | uhd8k
      msaa: 'max', // 0 | 4 | 8 | 16 | 'max'
      smaa: true,
      bloom: true,
      sharpen: true,
      bloomStrength: 0.28,
      exposure: 1.0,
      toneMapping: 'aces',
      governor: true,
    };

    this.level = 0;
    this.ceiling = 0;
    this.eff = { ratio: 1, msaa: 0, smaa: true, bloom: true, width: 1, height: 1 };
    this.cssW = 1;
    this.cssH = 1;
    this.fps = 60;
    this.frameMs = 16.7;
    this._slow = 0;
    this._fast = 0;
    this._gAcc = 0;
    this._gN = 0;
    this._warm = 2500;
    this._trialUntil = 0;
    this._time = 0;
    this._listeners = new Set();
    this._budget = 1.6e9; // 显存预算（字节），超出则自动下调 MSAA（8K 本身即 4×4 超采样）

    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), this.settings.bloomStrength, 0.55, 1.35);
    // 泛光输入限幅：金属镜面高光的 HDR 值可达数十，不限幅会在画面上炸出大块白斑
    const hp = this.bloom.materialHighPassFilter;
    if (hp && hp.fragmentShader.includes('vec4 texel = texture2D( tDiffuse, vUv );')) {
      hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );', 'vec4 texel = texture2D( tDiffuse, vUv );\n\ttexel.rgb = min( texel.rgb, vec3( 6.0 ) );');
      hp.needsUpdate = true;
    }
    this.output = new OutputPass();
    this.smaa = new SMAAPass();
    this.finalMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(FinalShader.uniforms),
      vertexShader: FinalShader.vertexShader,
      fragmentShader: FinalShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.finalQuad = new FullScreenQuad(this.finalMat);
    this.sceneRT = null;
    this.ldrA = null;
    this.ldrB = null;
  }

  _gpuName() {
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'WebGL2 GPU';
    } catch {
      return 'WebGL2 GPU';
    }
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  /** 目标渲染倍率（未乘动态分辨率系数） */
  _targetRatio() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = this.settings;
    let ratio = dpr;
    if (s.mode === 'ss2') ratio = dpr * 2;
    else if (s.mode === 'uhd4k') ratio = Math.max(dpr, 3840 / this.cssW);
    else if (s.mode === 'uhd8k') ratio = Math.max(dpr, 7680 / this.cssW);
    const cap = this.caps.maxTexture / Math.max(this.cssW, this.cssH, 1);
    return Math.max(0.5, Math.min(ratio, cap));
  }

  _computeEffective() {
    const s = this.settings;
    const step = LADDER[this.level];
    const ratio = this._targetRatio() * step.ratio;
    let msaa = s.msaa === 'max' ? Math.min(this.caps.maxSamples, 8) : Math.min(Number(s.msaa) || 0, this.caps.maxSamples);
    msaa = Math.min(msaa, step.msaaCap);
    const W = Math.max(2, Math.floor(this.cssW * ratio));
    const H = Math.max(2, Math.floor(this.cssH * ratio));
    // 显存预算保护：超高分辨率下自动降低 MSAA 采样数
    let bytes = W * H * (8 + msaa * 12) + W * H * 8;
    while (msaa > 0 && bytes > this._budget) {
      msaa = msaa > 8 ? 8 : msaa > 4 ? 4 : 0;
      bytes = W * H * (8 + msaa * 12) + W * H * 8;
    }
    return { ratio, msaa, smaa: s.smaa && step.smaa, bloom: s.bloom && step.bloom, width: W, height: H };
  }

  resize(cssW, cssH) {
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    this.apply();
  }

  setSettings(partial) {
    Object.assign(this.settings, partial);
    this.level = 0;
    this.ceiling = 0;
    this._slow = 0;
    this._fast = 0;
    this.apply();
  }

  apply() {
    const r = this.renderer;
    const e = this._computeEffective();
    const changed =
      !this.sceneRT || e.width !== this.eff.width || e.height !== this.eff.height || e.msaa !== this.eff.msaa;
    this.eff = e;

    r.toneMapping = TONE[this.settings.toneMapping] ?? TONE.aces;
    r.toneMappingExposure = this.settings.exposure;
    this.bloom.strength = this.settings.bloomStrength;
    this.finalMat.uniforms.sharpen.value = this.settings.sharpen ? 0.32 : 0.0;

    if (!changed) return;
    r.setPixelRatio(e.ratio);
    r.setSize(this.cssW, this.cssH, false);
    const W = r.domElement.width;
    const H = r.domElement.height;
    this.eff.width = W;
    this.eff.height = H;

    this.sceneRT?.dispose();
    this.ldrA?.dispose();
    this.ldrB?.dispose();
    this.sceneRT = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.HalfFloatType,
      samples: e.msaa,
      depthBuffer: true,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const ldr = () =>
      new THREE.WebGLRenderTarget(W, H, {
        type: THREE.UnsignedByteType,
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    this.ldrA = ldr();
    this.ldrB = ldr();
    this.bloom.setSize(W, H);
    this.smaa.setSize(W, H);
    this.finalMat.uniforms.texel.value.set(1 / W, 1 / H);
    for (const fn of this._listeners) fn(e, this);
  }

  /** 切换实验等重负载操作后，给着色器编译留出预热时间 */
  warmUp(ms = 1500) {
    this._warm = ms;
    this._slow = 0;
    this._fast = 0;
  }

  _setLevel(level) {
    const next = Math.max(0, Math.min(LADDER.length - 1, level));
    if (next === this.level) return false;
    this.level = next;
    this.apply();
    for (const fn of this._listeners) fn(this.eff, this);
    return true;
  }

  /** 每帧上报真实帧间隔（毫秒），驱动动态分辨率 */
  reportFrame(frameMs) {
    if (document.hidden) return;
    if (this._warm > 0) {
      this._warm -= frameMs;
      return;
    }
    this._gAcc += Math.min(frameMs, 250);
    this._gN++;
    if (this._gAcc < 1000) return;
    const avg = this._gAcc / this._gN;
    this.fps = 1000 / avg;
    this.frameMs = avg;
    this._gAcc = 0;
    this._gN = 0;
    if (!this.settings.governor) return;
    const now = performance.now();
    if (now < this._trialUntil) {
      if (avg > 24) {
        this._setLevel(this.level + 1);
        this.ceiling = this.level;
        this._trialUntil = 0;
        this._fast = 0;
      }
      return;
    }
    if (avg > 24) {
      this._fast = 0;
      if (++this._slow >= 2) {
        this._slow = 0;
        this._setLevel(this.level + 1);
      }
    } else if (avg < 17.4) {
      this._slow = 0;
      if (++this._fast >= 10 && this.level > this.ceiling) {
        this._fast = 0;
        if (this._setLevel(this.level - 1)) this._trialUntil = now + 4000;
      }
    } else {
      this._slow = 0;
      this._fast = 0;
    }
  }

  render(scene, camera, dt) {
    const r = this.renderer;
    this._time += dt;
    r.info.reset();
    r.setRenderTarget(this.sceneRT);
    r.render(scene, camera);

    if (this.eff.bloom) this.bloom.render(r, null, this.sceneRT, dt, false);
    this.output.render(r, this.ldrA, this.sceneRT, dt, false);
    let cur = this.ldrA;
    if (this.eff.smaa) {
      this.smaa.render(r, this.ldrB, this.ldrA, dt, false);
      cur = this.ldrB;
    }
    this.finalMat.uniforms.tDiffuse.value = cur.texture;
    this.finalMat.uniforms.time.value = this._time;
    r.setRenderTarget(null);
    this.finalQuad.render(r);
  }

  get info() {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles };
  }
}
