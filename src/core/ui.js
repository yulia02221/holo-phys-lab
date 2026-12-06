// ============================================================================
// 全息界面：顶栏 / 左侧参数面板 / 右侧数据面板 / 底部时间控制条 / 设置 / 帮助
// 所有面板位于 #ui 层（z-index 2），三维画布位于 #scene（z-index 0），层次固定。
// ============================================================================
import { fmtNum } from './plotting.js';
import { RESOLUTION_MODES } from './renderer.js';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(3)) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.2v13.6a.6.6 0 0 0 .92.5l10.6-6.8a.6.6 0 0 0 0-1L8.92 4.7A.6.6 0 0 0 8 5.2z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 4.5h3.2v15H7zM13.8 4.5H17v15h-3.2z"/></svg>',
  reset: '<svg viewBox="0 0 24 24"><path d="M12 5.5V2.6L7.2 6.4 12 10.2V7.3a5.2 5.2 0 1 1-5.2 5.2H4.6A7.4 7.4 0 1 0 12 5.5z"/></svg>',
  step: '<svg viewBox="0 0 24 24"><path d="M6 5.2v13.6a.6.6 0 0 0 .92.5l8.3-5.3V5.2a.6.6 0 0 0-.92-.5L6 5.2zM16.6 4.5h2.2v15h-2.2z" transform="translate(0 0)"/></svg>',
  reverse: '<svg viewBox="0 0 24 24"><path d="M12 5.4v13.2a.5.5 0 0 1-.8.4L3.6 12.4a.5.5 0 0 1 0-.8l7.6-6.6a.5.5 0 0 1 .8.4zM21 5.4v13.2a.5.5 0 0 1-.8.4l-7.6-6.6a.5.5 0 0 1 0-.8l7.6-6.6a.5.5 0 0 1 .8.4z"/></svg>',
  settings:
    '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8"/></svg>',
  help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.4 9.3a2.7 2.7 0 1 1 3.9 2.4c-.8.5-1.3 1-1.3 2M12 17.2v.2"/></svg>',
  cinema: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v14M16 5v14"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>',
  catalog: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.2"/></svg>',
  sound: '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4H4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18 6a8.5 8.5 0 0 1 0 12"/></svg>',
  mute: '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4H4z"/><path d="M16 9.5l5 5"/><path d="M21 9.5l-5 5"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

function decimalsOf(step) {
  if (!step || step >= 1) return 0;
  for (let d = 0; d <= 6; d++) {
    const x = step * 10 ** d;
    if (Math.abs(x - Math.round(x)) < 1e-6) return d;
  }
  return 3;
}
function fmtParam(v, d) {
  return d.format ? d.format(v) : Number(v).toFixed(decimalsOf(d.step));
}

export class UI {
  constructor(root, app) {
    this.app = app;
    this.root = root;
    this.exp = null;
    this._paramEls = new Map();
    this._presetEls = new Map();
    this._readoutEls = [];
    this._readoutSig = '';
    this._graphEls = [];
    this._taskEls = new Map();
    this._activeTab = 'data';
    this._tipIndex = 0;
    this._acc = { read: 0, hud: 0, task: 0, tip: 0, graph: 0 };
    this._build();
  }

  // ------------------------------------------------------------------------
  _build() {
    const r = this.root;
    r.innerHTML = '';
    this.top = h('header', { class: 'holo topbar' });
    this.left = h('aside', { class: 'holo panel left' });
    this.center = h('div', { class: 'center' });
    this.right = h('aside', { class: 'holo panel right' });
    this.bottom = h('footer', { class: 'holo bottombar' });
    r.append(this.top, this.left, this.center, this.right, this.bottom);
    this.toasts = h('div', { class: 'toasts' });
    document.body.append(this.toasts);
    this._buildTop();
    this._buildBottom();
    this._buildCenter();
    this._buildSettings();
    this._buildHelp();
    this.syncSound();
  }

  _iconBtn(icon, title, onClick) {
    return h('button', { class: 'icon-btn', title, 'aria-label': title, onClick, html: ICON[icon] });
  }

