import './styles/main.css';
import { App } from './core/app.js';

const bootNote = document.getElementById('boot-note');
try {
  const app = new App({
    canvas: document.getElementById('scene'),
    uiRoot: document.getElementById('ui'),
    labelRoot: document.getElementById('labels'),
  });
  window.__lab = app; // 便于调试与自动化测试
  try {
    if (!localStorage.getItem('holomech.welcome')) {
      app.ui.toggleHelp(true);
      localStorage.setItem('holomech.welcome', '1');
    }
  } catch {
    /* 忽略本地存储限制 */
  }
} catch (err) {
  console.error(err);
  bootNote.classList.add('err');
  bootNote.textContent = `初始化失败：${err?.message || err}\n请使用支持 WebGL2 的桌面浏览器（Chrome / Edge / Firefox 最新版）。`;
}
