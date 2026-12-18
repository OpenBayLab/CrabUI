<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/logo.svg">
  <img alt="CrabUI Logo" src="./docs/assets/logo.svg" width="104" height="104">
</picture>

# CrabUI

**面向多模态产物的人机共栖工作环境，兼容任意本地 CLI Harness。**

*Artifact 中心同屏审阅 · Vibe 界面直点批注 · 可插拔 CLI Harness · 沙箱隔离 · 桌面端与 Web 双形态*

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./package.json)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![内置 Crab App: 11 款](https://img.shields.io/badge/%E5%86%85%E7%BD%AE%20Crab%20App-11%20%E6%AC%BE-1B365D.svg)](#核心能力)

[English](./README.md) · **简体中文**

</div>

<br />

### 修改无人机模型与飞控架构图

两段英文演示完成相同的三处修改。将飞控卡片改为深蓝色并添加绿色 ONLINE 徽章，将机身上盖改为橙色，再把顶部传感器换成带双天线的激光雷达塔。

#### CrabUI

在 SVG 和 3D 模型上直接点选飞控卡片、机身上盖和顶部传感器，分别添加批注。提交后，两个预览会自动更新。

<img src="./docs/assets/demo-crabui.gif" alt="在 CrabUI 中批注飞控架构图和无人机模型，查看自动更新后的预览" width="100%" />

#### 传统 agent UI（OpenCode Web）

用外部查看器打开文件，附上无人机截图，并在修改请求中写明两个文件的路径和要修改的位置。

<img src="./docs/assets/demo-traditional.gif" alt="在 OpenCode Web 中发送无人机截图和文件路径，再回到外部查看器核对修改结果" width="100%" />

> 扣除相同的初始提示词，这次演示中 CrabUI 的三条批注共 **89 个字符**，OpenCode Web 的修改请求共 **244 个字符**，另附 **1 张截图**。

---

## 为什么需要 CrabUI

一切人与 Agent 的交互，本质上都是 **发需求 -> 等待执行 -> 反馈意见** 的迭代循环。随着底层模型与 CLI Harness 执行速度不断提升，人机交互的核心效率瓶颈已经转移到**审阅多模态产物并准确表达修改意见**。现有四类主流形态均以线性对话流为主，在多模态任务中存在明显局限：

- **TUI（如 Claude Code CLI）**：纯文本终端，看不见视觉产物。
- **Web UI（如 Manus）**：以对话流为主，缺乏界面直点与批注能力。
- **桌面客户端（如 Codex）**：通常绑定单一后端，缺少面向任意产物的通用多模态沙箱。
- **移动端 App（如 Muse）**：屏幕与系统权限受限，难以承载复杂产物编辑。

**CrabUI** 是一个开源、本地优先、面向多模态产物的**人机共栖工作环境**。它将交互范式从「对话中心」转向「Artifact（产物）中心」，解耦前端交互与底层可插拔 CLI Harness，让审阅、点选批注与自动热重载在同一工作环境内完成。

| 能力维度 | TUI | Web UI | 桌面客户端 | 移动端 App | **CrabUI** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **多模态产物审阅** | 仅输出文件路径 | 文本 Diff + 外部网页 | 绑定单一厂商视图 | 轻量预览卡片 | **11 款内置离线 Crab App（3D / SVG / PDF / Web 等）** |
| **修订反馈方式** | 手写路径与方位描述 | 外部截图 + 长文描述 | 对话或代码行评论 | 短文本指令 | **Vibe 模式：画布与 3D 视口直点批注** |
| **改后查看效果** | 切出外部软件重开 | 切回外部网页手动刷新 | 手动刷新或切窗 | 静态快照 | **左聊右审分屏，文件变更自动热重载** |
| **本地 Harness 兼容** | 单一 CLI 进程 | 绑定单一 Web 引擎 | 锁死单一后端 | 仅云端 API | **可插拔任意 CLI Harness，按模型配置思考档位** |
| **应用安全隔离** | 宿主进程级权限 | 单源浏览器上下文 | 完整桌面宿主权限 | 移动系统沙箱 | **独立子域 Origin + 严格 CSP + 按需权限控制** |

---

## 核心能力

- **Artifact 中心同屏审阅**：Agent 交付的文件以卡片形态出现在会话流中，一键即可在右侧分屏调用对应的离线 `Crab App`（代码、文档、PDF、幻灯片、表格、矢量图 / Mermaid、图片、视频、音频、3D 模型与 Web）同屏预览，后续文件写入自动热重载。
- **Vibe 模式界面直点批注**：开启 **Vibe 模式** 后，无需展开节点树或手写路径，直接在 SVG 画布、3D 视口、动画时间轴或文档段落上点选目标；`@crabui/sdk` 自动关联文件路径与结构定位，用户只需输入极简修改意图（如「改为橙色」「改为激光雷达塔造型」）。
- **可插拔 CLI Harness 编排**：内置 **Codex**、**Claude Code**、**Antigravity**、**OpenCode**、**Pi**、**DeepSeek**、**OpenClaw**、**Hermes** 与自定义 CLI 模板，支持按模型独立配置思考档位，并提供一键复制的配置提示词，可由正在使用的 Coding Agent 自动完成接入。
- **沙箱隔离与 Headless 自检**：每款 `Crab App` 运行在独立子域 `Origin` 与严格 CSP 沙箱中并受按需权限管控；3D 模型与 Web 微应用同时提供 Headless 诊断工具，支持 Agent 在交付前自主完成几何检查、多视角截图与页面布局校验。

---

## 系统架构

CrabUI 自上而下划分为 **L3 Crab App 沙箱**、**L2 Desktop Shell**、**L1 CrabUI Core** 与 **L0 Agent 执行层** 四层解耦架构：

![CrabUI 四层解耦架构](./docs/assets/architecture.zh-CN.svg)

- **L3 微应用沙箱与 `@crabui/sdk`**：在独立子域 `Origin` 与严格 CSP 隔离环境中运行内置及第三方微应用，通过 `@crabui/sdk` 提供界面点选定位采集、权限代理与热重载订阅。
- **L2 Desktop Shell**：单套 Web 前端同时兼容浏览器与 Electron 桌面端，提供 Agent 会话管理、批注管理以及窗口与工作区管理。
- **L1 CrabUI Core**：包含应用、对象、Harness、工具和 SSH 五个运行时模块，负责应用托管、存储与文件监听、CLI 进程调度、权限校验和 SSH 通信。
- **L0 Agent 执行层**：可插拔本地 CLI Harness 仅通过子进程标准流、本地 HTTP 回调与工作区文件系统交互，与上层界面完全解耦。

---

## 为什么选择 Web

CrabUI 的 Desktop Shell 与全部 Crab App 均以 Web 技术栈构建，因为 **Web 既是人类直观可读的视觉语言，又是机器可解析、可编程的结构化语言**：

- **人类直观可读**：原生承载富排版、SVG、WebGL 3D 与音视频，天然适合直接操作。
- **机器可解析**：DOM、SVG 与三维场景图均为树状结构，便于程序寻址与序列化。
- **模型生成友好**：LLM 对 Web 技术栈支持充分，可直接生成并持续迭代 Crab App。
- **沙箱隔离与跨平台**：独立 `Origin` 与 CSP 提供浏览器级隔离，单套前端代码同时兼容浏览器与桌面端。

---

## 部署与访问形态

- **桌面客户端**：原生支持 **Windows**、**macOS**、**Linux** 三大桌面平台，基于 Electron 封装本地 Desktop Shell 与 CrabUI Core，开箱即用。
- **服务器部署与 Web 访问**：在云主机、研发服务器或容器中私有化部署 CrabUI 后，无需安装客户端，通过任意设备浏览器即可远程交互并实时审阅服务器上的多模态产物。

---

## 快速上手

### 环境依赖

- **`Node.js >= 20`** 与 **`pnpm`**。
- 本机已安装支持按原生会话 ID 续聊的 CLI Harness。

### 构建并启动（Web 模式）

```bash
pnpm install --dir crabui/code/main
pnpm run --dir crabui/code/main build
node crabui/code/main/packages/l1/dist/cli.js start
```

打开终端输出的本地 URL（`http://127.0.0.1:<port>`），在设置页配置或通过提示词自动接入本机 CLI Harness 即可使用。

**从 0.1.0 升级时**，若设置页显示「需重新接入」，请把新版配置提示词发给对应的 Harness，完成配置后新建会话。缺少原生会话 ID 的旧会话仍可查看。

<details>
<summary><b>开发模式与桌面端打包（Windows / macOS / Linux）</b></summary>

```bash
# 浏览器热更新开发模式
pnpm run --dir crabui/code/main dev

# Electron 桌面端开发模式
pnpm run --dir crabui/code/main dev:electron

# 构建跨平台桌面客户端（Windows / macOS / Linux）
pnpm run --dir crabui/code/main pack:windows
pnpm run --dir crabui/code/main pack:darwin
pnpm run --dir crabui/code/main pack:linux
```

</details>
