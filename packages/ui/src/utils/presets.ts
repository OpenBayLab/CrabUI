import type { BuiltinAppId } from "../primitives/AppIconBadge";

export type LocaleId = "zh-CN" | "en-US";
export type UiScalePercent = 90 | 100 | 110 | 125 | 150;

export type FontPresetId =
  | "modern-sans"
  | "warm-rounded"
  | "humanist-serif"
  | "classic-xiaowei"
  | "wenkai-calligraphy"
  | "engineer-mono";

export interface OpenSourceFontPreset {
  id: FontPresetId;
  name: string;
  enName: string;
  fontFamily: string;
}

export type WallpaperId =
  | "00-starry-cosmos"
  | "01-ceramic-flow"
  | "02-mist-ridges"
  | "03-squircle-prism"
  | "04-coral-dunes"
  | "05-aurora-silk";

export interface WallpaperPreset {
  id: WallpaperId;
  name: string;
  subtitle: string;
}

export interface AppToolSummary {
  name: string;
  summaryZh: string;
  summaryEn: string;
}

export interface AppCatalogMeta {
  name: string;
  category: "系统核心" | "官方应用";
  attachableToAgent: boolean;
  vibeSupported: boolean;
  multiInstance: boolean;
  description: string;
  exposedTools?: AppToolSummary[];
}

export const OPEN_SOURCE_FONT_PRESETS: OpenSourceFontPreset[] = [
  {
    id: "modern-sans",
    name: "Inter · 思源黑体",
    enName: "Inter + Noto Sans SC",
    fontFamily: '"Inter", "Noto Sans SC", "Source Han Sans SC", sans-serif',
  },
  {
    id: "warm-rounded",
    name: "Nunito · 柔圆体",
    enName: "Nunito + M PLUS Rounded 1c",
    fontFamily: '"Nunito", "M PLUS Rounded 1c", "Noto Sans SC", sans-serif',
  },
  {
    id: "humanist-serif",
    name: "Source Serif 4 · 思源宋体",
    enName: "Source Serif 4 + Noto Serif SC",
    fontFamily:
      '"Source Serif 4", "Noto Serif SC", "Source Han Serif SC", serif',
  },
  {
    id: "classic-xiaowei",
    name: "Lora · 站酷小薇宋体",
    enName: "Lora + ZCOOL XiaoWei",
    fontFamily: '"Lora", "ZCOOL XiaoWei", "Noto Serif SC", serif',
  },
  {
    id: "wenkai-calligraphy",
    name: "霞鹜文楷 · Lora",
    enName: "LXGW WenKai + Lora",
    fontFamily:
      '"LXGW WenKai", "LXGW WenKai TC", "LXGW WenKai Screen", "Lora", cursive, serif',
  },
  {
    id: "engineer-mono",
    name: "JetBrains Mono · 等宽黑体",
    enName: "JetBrains Mono + Noto Sans Mono",
    fontFamily:
      '"JetBrains Mono", "Noto Sans Mono", "Sarasa UI SC", "Noto Sans Mono CJK SC", monospace',
  },
];

export const SYSTEM_WALLPAPERS: WallpaperPreset[] = [
  {
    id: "00-starry-cosmos",
    name: "璀璨星穹",
    subtitle: "静谧深空微星与铂白银雾星尘",
  },
  {
    id: "01-ceramic-flow",
    name: "铂陶流光",
    subtitle: "微陶丝带折面与珊瑚柔光",
  },
  {
    id: "02-mist-ridges",
    name: "层峦晨雾",
    subtitle: "远山空气透视与天际微晕",
  },
  {
    id: "03-squircle-prism",
    name: "超椭圆棱镜",
    subtitle: "拉梅曲线晶片与焦散折射",
  },
  {
    id: "04-coral-dunes",
    name: "珊瑚沙丘",
    subtitle: "风蚀沙脊冷暖交界雕塑",
  },
  {
    id: "05-aurora-silk",
    name: "极光丝绸",
    subtitle: "流体极光羽翼与弥散光场",
  },
];

export function resolveWallpaperUrl(
  wallpaperId: WallpaperId,
  themeMode: "light" | "dark"
): string {
  return `./wallpapers/${wallpaperId}-${themeMode}.svg`;
}

export const APP_CATALOG_META: Record<BuiltinAppId, AppCatalogMeta> = {
  "agent-chat": {
    name: "Agent 会话",
    category: "系统核心",
    attachableToAgent: false,
    vibeSupported: false,
    multiInstance: false,
    description:
      "统一接入底层 Harness 的桌面会话客户端，支持右侧内嵌各类产物审阅应用。",
  },
  files: {
    name: "文件",
    category: "系统核心",
    attachableToAgent: true,
    vibeSupported: false,
    multiInstance: true,
    description:
      "工作区目录与多格式产物浏览管理器，支持多实例打开、桌面互拖、拖拽至会话输入框及会话右侧嵌入。",
  },
  settings: {
    name: "设置",
    category: "系统核心",
    attachableToAgent: false,
    vibeSupported: false,
    multiInstance: false,
    description:
      "全局浅深主题、独立矢量壁纸、界面百分比缩放、Harness 引擎与内置应用管理中心。",
  },
  docs: {
    name: "文档",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "Word 排版方案只读查看器，支持连续滚轮翻页、章节大纲定位及正文模块与文字划选 Vibe 批注。",
  },
  pdf: {
    name: "PDF",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "图文混排论文与技术报告只读查看器，支持滚轮翻页及正文、图内文字与图题划词高亮 Vibe 批注。",
  },
  slides: {
    name: "幻灯片",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "16:9 幻灯片只读查看器，支持点选标题、页面模块与演讲者备注发起 Vibe 批注。",
  },
  sheets: {
    name: "表格",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "多工作表与基准数据只读查看器，支持公式检视及单元格与整行 Vibe 批注。",
  },
  vector: {
    name: "矢量图",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "Mermaid 与 SVG 矢量图形只读查看器，支持可折叠多级节点树、画布缩放及分组/图元级 Vibe 批注。",
  },
  "model-3d": {
    name: "3D 模型",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "纯只读 .glb 三维资产审阅与技术美术诊断工作台，支持磁盘热重载、剖切横截面、部件爆炸图、独显透视、法线破面告警、5 项正交审查工具及三粒度 Vibe 批注。",
  },
  web: {
    name: "网页",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "在沙箱中预览本地 HTML，可暂停画面、点选 DOM 元素或框选区域，支持模拟键鼠、读取报错和截图。",
  },
  editor: {
    name: "文本",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "Markdown 与代码编辑器，支持原始/分栏/预览三视图切换及选区 Vibe 批注。",
  },
  images: {
    name: "图片",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "位图查看器（PNG / JPG / WebP / GIF / BMP），支持左侧缩略图栏、无级缩放旋转及区域框选 Vibe 批注。",
  },
  videos: {
    name: "视频",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "通用视频播放器，支持进度拖拽、倍速与循环播放，以及画面区域或时间段 Vibe 批注。",
  },
  audio: {
    name: "音频",
    category: "官方应用",
    attachableToAgent: true,
    vibeSupported: true,
    multiInstance: true,
    description:
      "通用音频波形播放器，支持波形进度跳转、倍速与循环播放，以及时间段 Vibe 批注。",
  },
};

export const APP_ORDER: BuiltinAppId[] = [
  "agent-chat",
  "files",
  "settings",
  "docs",
  "pdf",
  "slides",
  "sheets",
  "vector",
  "model-3d",
  "web",
  "editor",
  "images",
  "videos",
  "audio",
];
