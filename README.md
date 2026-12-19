<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/logo.svg">
  <img alt="CrabUI Logo" src="./docs/assets/logo.svg" width="104" height="104">
</picture>

# CrabUI

**A workspace for Human-AI Co-inhabitation with multimodal artifacts, compatible with any local CLI Harness.**

*Artifact-Centric Split Review · Direct-Manipulation Vibe Mode · Pluggable CLI Harnesses · Sandbox Isolation · Desktop & Web Dual Delivery*

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./package.json)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Built-in Crab Apps: 11](https://img.shields.io/badge/Built--in%20Crab%20Apps-11-1B365D.svg)](#core-capabilities)

**English** · [简体中文](./README.zh-CN.md)

</div>

<br />

### Revising a drone model and its flight control diagram

In both demos, the flight controller card turns navy and gains a green ONLINE badge. On the animated drone, the canopy turns orange and a LiDAR turret with twin antennas replaces the top sensor.

#### CrabUI

Select the card in the SVG and the two parts on the 3D model. Add a note to each selection and watch both previews update.

<img src="./docs/assets/demo-crabui.gif" alt="Annotating the flight control diagram and drone in CrabUI, then reviewing the updated previews" width="100%" />

#### Traditional agent UI (OpenCode Web)

Open the files in an external viewer, attach a screenshot of the drone, and describe the changes using both file paths.

<img src="./docs/assets/demo-traditional.gif" alt="Sending a drone screenshot and file paths in OpenCode Web, then checking the changes in an external viewer" width="100%" />

> Excluding the shared initial prompt, the three notes in CrabUI totaled **89 characters**. The revision request in OpenCode Web used **244 characters** and **one screenshot**.

---

## Why CrabUI

Every human-agent workflow follows a fundamental three-stage loop: **Issue Requirements -> Wait for Execution -> Review & Give Feedback**. As underlying models and CLI Harnesses execute faster, **reviewing multimodal artifacts and expressing precise revisions** becomes the primary efficiency bottleneck. Existing form factors remain centered on linear chat streams:

- **TUI (e.g., Claude Code CLI)**: Text-only terminal that cannot display visual or spatial artifacts.
- **Web UI (e.g., Manus)**: Chat-stream centric without direct canvas picking and visual annotation.
- **Desktop Client (e.g., Codex)**: Typically locked to a single backend and lacking a general-purpose multimodal micro-app sandbox.
- **Mobile App (e.g., Muse)**: Constrained by screen space and system permissions for complex artifact iteration.

**CrabUI** is an open-source, local-first workspace for **Human-AI Co-inhabitation** with multimodal artifacts. It shifts interaction from chat-centric transcripts to artifact-centric direct manipulation while decoupling the frontend from interchangeable local CLI Harnesses.

| Dimension | TUI | Web UI | Desktop Client | Mobile App | **CrabUI** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Multimodal Artifact Review** | File paths only | Text diffs + external tabs | Vendor-bound viewers | Limited preview cards | **11 built-in offline Crab Apps (3D, SVG, PDF, Web, Media)** |
| **Revision Feedback** | Manual paths & prose | External screenshot + prose | Chat or code line comments | Short text prompts | **Vibe Mode: direct canvas & 3D viewport picking** |
| **Post-Edit Verification** | Switch to external apps | Switch & manually reload | Manual refresh or switch | Static snapshot | **Split-screen review with automatic file hot-reload** |
| **CLI Harness Support** | Single CLI process | Single web engine | Locked to one backend | Cloud API only | **Pluggable CLI Harnesses + per-model thinking levels** |
| **App Isolation & Security** | Host process privilege | Single-origin browser tab | Full desktop privilege | Mobile OS sandbox | **Per-app Subdomain Origin + strict CSP + on-demand permissions** |

---

## Core Capabilities

- **Artifact-Centric Split Review**: Files delivered by the Agent appear as interactive cards in the session stream. One click opens the matching offline `Crab App` side-by-side (Code, Docs, PDF, Slides, Sheets, Vector/Mermaid, Images, Videos, Audio, 3D Model, or Web), and subsequent file writes trigger automatic hot-reload.
- **Direct-Manipulation Vibe Mode**: Toggle **Vibe Mode** to click SVG nodes, 3D viewport parts, animation timelines, or document sections directly without expanding scene trees or typing paths. `@crabui/sdk` automatically binds exact file paths and structural locations so users express only concise intent (e.g., repaint orange or remodel into a LiDAR turret).
- **Pluggable CLI Harness Orchestration**: Built-in adapters for **Codex**, **Claude Code**, **Antigravity**, **OpenCode**, **Pi**, **DeepSeek**, **OpenClaw**, **Hermes**, and custom CLI tools, with per-model thinking effort configuration and one-click self-configuration prompts for Coding Agents.
- **Sandbox Isolation & Headless Diagnostics**: Every `Crab App` runs inside a dedicated subdomain `Origin` with strict CSP and on-demand permissions. Official 3D and Web apps also expose Headless diagnostic tools so Harnesses can inspect geometry, multi-view renders, and DOM layouts before delivery.

---

## System Architecture

CrabUI separates **L3 Crab App Sandbox**, **L2 Desktop Shell**, **L1 CrabUI Core**, and **L0 Agent Execution Layer** across clean process and origin boundaries:

![CrabUI Four-Layer Decoupled Architecture](./docs/assets/architecture.svg)

- **L3 Micro-App Sandbox & `@crabui/sdk`**: Runs built-in offline and third-party micro-apps inside dedicated subdomain `Origin` iframes with strict CSP; `@crabui/sdk` handles direct-pick location capture, permission proxying, and hot-reload subscriptions.
- **L2 Desktop Shell**: Single Web frontend compatible with both browsers and Electron, providing Agent session management, annotation management, and window & workspace management.
- **L1 CrabUI Core**: Five runtimes handle app hosting, object storage and file watching, Harness processes, tool permissions, and SSH connections.
- **L0 Agent Execution Layer**: Interchangeable local CLI Harnesses interact strictly via child-process stdio/JSONL streams, local HTTP callbacks, and workspace files, staying completely decoupled from the UI.

---

## Why Web

Both CrabUI's Desktop Shell and all Crab Apps are built on Web technologies because **the Web is simultaneously a human-readable visual language and a machine-parsable, programmable substrate**:

- **Human-Readable**: Natively renders rich typography, SVG, WebGL 3D, and media for direct manipulation.
- **Machine-Parsable**: DOM, SVG, and 3D scene graphs are tree-structured, directly addressable, and serializable.
- **Model-Friendly**: LLMs have strong Web engineering capabilities and can directly generate and iterate on Crab Apps.
- **Sandboxed & Cross-Platform**: Dedicated Origins and CSP provide browser-grade isolation while one codebase runs in both browsers and Electron.

---

## Deployment Modes

- **Desktop Clients**: Native support for **Windows**, **macOS**, and **Linux** via Electron, bundling the local Desktop Shell and CrabUI Core for out-of-the-box local use.
- **Server Deployment & Web Access**: Deploy CrabUI privately on a cloud host, development server, or container and access remote Harnesses and multimodal artifacts from any device browser with zero client installation.

---

## Quick Start

### Prerequisites

- **`Node.js >= 20`** and **`pnpm`**.
- A local CLI Harness that can resume a specific native session by ID.

### Build and Start (Web Mode)

```bash
pnpm install --dir crabui/code/main
pnpm run --dir crabui/code/main build
node crabui/code/main/packages/l1/dist/cli.js start
```

Open the printed local URL (`http://127.0.0.1:<port>`), configure or auto-register your local CLI Harness in Settings, and start working.

**Upgrading from 0.1.0** If Settings shows “Reconnect required”, copy the updated setup prompt to your Harness and start a new conversation. Chats without a native session ID remain available to read.

<details>
<summary><b>Development Mode & Desktop Packaging (Windows / macOS / Linux)</b></summary>

```bash
# Browser development mode with hot reload
pnpm run --dir crabui/code/main dev

# Electron desktop development mode
pnpm run --dir crabui/code/main dev:electron

# Build standalone desktop packages (Windows / macOS / Linux)
pnpm run --dir crabui/code/main pack:windows
pnpm run --dir crabui/code/main pack:darwin
pnpm run --dir crabui/code/main pack:linux
```

</details>
