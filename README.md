# 全息物理实验室 HOLO-PHYS LAB

初高中物理经典装置的 3D 交互仿真：30 个实验站，单文件离线运行。

**在线访问**：<https://yulia02221.github.io/holo-phys-lab/>

## 实验站

| 学科 | 实验站 |
|---|---|
| 力学 | 混沌双摆、引力与轨道、耦合振子、刚体转动、波动与干涉、傅科摆、卡文迪许扭秤、牛顿摆 |
| 电磁学 | 霍尔效应、质谱仪、回旋加速器、阴极射线管、变压器、示波器与交流电、库仑扭秤 |
| 光学 | 迈克尔逊干涉仪、牛顿环、杨氏双缝、棱镜分光计、衍射光栅、凸透镜成像 |
| 原子与核 | 光电效应、密立根油滴、弗兰克-赫兹、云室、核裂变堆、卢瑟福散射 |
| 热学 | 气体动理论、热机与卡诺循环 |
| 相对论 | 相对论 |

每个实验站包含参数、预设、探究任务、知识卡、举一反三、实时图像、读数与可拖拽器材。
按 `E` 打开实验站目录，数字键切换实验站，`F1` 查看操作说明。

## 本地运行

直接双击 `docs/index.html` 即可离线运行（单文件，零外部资源）。

## 开发

```bash
npm install
npm run dev      # 开发服务器
npm run build    # 生成 dist/index.html
node tests/run.mjs            # 全部实验的物理内核校验 + 冒烟测试
node tests/run.mjs hall,crt   # 只跑指定实验
```

目录结构：

- `src/core`：渲染管线、实验室环境、材质、交互、图像、仿真时钟、实验基类、界面
- `src/experiments/<id>/physics.js`：纯 JS 物理内核（SI 单位，可在 Node 里跑）
- `src/experiments/<id>/index.js`：3D 场景、参数、预设、任务、知识卡、图像、拖拽
- `tests/`：物理断言 + 全生命周期冒烟测试

## 更新在线版本

`npm run build` 之后，把 `dist/index.html` 复制到 `docs/index.html` 并提交推送，GitHub Pages 会自动重新部署。