  _buildTop() {
    this.tabsEl = h('nav', { class: 'tabs' });
    this.metricEls = {};
    const mk = (k, label, cls = '') => {
      const v = h('span', { class: 'metric-v' }, '—');
      this.metricEls[k] = v;
      return h('div', { class: `metric ${cls}` }, h('span', { class: 'metric-k' }, label), v);
    };
    const metrics = h('div', { class: 'metrics' }, mk('phys', '物理步进'), mk('fps', '渲染帧率'), mk('res', '渲染分辨率', 'opt2'), mk('aa', '抗锯齿', 'opt'));
    this.btnCinema = this._iconBtn('cinema', '演示模式：隐藏面板 (H)', () => this.app.toggleCinema());
    const tools = h(
      'div',
      { class: 'tools' },
      h('button', { class: 'drawer-btn', onClick: () => this.left.classList.toggle('open') }, '参数'),
      h('button', { class: 'drawer-btn', onClick: () => this.right.classList.toggle('open') }, '数据'),
      this._iconBtn('settings', '画面与性能设置', () => this.toggleSettings()),
      (this.btnSound = this._iconBtn('sound', '声音开关 (M)', () => {
        this.app.audio.setEnabled(!this.app.audio.enabled);
        this.syncSound();
      })),
      this._iconBtn('help', '使用帮助 (F1)', () => this.toggleHelp(true)),
      this.btnCinema,
      this._iconBtn('full', '全屏 (F)', () => this.app.toggleFullscreen())
    );
    const brand = h(
      'div',
      { class: 'brand' },
      h('div', { class: 'brand-mark' }),
      h('div', {}, h('div', { class: 'brand-title' }, '全息物理实验室'), h('div', { class: 'brand-sub' }, 'HOLO-PHYS LAB'))
    );
    const catalogBtn = this._iconBtn('catalog', '实验站目录 (E)', () => this.toggleCatalog());
    this.btnCatalog = catalogBtn;
    this.top.append(brand, catalogBtn, this.tabsEl, metrics, tools);
  }

  /**
   * list: [{ id, name, tagline, category }]（顺序即实验站编号）
   * categories: [{ id, name, en, color }]
   * 标签栏按"最近访问"排序（最近用过的排在最前），全部实验站在目录面板中按学科分组
   */
  setExperiments(list, categories = []) {
    this.catalog = list;
    this.categories = categories;
    this.tabsEl.innerHTML = '';
    this._tabEls = new Map();
    list.forEach((e, i) => {
      const b = h(
        'button',
        { class: `tab cat-${e.category || 'mechanics'}`, title: e.tagline || e.name, onClick: () => this.app.load(e.id) },
        h('span', { class: 'tab-idx' }, String(i + 1).padStart(2, '0')),
        h('span', {}, e.name)
      );
      this._tabEls.set(e.id, b);
      this.tabsEl.append(b);
    });
    if (!this._tabsWheel) {
      this._tabsWheel = true;
      this.tabsEl.addEventListener(
        'wheel',
        (e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            this.tabsEl.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        },
        { passive: false }
      );
    }
    this._buildCatalog();
  }

  _buildCatalog() {
    this.catalogEl?.remove();
    const close = () => this.toggleCatalog(false);
    const body = h('div', { class: 'cat-body' });
    const cats = this.categories.length ? this.categories : [{ id: 'mechanics', name: '实验', en: 'LAB', color: '#6fe6ff' }];
    for (const c of cats) {
      const items = this.catalog.filter((e) => (e.category || 'mechanics') === c.id);
      if (!items.length) continue;
      const grid = h('div', { class: 'stations' });
      for (const e of items) {
        const idx = this.catalog.indexOf(e) + 1;
        const card = h(
          'button',
          { class: `station cat-${c.id}`, dataset: { id: e.id }, onClick: () => (this.app.load(e.id), close()) },
          h('span', { class: 'st-idx' }, String(idx).padStart(2, '0')),
          h('span', { class: 'st-name' }, e.name),
          h('span', { class: 'st-tag' }, e.tagline || '')
        );
        grid.append(card);
      }
      body.append(h('section', { class: 'cat-sec' }, h('h4', { style: { color: c.color } }, `${c.name} · ${c.en}`, h('i', {}, `${items.length} 个`)), grid));
    }
    this.catalogEl = h(
      'div',
      { class: 'overlay', onClick: (e) => e.target === this.catalogEl && close() },
      h(
        'div',
        { class: 'holo modal catalog' },
        h(
          'div',
          { class: 'cat-head' },
          h('div', {}, h('h2', {}, '实验站目录'), h('div', { class: 'sub' }, `共 ${this.catalog.length} 个实验站 · 点击进入 · 编号对应键盘数字键`)),
          h('button', { class: 'icon-btn', title: '关闭', 'aria-label': '关闭', onClick: close, html: ICON.close })
        ),
        body
      )
    );
    document.body.append(this.catalogEl);
  }

  toggleCatalog(force) {
    if (!this.catalogEl) return false;
    const open = force ?? !this.catalogEl.classList.contains('open');
    if (open) for (const el of this.catalogEl.querySelectorAll('.station')) el.classList.toggle('active', el.dataset.id === this.exp?.id);
    this.catalogEl.classList.toggle('open', open);
    this.btnCatalog?.classList.toggle('on', open);
    return open;
  }

  _buildCenter() {
    this.tipTag = h('span', { class: 'tip-tag' }, '探索提示');
    this.tipTxt = h('span', { class: 'tip-txt' }, '');
    this.tipEl = h('div', { class: 'tip', title: '点击查看下一条提示', onClick: () => this.nextTip() }, this.tipTag, this.tipTxt, h('span', { class: 'tip-cta' }, '下一条 ›'));
    this.center.append(this.tipEl);
  }

  _buildBottom() {
    const B = this.bottom;
    const tbtn = (cls, icon, onClick, title) => h('button', { class: `tbtn ${cls}`, title, 'aria-label': title, onClick, html: ICON[icon] });
    this.btnReset = tbtn('', 'reset', () => this.app.reset(), '重置到初始状态 (R)');
    this.btnRev = tbtn('', 'reverse', () => this.app.toggleReverse(), '倒放：沿历史轨迹逆向回放');
    this.btnPlay = tbtn('play', 'pause', () => this.app.togglePlay(), '播放 / 暂停 (空格)');
    this.btnStep = tbtn('', 'step', () => this.app.stepOnce(), '单步推进 (→)');
    const transport = h('div', { class: 'transport' }, this.btnReset, this.btnRev, this.btnPlay, this.btnStep);

    this.tsVal = h('b', {}, '1.00×');
    this.tsRange = h('input', { type: 'range', min: -2, max: 0.6, step: 0.01, value: 0, 'aria-label': '时间倍率' });
    this.tsRange.addEventListener('input', () => this.app.setTimeScale(10 ** Number(this.tsRange.value)));
    const quick = h('div', { class: 'quick' });
    this.qbtns = [];
    for (const [label, v] of [
      ['0.01×', 0.01],
      ['0.1×', 0.1],
      ['1×', 1],
      ['2×', 2],
    ]) {
      const b = h('button', { class: 'qbtn', onClick: () => this.app.setTimeScale(v) }, label);
      this.qbtns.push([b, v]);
      quick.append(b);
    }
    const ts = h('div', { class: 'ctl timescale' }, h('div', { class: 'ctl-h' }, h('span', {}, '时间倍率 · TIME SCALE'), this.tsVal), this.tsRange, quick);

    this.tlVal = h('b', {}, '0.000 s');
    this.tlRange = h('input', { type: 'range', min: 0, max: 1, step: 0.0005, value: 0, 'aria-label': '时间轴' });
    this.tlRange.addEventListener('input', () => this.app.seek(Number(this.tlRange.value)));
    const tl = h('div', { class: 'ctl timeline' }, h('div', { class: 'ctl-h' }, h('span', {}, '时间轴 · 拖动回溯'), this.tlVal), this.tlRange);

    const viewBtn = (label, name) => h('button', { class: 'btn', onClick: () => this.app.setView(name) }, label);
    const views = h('div', { class: 'views' }, viewBtn('默认', 'default'), viewBtn('正面', 'front'), viewBtn('俯视', 'top'), viewBtn('侧视', 'side'));
    const exportBtn = h('button', { class: 'btn', title: '把实验数据导出为 CSV，可用 Excel 进一步分析', onClick: () => this.app.exportCSV() }, '导出 CSV');

    B.append(transport, h('div', { class: 'sep' }), ts, h('div', { class: 'sep' }), tl, h('div', { class: 'sep' }), views, exportBtn);
  }

  // ------------------------------------------------------------------------
  // 绑定实验：重建左右面板
  bind(exp) {
    this.exp = exp;
    // 最近访问的实验站排到标签栏最前
    const tab = this._tabEls.get(exp.id);
    if (tab && this.tabsEl.firstChild !== tab) this.tabsEl.insertBefore(tab, this.tabsEl.firstChild);
    this.tabsEl.scrollLeft = 0;
    for (const [id, el] of this._tabEls) el.classList.toggle('active', id === exp.id);
    this._buildLeft(exp);
    this._buildRight(exp);
    this._activeTab = 'data';
    this._tipIndex = 0;
    this._showTip();
    this._acc.read = this._acc.task = 1;
    this.syncTransport();
  }

  _buildLeft(exp) {
    const L = this.left;
    L.innerHTML = '';
    L.append(h('div', { class: 'panel-head' }, h('div', { class: 'exp-kicker' }, exp.en), h('div', { class: 'exp-title' }, exp.name), h('div', { class: 'exp-tag' }, exp.tagline)));
    const scroll = h('div', { class: 'panel-scroll' });
    this._paramEls.clear();
    this._presetEls.clear();

    if (exp.presets.length) {
      const chips = h('div', { class: 'chips' });
      this._presetDesc = h('div', { class: 'preset-desc' });
      for (const p of exp.presets) {
        const b = h('button', { class: 'chip', title: p.desc || p.name, onClick: () => (this.app.audio?.click?.({ gain: 0.3, freq: 2400, key: 'preset', gap: 60 }), this.app.applyPreset(p.id)) }, p.name);
        this._presetEls.set(p.id, b);
        chips.append(b);
      }
      scroll.append(h('section', { class: 'sec' }, h('h3', { class: 'sec-h' }, '预设 · PRESETS'), chips, this._presetDesc));
      this._markPreset(exp.activePreset);
    }

    const groups = new Map();
    for (const d of exp.paramDefs) {
      const g = d.group || '参数 · PARAMETERS';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(d);
    }
    for (const [gname, defs] of groups) {
      const sec = h('section', { class: 'sec' }, h('h3', { class: 'sec-h' }, gname));
      for (const d of defs) sec.append(this._paramRow(exp, d));
      scroll.append(sec);
    }

    if (exp.actions.length) {
      const row = h('div', { class: exp.actions.length > 2 ? 'btn-row' : 'btn-col' });
      for (const a of exp.actions) {
        row.append(h('button', { class: `btn ${a.primary ? 'primary' : ''} ${a.warn ? 'warn' : ''}`, title: a.hint || '', onClick: () => { this.app.audio?.click?.({ gain: 0.28, freq: 2600, key: 'action', gap: 60 }); exp.armTasks(); a.run(exp); } }, a.label));
      }
      scroll.append(h('section', { class: 'sec' }, h('h3', { class: 'sec-h' }, '操作 · ACTIONS'), row));
    }

    const disp = h('section', { class: 'sec' }, h('h3', { class: 'sec-h' }, '显示 · DISPLAY'));
    for (const [key, label, hint] of [
      ['vectors', '矢量箭头', '速度、力、角动量等'],
      ['trails', '运动轨迹', '保留最近路径'],
      ['labels', '空间标注', '三维锚定文字'],
    ]) {
      const el = h('div', { class: `toggle ${exp.show[key] ? 'on' : ''}`, title: hint }, h('span', {}, label, h('small', {}, ` · ${hint}`)), h('span', { class: 'switch' }));
      el.addEventListener('click', () => {
        const v = !exp.show[key];
        exp.setShow(key, v);
        el.classList.toggle('on', v);
      });
      disp.append(el);
    }
    scroll.append(disp);
    L.append(scroll);
  }

  _paramRow(exp, d) {
    if (d.type === 'toggle') {
      const el = h('div', { class: `toggle ${exp.params[d.key] ? 'on' : ''}`, title: d.hint || '' }, h('span', {}, d.label, d.hint ? h('small', {}, ` · ${d.hint}`) : null), h('span', { class: 'switch' }));
      el.addEventListener('click', () => (this.app.audio?.tick?.('toggle', 40), exp.setParam(d.key, !exp.params[d.key])));
      this._paramEls.set(d.key, { def: d, el });
      return el;
    }
    if (d.type === 'select') {
      const sel = h(
        'select',
        { class: 'sel', onChange: () => (this.app.audio?.tick?.('select', 40), exp.setParam(d.key, sel.value)) },
        d.options.map((o) => h('option', { value: o.value, selected: String(exp.params[d.key]) === String(o.value) }, o.label))
      );
      this._paramEls.set(d.key, { def: d, sel });
      return h('div', { class: 'row' }, h('span', {}, d.label), sel);
    }
    const log = !!d.log && d.min > 0;
    const toSlider = (v) => (log ? (Math.log(v / d.min) / Math.log(d.max / d.min)) * 1000 : v);
    const fromSlider = (s) => (log ? Number((d.min * (d.max / d.min) ** (Number(s) / 1000)).toPrecision(3)) : Number(s));
    const num = h('input', { class: 'param-val', type: 'text', inputmode: 'decimal', value: fmtParam(exp.params[d.key], d), 'aria-label': d.label });
    const range = h('input', { type: 'range', min: log ? 0 : d.min, max: log ? 1000 : d.max, step: log ? 1 : d.step, value: toSlider(exp.params[d.key]), 'aria-label': d.label });
    const setFill = () => {
      const p = log ? Number(range.value) / 10 : ((Number(range.value) - d.min) / (d.max - d.min)) * 100;
      range.style.setProperty('--fill', `${Math.max(0, Math.min(100, p))}%`);
    };
    range.addEventListener('input', () => {
      const v = fromSlider(range.value);
      num.value = fmtParam(v, d);
      setFill();
      this.app.audio?.tick?.('slider', 55);
      exp.setParam(d.key, v);
    });
    const commit = () => {
      const v = parseFloat(String(num.value).replace(/[^\d.eE+-]/g, ''));
      if (isFinite(v)) exp.setParam(d.key, v);
      num.value = fmtParam(exp.params[d.key], d);
      range.value = toSlider(exp.params[d.key]);
      setFill();
    };
    num.addEventListener('change', commit);
    num.addEventListener('blur', commit);
    num.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') num.blur();
    });
    setFill();
    this._paramEls.set(d.key, { def: d, range, num, setFill, toSlider });
    return h(
      'div',
      { class: 'param', title: d.hint || '' },
      h('div', { class: 'param-top' }, h('span', { class: 'param-label' }, d.label), num, h('span', { class: 'param-unit' }, d.unit || '')),
      range,
      h('div', { class: 'scale' }, h('span', {}, fmtParam(d.min, d)), h('span', {}, fmtParam(d.max, d)))
    );
  }

  onParamChanged(key, value) {
    const e = this._paramEls.get(key);
    if (!e) return;
    if (e.el) e.el.classList.toggle('on', !!value);
    else if (e.sel) e.sel.value = String(value);
    else {
      const sv = e.toSlider(value);
      if (Math.abs(Number(e.range.value) - sv) > 1e-9) e.range.value = sv;
      e.num.value = fmtParam(value, e.def);
      e.setFill();
    }
  }

  /** 参数被程序批量修改（如应用预设）后，同步所有控件 */
  refreshParams() {
    const exp = this.exp;
    if (!exp) return;
    for (const key of this._paramEls.keys()) this.onParamChanged(key, exp.params[key]);
  }

  _markPreset(id) {
    for (const [pid, el] of this._presetEls) el.classList.toggle('active', pid === id);
    const p = this.exp?.presets.find((x) => x.id === id);
    if (this._presetDesc) this._presetDesc.textContent = p ? p.desc || p.name : '自由探索：任意调节参数，或直接拖拽场景中的器材。';
  }

  _buildRight(exp) {
    const R = this.right;
    R.innerHTML = '';
    const tabDefs = [
      ['data', '实时数据'],
      ['tasks', '探究任务'],
      ['theory', '原理'],
      ['extend', '举一反三'],
    ];
    const tabs = h('div', { class: 'rtabs' });
    const bodies = {};
    this._rtabEls = {};
    this._rbodyEls = {};
    for (const [id, label] of tabDefs) {
      const badge = id === 'tasks' ? h('i', { class: 'badge' }, `0/${exp.tasks.length}`) : null;
      const b = h('button', { class: 'rtab', onClick: () => this.setTab(id) }, label, badge);
      const body = (bodies[id] = h('div', { class: 'tab-body' }));
      this._rtabEls[id] = b;
      this._rbodyEls[id] = body;
      if (badge) this._taskBadge = badge;
      tabs.append(b);
      R.append(body);
    }
    R.insertBefore(tabs, R.firstChild);

    // —— 数据 ——
    this._readoutBox = h('div', { class: 'readouts' });
    this._readoutSig = '';
    this._readoutEls = [];
    this._graphEls = [];
    const data = bodies.data;
    data.append(this._readoutBox);
    for (const plot of exp.graphs) {
      const legend = plot.legend
        ? h('div', { class: 'graph-legend' }, plot.legend.map((l) => h('span', { class: 'legend-i' }, h('i', { style: { background: l.color, color: l.color } }), l.label)))
        : null;
      const cv = h('canvas');
      data.append(h('div', { class: 'graph' }, h('div', { class: 'graph-h' }, h('span', { class: 'graph-t' }, plot.title), legend), cv));
      this._graphEls.push({ plot, cv });
    }
    if (!exp.graphs.length && !exp.readouts().length) data.append(h('div', { class: 'note' }, '该实验暂无实时数据。'));

    // —— 任务 ——
    this._taskEls.clear();
    const tb = bodies.tasks;
    this._taskCount = h('span', {}, '');
    this._taskBar = h('i');
    tb.append(h('div', { class: 'task-progress' }, this._taskCount, h('div', { class: 'task-bar' }, this._taskBar)));
    for (const t of exp.tasks) {
      const note = h('div', { class: 'task-note' });
      const mbar = h('i');
      const card = h(
        'div',
        { class: 'task' },
        h('div', { class: 'task-t' }, t.title),
        h('div', { class: 'task-p' }, t.prompt),
        note,
        h('div', { class: 'task-mbar' }, mbar),
        h(
          'div',
          { class: 'task-links' },
          h('button', { class: 'link', onClick: () => card.classList.toggle('show-hint') }, '提示'),
          h('button', { class: 'link', onClick: () => card.classList.toggle('show-exp') }, '原理解析')
        ),
        h('div', { class: 'task-hint', html: t.hint || '' }),
        h('div', { class: 'task-exp', html: t.explain || '' })
      );
      this._taskEls.set(t.id, { card, note, mbar });
      tb.append(card);
    }
    if (!exp.tasks.length) tb.append(h('div', { class: 'note' }, '该实验为自由探索模式。'));

    // —— 原理 ——
    for (const k of exp.knowledge) tb2(bodies.theory, k);
    if (!exp.knowledge.length) bodies.theory.append(h('div', { class: 'note' }, '暂无内容。'));

    // —— 举一反三 ——
    exp.extensions.forEach((x, i) => {
      const card = h(
        'div',
        { class: 'ext' },
        h('div', { class: 'ext-q', onClick: () => card.classList.toggle('open') }, h('i', {}, `Q${i + 1}`), h('span', {}, x.q)),
        h('div', { class: 'ext-a', html: x.a })
      );
      bodies.extend.append(card);
    });
    if (!exp.extensions.length) bodies.extend.append(h('div', { class: 'note' }, '暂无内容。'));

    function tb2(body, k) {
      body.append(h('div', { class: 'card' }, h('div', { class: 'card-t' }, k.title), h('div', { class: 'card-b', html: k.html })));
    }
    this.setTab('data');
  }

  setTab(id) {
    this._activeTab = id;
    for (const k of Object.keys(this._rtabEls)) {
      this._rtabEls[k].classList.toggle('active', k === id);
      this._rbodyEls[k].classList.toggle('active', k === id);
    }
    if (id === 'tasks') this._updateTasks();
    this._acc.read = 1;
  }

  // ------------------------------------------------------------------------
  // 每帧更新
  frame(realDt) {
    const a = this._acc;
    a.read += realDt;
    a.hud += realDt;
    a.task += realDt;
    a.tip += realDt;
    a.graph += realDt;
    if (a.graph >= 1 / 32) {
      a.graph = 0;
      this._drawGraphs();
    }
    if (a.read >= 0.1) {
      a.read = 0;
      this._updateReadouts();
      this._updateTimeline();
    }
    if (a.hud >= 0.25) {
      a.hud = 0;
      this._updateHud();
    }
    if (a.task >= 0.25) {
      a.task = 0;
      this._updateTasks();
    }
    if (a.tip >= 16) {
      a.tip = 0;
      this.nextTip();
    }
  }

  _drawGraphs() {
    if (this._activeTab !== 'data' || !this.exp) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    for (const ge of this._graphEls) {
      const cw = ge.cv.clientWidth;
      if (!cw) continue;
      const ch = ge.plot.height;
      const W = Math.round(cw * dpr);
      const H = Math.round(ch * dpr);
      if (ge.cv.width !== W || ge.cv.height !== H) {
        ge.cv.width = W;
        ge.cv.height = H;
        ge.cv.style.height = `${ch}px`;
      }
      const g = ge.cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      ge.plot.draw(g, cw, ch, this.exp);
    }
  }

  _updateReadouts() {
    const exp = this.exp;
    if (!exp || this._activeTab !== 'data') return;
    const list = exp.readouts() || [];
    const sig = list.map((r) => r.label).join('|');
    if (sig !== this._readoutSig) {
      this._readoutSig = sig;
      this._readoutBox.innerHTML = '';
      this._readoutEls = list.map((r) => {
        const val = h('span', { class: 'rv' }, '—');
        const unit = h('small');
        const v = h('div', { class: 'readout-v' }, val, unit);
        const box = h('div', { class: `readout ${r.wide ? 'wide' : ''}` }, h('div', { class: 'readout-k' }, r.label), v);
        this._readoutBox.append(box);
        return { box, val, unit, tone: '' };
      });
    }
    list.forEach((r, i) => {
      const el = this._readoutEls[i];
      if (!el) return;
      const txt = r.value == null ? '—' : String(r.value);
      if (r.html) {
        if (el.val._html !== txt) {
          el.val._html = txt;
          el.val.innerHTML = txt;
        }
      } else if (el.val.textContent !== txt) el.val.textContent = txt;
      const unit = r.unit || '';
      if (el.unit.textContent !== unit) el.unit.textContent = unit;
      const tone = r.tone ? `tone-${r.tone}` : '';
      if (tone !== el.tone) {
        if (el.tone) el.box.classList.remove(el.tone);
        if (tone) el.box.classList.add(tone);
        el.tone = tone;
      }
    });
  }

  _updateTasks() {
    const exp = this.exp;
    if (!exp) return;
    let done = 0;
    for (const t of exp.tasks) {
      const st = exp.taskState.get(t.id) || { done: false, progress: 0, note: '' };
      const el = this._taskEls.get(t.id);
      if (st.done) done++;
      if (!el) continue;
      el.card.classList.toggle('done', st.done);
      el.card.classList.toggle('active', !st.done);
      const note = st.note || '';
      if (el.note.textContent !== note) el.note.textContent = note;
      el.mbar.style.width = `${(Math.max(0, Math.min(1, st.progress || 0)) * 100).toFixed(0)}%`;
    }
    const total = exp.tasks.length;
    if (this._taskCount) this._taskCount.textContent = `已完成 ${done} / ${total}`;
    if (this._taskBar) this._taskBar.style.width = `${total ? (done / total) * 100 : 0}%`;
    if (this._taskBadge) {
      this._taskBadge.textContent = `${done}/${total}`;
      this._taskBadge.classList.toggle('done', total > 0 && done === total);
    }
  }

  _updateTimeline() {
    const app = this.app;
    const hist = app.history;
    const s = app.sim;
    const ok = hist.length > 1;
    if (this.tlRange.disabled === ok) this.tlRange.disabled = !ok;
    if (ok) {
      const lo = hist.start;
      const hi = Math.max(hist.end, s.time, lo + 1e-3);
      this.tlRange.min = lo;
      this.tlRange.max = hi;
      this.tlRange.value = s.time;
      this.tlRange.style.setProperty('--fill', `${(((s.time - lo) / (hi - lo)) * 100).toFixed(2)}%`);
    } else {
      this.tlRange.min = 0;
      this.tlRange.max = 1;
      this.tlRange.value = 0;
      this.tlRange.style.setProperty('--fill', '0%');
    }
    this.tlVal.textContent = `${s.time.toFixed(3)} s`;
  }

  _updateHud() {
    const p = this.app.pipeline;
    const s = this.app.sim;
    const m = this.metricEls;
    const target = s.paused ? 0 : s.dt > 0 ? s.timeScale / s.dt : 0;
    const sps = s.stepsPerSec || target;
    m.phys.textContent = s.paused ? '已暂停' : `${sps.toFixed(0)} / ${target.toFixed(0)} Hz · ${s.physicsMs.toFixed(1)} ms`;
    m.phys.classList.toggle('warn', !s.paused && s.stepsPerSec > 0 && s.stepsPerSec < target * 0.9);
    m.fps.textContent = `${p.fps.toFixed(0)} FPS`;
    m.fps.classList.toggle('warn', p.fps < 40);
    m.res.textContent = `${p.eff.width}×${p.eff.height}`;
    m.res.classList.toggle('warn', p.level > 0);
    m.aa.textContent = `MSAA ${p.eff.msaa}×${p.eff.smaa ? ' + SMAA' : ''}`;
  }

  syncTransport() {
    const app = this.app;
    const paused = app.sim.paused;
    this.btnPlay.innerHTML = paused ? ICON.play : ICON.pause;
    this.btnPlay.classList.toggle('on', paused);
    this.btnRev.classList.toggle('on', app.mode === 'reverse');
    const ts = app.sim.timeScale;
    this.tsVal.textContent = `${ts >= 10 ? ts.toFixed(0) : ts >= 1 ? ts.toFixed(2) : ts.toFixed(3)}×`;
    this.tsRange.value = Math.log10(ts);
    this.tsRange.style.setProperty('--fill', `${(((Math.log10(ts) + 2) / 2.6) * 100).toFixed(1)}%`);
    for (const [b, v] of this.qbtns) b.classList.toggle('active', Math.abs(v - ts) < v * 0.03);
  }

  /** 声音开关按钮的图标与状态同步（顶栏按钮与 M 键共用） */
  syncSound() {
    const on = this.app.audio?.enabled !== false;
    if (!this.btnSound) return;
    this.btnSound.innerHTML = ICON[on ? 'sound' : 'mute'];
    this.btnSound.classList.toggle('off', !on);
    const title = on ? '声音：开 (M)' : '声音：关 (M)';
    this.btnSound.title = title;
    this.btnSound.setAttribute('aria-label', title);
  }

  // ------------------------------------------------------------------------
  // 提示
  _showTip() {
    const tips = this.exp?.tips || [];
    if (!tips.length) {
      this.tipEl.style.display = 'none';
      return;
    }
    this.tipEl.style.display = '';
    this.tipTxt.textContent = tips[this._tipIndex % tips.length];
  }
  nextTip() {
    const tips = this.exp?.tips || [];
    if (!tips.length) return;
    this._tipIndex = (this._tipIndex + 1) % tips.length;
    this._showTip();
    this._acc.tip = 0;
  }

  toast(msg, tone = 'info', ms = 3600) {
    const el = h('div', { class: `toast ${tone}`, html: msg });
    this.toasts.append(el);
    while (this.toasts.children.length > 4) this.toasts.firstChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 420);
    }, ms);
  }

  // ------------------------------------------------------------------------
  // 设置
  _buildSettings() {
    const p = this.app.pipeline;
    const S = (o) => h('select', { class: 'sel', onChange: (e) => o.on(e.target.value) }, o.items.map((i) => h('option', { value: i.value, selected: String(o.value) === String(i.value) }, i.label)));
    const T = (label, hint, key, onChange) => {
      const el = h('div', { class: `toggle ${p.settings[key] ? 'on' : ''}` }, h('span', {}, label, hint ? h('small', {}, ` · ${hint}`) : null), h('span', { class: 'switch' }));
      el.addEventListener('click', () => {
        const v = !p.settings[key];
        p.setSettings({ [key]: v });
        if (onChange) onChange(v);
        el.classList.toggle('on', v);
      });
      return el;
    };
    const row = (label, hint, ctl) => h('div', { class: 'row' }, h('span', {}, label, hint ? h('small', {}, hint) : null), ctl);
    const exposure = h('input', { type: 'range', min: 0.6, max: 1.6, step: 0.02, value: p.settings.exposure });
    exposure.addEventListener('input', () => {
      p.settings.exposure = Number(exposure.value);
      p.apply();
    });
    this.settingsEl = h(
      'div',
      { class: 'holo popover' },
      h('div', { class: 'pop-h' }, h('span', {}, '画面与性能 · RENDER'), h('button', { class: 'icon-btn', html: ICON.close, onClick: () => this.toggleSettings(false) })),
      row('渲染精度', '内部渲染分辨率', S({ value: p.settings.mode, items: RESOLUTION_MODES.map((m) => ({ value: m.id, label: m.label })), on: (v) => p.setSettings({ mode: v }) })),
      row('MSAA 多重采样', `显卡上限 ${p.caps.maxSamples}×`, S({ value: p.settings.msaa, items: [{ value: 'max', label: '最大 (8×)' }, { value: '16', label: '16× 极限' }, { value: '8', label: '8×' }, { value: '4', label: '4×' }, { value: '0', label: '关闭' }], on: (v) => p.setSettings({ msaa: v === 'max' ? 'max' : Number(v) }) })),
      T('SMAA 后期抗锯齿', '消除高光闪烁与细线锯齿', 'smaa'),
      T('HDR 泛光', '高亮自发光溢出', 'bloom'),
      T('锐化', '抵消缩放柔化', 'sharpen'),
      row('色调映射', '', S({ value: p.settings.toneMapping, items: [{ value: 'aces', label: 'ACES 电影' }, { value: 'agx', label: 'AgX' }, { value: 'neutral', label: 'Neutral' }], on: (v) => p.setSettings({ toneMapping: v }) })),
      row('曝光', '', exposure),
      row('阴影精度', '', S({ value: 4096, items: [{ value: '4096', label: '4096 极清' }, { value: '2048', label: '2048' }, { value: '1024', label: '1024' }], on: (v) => this.app.lab.setShadowSize(Number(v)) })),
      T('动态分辨率保护', '卡顿时自动降低渲染分辨率，物理不受影响', 'governor'),
      h('div', { class: 'note' }, `显卡：${p.rendererName}<br>物理内核：固定步长积分，优先级高于渲染；渲染降级不会改变物理步长与精度。`)
    );
    document.body.append(this.settingsEl);
    window.addEventListener('pointerdown', (e) => {
      if (this.settingsEl.classList.contains('open') && !this.settingsEl.contains(e.target) && !e.target.closest?.('.icon-btn')) this.toggleSettings(false);
    });
  }

  toggleSettings(force) {
    const open = force ?? !this.settingsEl.classList.contains('open');
    this.settingsEl.classList.toggle('open', open);
  }

  // ------------------------------------------------------------------------
  // 帮助
  _buildHelp() {
    const close = () => this.toggleHelp(false);
    this.helpEl = h(
      'div',
      { class: 'overlay', onClick: (e) => e.target === this.helpEl && close() },
      h(
        'div',
        { class: 'holo modal' },
        h('h2', {}, '全息物理实验室'),
        h('div', { class: 'sub' }, 'HOLO-PHYS LAB · 使用指南'),
        h('div', { class: 'steps' }, h('div', { class: 'step' }, h('b', {}, '01'), h('span', {}, '点击顶栏"目录"按钮（E）按学科选择实验站；标签栏保留最近用过的实验站。')), h('div', { class: 'step' }, h('b', {}, '02'), h('span', {}, '直接拖拽场景中的器材，或调节参数。右键/滚轮可旋转与缩放视角。')), h('div', { class: 'step' }, h('b', {}, '03'), h('span', {}, '用慢放、暂停、单步与时间轴回溯观察细节，完成任务并举一反三。'))),
        h('h4', {}, '三维操作'),
        h('ul', {}, h('li', {}, '左键拖动空白处：旋转视角；滚轮：缩放；右键拖动：平移。'), h('li', {}, '高亮或可抓取的物体可以直接拖拽，用于设置初始条件。'), h('li', {}, '底部时间轴可拖动回溯到任意时刻，再按播放从该状态继续演化。')),
        h('h4', {}, '键盘快捷键'),
        h(
          'div',
          { class: 'keys' },
          h('div', {}, h('span', {}, '播放 / 暂停'), h('span', { class: 'kbd' }, '空格')),
          h('div', {}, h('span', {}, '重置实验'), h('span', { class: 'kbd' }, 'R')),
          h('div', {}, h('span', {}, '单步推进'), h('span', { class: 'kbd' }, '→')),
          h('div', {}, h('span', {}, '按编号切换实验站'), h('span', { class: 'kbd' }, '1 – 9')),
          h('div', {}, h('span', {}, '实验站目录'), h('span', { class: 'kbd' }, 'E')),
          h('div', {}, h('span', {}, '演示模式（隐藏面板）'), h('span', { class: 'kbd' }, 'H')),
          h('div', {}, h('span', {}, '全屏'), h('span', { class: 'kbd' }, 'F')),
          h('div', {}, h('span', {}, '慢放 / 正常'), h('span', { class: 'kbd' }, 'S')),
          h('div', {}, h('span', {}, '声音开关（碰撞、计数、电磁嗡鸣等）'), h('span', { class: 'kbd' }, 'M')),
          h('div', {}, h('span', {}, '打开帮助'), h('span', { class: 'kbd' }, 'F1'))
        ),
        h('h4', {}, '关于精度'),
        h('p', {}, '物理内核采用固定步长的高阶积分器（RK4 / 辛积分等），与画面刷新完全解耦；画面卡顿时系统只会降低渲染分辨率，物理步长与精度保持不变。实时数据中的能量相对误差可用于检验数值精度。'),
        h('div', { class: 'modal-foot' }, h('button', { class: 'btn primary', onClick: close }, '开始探索'))
      )
    );
    document.body.append(this.helpEl);
  }

  toggleHelp(force) {
    const open = force ?? !this.helpEl.classList.contains('open');
    this.helpEl.classList.toggle('open', open);
    return open;
  }
}
