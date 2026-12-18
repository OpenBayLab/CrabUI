import {
  isBuiltinAppId,
  type AppId,
  type BuiltinAppId,
  type FileVisualKind,
} from "../primitives/AppIconBadge";
import {
  APP_CATALOG_META,
  SYSTEM_WALLPAPERS,
  type LocaleId,
  type OpenSourceFontPreset,
  type WallpaperId,
} from "./presets";

const EN_APP_NAMES: Record<BuiltinAppId, string> = {
  "agent-chat": "Agent Chat",
  files: "Files",
  docs: "Docs",
  pdf: "PDF",
  slides: "Slides",
  sheets: "Sheets",
  vector: "Vector",
  "model-3d": "3D Model",
  web: "Web",
  editor: "Text",
  images: "Images",
  videos: "Videos",
  audio: "Audio",
  settings: "Settings",
};

const EN_APP_DESCRIPTIONS: Record<BuiltinAppId, string> = {
  "agent-chat":
    "Unified desktop session client connecting to underlying Harnesses with embedded right-pane artifact review.",
  files:
    "Built-in workspace directory and artifact browser supporting multi-window instances, cross-surface drag-and-drop, drag-to-chat-input, and right-pane embedding.",
  docs:
    "Read-only Word document viewer with continuous wheel paging, section outline navigation, and Vibe annotations on document blocks and selected text.",
  pdf:
    "Read-only PDF viewer with wheel page turning and text-highlight Vibe annotations across body text, figure labels, and captions.",
  slides:
    "Read-only 16:9 slide viewer with wheel page turning and single-click Vibe annotations on slide headers, cards, and speaker notes.",
  sheets:
    "Read-only multi-sheet table viewer with formula inspection and cell or row Vibe annotations.",
  vector:
    "Read-only Mermaid & SVG vector viewer with collapsible multi-level node tree, wheel zoom, and group or element Vibe annotations.",
  "model-3d":
    "Read-only .glb 3D asset review & technical-art diagnostic studio with live disk hot-reload, section cutaway, exploded view, Solo isolation, 5 diagnostic shadings (including Normals & Defects), 5 Harness inspection tools, and tri-granularity Vibe annotations.",
  web:
    "Preview local HTML in a sandbox. Pause the page, select a DOM element or draw a region. Tools support input simulation, error inspection and screenshots.",
  editor:
    "Markdown and source code editor with Raw, Split, and Preview modes plus text-selection Vibe annotations.",
  images:
    "Raster image viewer (PNG / JPG / WebP / GIF / BMP) with left thumbnail sidebar, wheel paging, zoom, rotation, and marquee-region Vibe annotations.",
  videos:
    "Video player supporting variable speed, loop playback, and Vibe annotations on video frames or timeline ranges.",
  audio:
    "Audio waveform player supporting variable speed, loop playback, and Vibe annotations on timeline ranges.",
  settings:
    "System control center for Light/Dark themes, standalone vector wallpapers, UI scaling, language, Harnesses, and apps.",
};

const EN_WALLPAPERS: Record<WallpaperId, { name: string; subtitle: string }> = {
  "00-starry-cosmos": {
    name: "Starry Cosmos",
    subtitle: "Calm deep-space starfield & platinum silver stardust",
  },
  "01-ceramic-flow": {
    name: "Platinum Ceramic",
    subtitle: "Micro-ceramic ribbon folds with coral glow",
  },
  "02-mist-ridges": {
    name: "Misty Ridges",
    subtitle: "Atmospheric mountain silhouettes & horizon haze",
  },
  "03-squircle-prism": {
    name: "Squircle Prism",
    subtitle: "Lamé superellipse wafers & caustic refraction",
  },
  "04-coral-dunes": {
    name: "Coral Dunes",
    subtitle: "Wind-sculpted dunes across warm & cool ridges",
  },
  "05-aurora-silk": {
    name: "Aurora Silk",
    subtitle: "Fluid aurora ribbons & diffused light field",
  },
};

const EN_FS_KIND_LABELS: Record<FileVisualKind, string> = {
  shortcut: "App Shortcut",
  folder: "Folder",
  word: "Word Document",
  pdf: "PDF Document",
  slide: "Slides (.pptx)",
  sheet: "Spreadsheet (.xlsx/.csv)",
  canvas: "Vector Graphic (.mmd/.svg)",
  model3d: "3D Model (.glb)",
  html: "Web Page (.html)",
  image: "Image Asset",
  video: "Video Media",
  audio: "Audio Track",
  code: "Source Code",
  doc: "Markdown Doc",
};

const ZH_FS_KIND_LABELS: Record<FileVisualKind, string> = {
  shortcut: "应用快捷方式",
  folder: "文件夹",
  word: "Word 文档",
  pdf: "PDF 文档",
  slide: "幻灯片 (.pptx)",
  sheet: "表格 (.xlsx/.csv)",
  canvas: "矢量图 (.mmd/.svg)",
  model3d: "3D 模型 (.glb)",
  html: "网页 (.html)",
  image: "图片资产",
  video: "视频媒体",
  audio: "音频文件",
  code: "代码源文件",
  doc: "Markdown 文稿",
};

const ZH_VIBE_KIND_LABELS: Record<string, string> = {
  text: "文本选区",
  "pdf-text": "PDF 划词选区",
  "image-region": "图像区域",
  "dom-element": "网页元素",
  "doc-block": "文档模块",
  "slide-element": "幻灯模块",
  "sheet-cell": "表格单元",
  "canvas-node": "画布节点",
  "mesh-part": "三维部件",
  "rig-joint": "骨骼关节",
  "anim-range": "动作帧区间",
  "video-frame": "视频画面",
  "video-range": "视频时间段",
  "audio-range": "音频时间段",
};

const EN_VIBE_KIND_LABELS: Record<string, string> = {
  text: "Text Selection",
  "pdf-text": "PDF Text",
  "image-region": "Image Region",
  "dom-element": "DOM Element",
  "doc-block": "Doc Section",
  "slide-element": "Slide Module",
  "sheet-cell": "Sheet Cell",
  "canvas-node": "Canvas Node",
  "mesh-part": "3D Mesh Part",
  "rig-joint": "Skeleton Joint",
  "anim-range": "Motion Clip Range",
  "video-frame": "Video Frame",
  "video-range": "Video Time Range",
  "audio-range": "Audio Time Range",
};

const ZH_VIBE_TIPS: Record<BuiltinAppId, { idle: string; active: string }> = {
  "agent-chat": { idle: "", active: "" },
  settings: { idle: "", active: "" },
  files: { idle: "", active: "" },
  docs: {
    idle: "点选段落、表格或划选文字发起批注",
    active: "已选定目标 · 点选其他处可切换",
  },
  pdf: {
    idle: "拖选正文、图内文字或图题发起批注",
    active: "已高亮选定文字 · 重新拖选可切换",
  },
  slides: {
    idle: "点选主标题、页面卡片或演讲备注发起批注",
    active: "已选定幻灯内容 · 点选其他处可切换",
  },
  sheets: {
    idle: "点选单元格或左侧行号发起批注",
    active: "已选定表格单元 · 点选其他处可切换",
  },
  vector: {
    idle: "点选矢量图元、子图分组或左侧节点树条目发起批注",
    active: "已选定分组或节点 · 点选其他处可切换",
  },
  "model-3d": {
    idle: "点选模型总成/部件（支持独显、剖切与爆炸态穿透点选）、骨骼关节，或在时间轴拖选动作区间发起批注",
    active: "已选定三维目标 · 重新点选或拖选可切换",
  },
  web: {
    idle: "已暂停 · 选择网页元素或框选区域",
    active: "已选择网页目标 · 点击可重新选择",
  },
  editor: {
    idle: "拖选任意文本片段发起批注",
    active: "已选定文本片段 · 重新拖选可切换",
  },
  images: {
    idle: "在画面上拖拽框选区域发起批注",
    active: "已框选区域 · 重新拖拽可切换",
  },
  videos: {
    idle: "在画面上点选/框选区域，或在时间轴上拖拽框选时间段发起批注",
    active: "已选定视频画面或时间段 · 重新框选可切换",
  },
  audio: {
    idle: "在音频波形时间轴上拖拽框选时间段发起批注",
    active: "已选定音频时间段 · 重新框选可切换",
  },
};

const EN_VIBE_TIPS: Record<BuiltinAppId, { idle: string; active: string }> = {
  "agent-chat": { idle: "", active: "" },
  settings: { idle: "", active: "" },
  files: { idle: "", active: "" },
  docs: {
    idle: "Click document block or select text to annotate",
    active: "Target selected · Click elsewhere to switch",
  },
  pdf: {
    idle: "Select body text, figure labels, or captions to annotate",
    active: "Text highlighted · Drag-select again to switch",
  },
  slides: {
    idle: "Click headline, slide card, or speaker notes to annotate",
    active: "Slide item selected · Click elsewhere to switch",
  },
  sheets: {
    idle: "Click any cell or row number to annotate",
    active: "Cell selected · Click another cell to switch",
  },
  vector: {
    idle: "Click vector element, subgraph group, or left tree node to annotate",
    active: "Group or node selected · Click another item to switch",
  },
  "model-3d": {
    idle: "Click assembly/part (supports Solo, Section Cut & Explode picking), bone joint, or drag timeline range to annotate",
    active: "3D target selected · Click or drag again to switch",
  },
  web: {
    idle: "Paused · Pick a DOM element or draw a region",
    active: "Web target selected · Select again to change",
  },
  editor: {
    idle: "Select any text passage to annotate",
    active: "Text selected · Select again to switch",
  },
  images: {
    idle: "Drag on image to select region",
    active: "Region selected · Drag again to switch",
  },
  videos: {
    idle: "Click/drag on video frame or drag across timeline to select a time range",
    active: "Video frame or time range selected · Drag again to switch",
  },
  audio: {
    idle: "Drag across the waveform timeline to select a time range",
    active: "Audio time range selected · Drag again to switch",
  },
};

export function getVibeKindLabel(kind: string, locale: LocaleId): string {
  const table = locale === "en-US" ? EN_VIBE_KIND_LABELS : ZH_VIBE_KIND_LABELS;
  return table[kind] ?? kind;
}

export function getVibeWindowTip(
  appId: AppId,
  hasSelection: boolean,
  locale: LocaleId,
  manifestTips?: {
    "zh-CN"?: { idle: string; active: string };
    "en-US"?: { idle: string; active: string };
  }
): string {
  const custom = manifestTips?.[locale] ?? manifestTips?.["zh-CN"];
  if (custom) {
    return hasSelection ? custom.active : custom.idle;
  }
  if (!isBuiltinAppId(appId)) {
    return locale === "en-US"
      ? hasSelection
        ? "Target selected · Select again to switch"
        : "Select target in Vibe Mode to annotate"
      : hasSelection
        ? "已选定目标 · 重新选择可切换"
        : "在 Vibe 模式下点选或框选目标发起批注";
  }
  const entry =
    locale === "en-US" ? EN_VIBE_TIPS[appId] : ZH_VIBE_TIPS[appId];
  return hasSelection ? entry.active : entry.idle;
}

export interface AppHelpEntry {
  title: string;
  body: string;
}

const ZH_APP_HELP_ENTRIES: Record<BuiltinAppId, AppHelpEntry[]> = {
  settings: [
    {
      title: "外观、缩放与字体",
      body: "支持浅色与深色双主题、独立矢量壁纸、90% ~ 150% 全局界面缩放，以及中英文切换与 6 套字体选择。",
    },
    {
      title: "Harness 管理、模型思考档位与斜杠指令注册",
      body: "在 Harness 目录中新增或选择 Harness 进入二级详情页，配置启用状态、默认项、各模型支持的思考档位、CLI 二进制名、原生会话动作模板及专属 /指令。",
    },
    {
      title: "应用管理、权限与单应用默认 Vibe 模式",
      body: "支持按「通知 / 网络 / 目录」平铺列表管理每款 Crab App 的按需授权，按需卸载重装官方应用，并可对支持 Vibe 模式的单个应用独立开启默认 Vibe 模式。",
    },
    {
      title: "数据根目录更改与自动迁移",
      body: "默认存储于 ~/.crabui_data/，可在「存储与数据」中更改路径并由 CrabUI 自动完成本地数据迁移。",
    },
  ],
  "agent-chat": [
    {
      title: "工作区分组与引擎指令",
      body: "会话按左侧工作区分组管理；新建会话顶栏可选择工作区与 Harness，已有会话顶栏支持一键打开当前工作区。",
    },
    {
      title: "右侧内嵌同屏审阅",
      body: "消息流交付物可直接点击在右侧内嵌打开，也可按住任意产物窗口标题栏敲击 Space 附加或弹出。",
    },
  ],
  files: [
    {
      title: "工作区沙箱目录边界",
      body: "仅限浏览各工作区根目录及其子目录，工具栏可新建托管工作区或挂载宿主机已有目录。",
    },
    {
      title: "跨区拖拽与桌面快捷方式",
      body: "支持与系统桌面双向互拖移动文件或拖入子文件夹；右键左侧工作区可添加桌面快捷方式。",
    },
  ],
  docs: [
    {
      title: "连续页面滚动与缩放",
      body: "支持鼠标滚轮连续跨页阅读、左侧章节快速定位及 75% ~ 135% 页面缩放。",
    },
  ],
  pdf: [
    {
      title: "论文连续翻页与页码定位",
      body: "支持鼠标滚轮连续滚动翻页、左侧页码卡片快速跳转及多档页面缩放。",
    },
  ],
  slides: [
    {
      title: "段落式滚轮翻页与缩略图",
      body: "鼠标滚轮每滚动一段翻动一页幻灯片，同时支持方向键翻页与左侧 16:9 缩略图跳转。",
    },
  ],
  sheets: [
    {
      title: "多工作表切换与公式检视",
      body: "底部标签可切换不同工作表，选中单元格时顶部公式栏实时显示原始计算公式。",
    },
  ],
  vector: [
    {
      title: "多级可折叠节点树与画布漫游",
      body: "左侧栏按 Mermaid subgraph 与 SVG <g> 图层组呈现多级可折叠树；画布支持拖拽平移、滚轮缩放与一键复位。",
    },
  ],
  "model-3d": [
    {
      title: "透视/正交视图、剖切横截面、爆炸与五档诊断着色",
      body: "顶栏支持透视视图、正交视图与四视图切换，提供五档诊断着色及「剖切」「爆炸」「骨骼透视」开关，支持滚轮缩放与视图归位；左侧节点树支持部件显隐与独显，磁盘 .glb 更新后自动热重载。",
    },
    {
      title: "多倍速动作上拉选择与三粒度 Vibe 批注",
      body: "底栏动画选择器与 0.5x~2.0x 倍速上拉菜单支持逐帧精审循环动作；开启 Vibe 模式后，即使在剖切、爆炸或独显状态下，仍可直接点选内部部件（mesh-part）、骨骼关节（rig-joint）或拖选帧区间（anim-range）发起批注。",
    },
  ],
  web: [
    {
      title: "引擎无关 HTML 与三维交互试玩",
      body: "在禁网沙箱中自适应铺满视口运行交互网页，顶栏支持热重载与静音。",
    },
    {
      title: "暂停与网页批注",
      body: "手动暂停或开启 Vibe 可定格动画与媒体。在画面或左侧节点树选择 DOM 元素，或切换至框选区域。退出 Vibe 后保留手动暂停。",
    },
  ],
  editor: [
    {
      title: "三视图切换与自动换行",
      body: "顶部工具栏支持原始编辑、左右分栏对照与渲染预览三种视图模式，并可切换自动换行。",
    },
  ],
  images: [
    {
      title: "缩略图翻页与几何变换",
      body: "支持左侧缩略图切换、滚轮翻页、无级缩放、1:1 复位与顺时针 90° 旋转。",
    },
  ],
  videos: [
    {
      title: "时间轴与多档倍速播控",
      body: "支持播放暂停、进度条拖拽跳转、0.5x ~ 2.0x 倍速切换与循环播放。",
    },
  ],
  audio: [
    {
      title: "波形包络跳转与变速循环",
      body: "点击波形包络轴任意位置即可跳转播放进度，支持多档倍速切换与循环播放。",
    },
  ],
};

const EN_APP_HELP_ENTRIES: Record<BuiltinAppId, AppHelpEntry[]> = {
  settings: [
    {
      title: "Appearance, Scaling & Fonts",
      body: "Switch Light/Dark themes, vector wallpapers, 90% to 150% UI scaling, zh/en language, and 6 font choices.",
    },
    {
      title: "Harness Management, Model Efforts & Slash Registry",
      body: "Browse or add Harnesses in the directory and open each detail page to configure defaults, per-model thinking efforts, CLI binaries, native session command templates, and custom / slash commands.",
    },
    {
      title: "App Management, Permissions & Per-App Default Vibe",
      body: "Configure per-app Notification, Network, and Directory permissions in a flat list, uninstall/reinstall official apps, and toggle Default Vibe Mode.",
    },
    {
      title: "Data Root & Auto-Migration",
      body: "Defaults to ~/.crabui_data/; change location in Storage & Data and CrabUI automatically migrates all local data.",
    },
  ],
  "agent-chat": [
    {
      title: "Workspace Groups & Slash CLI",
      body: "Sessions are grouped by workspace; choose workspace and Harness in the new-session header.",
    },
    {
      title: "Embedded Right-Pane Review",
      body: "Open delivered artifacts inline on the right, or hold any artifact window titlebar and press Space to attach or pop out.",
    },
  ],
  files: [
    {
      title: "Scoped Workspace Sandbox",
      body: "Browsing is strictly scoped to workspace roots and subfolders; create or mount workspaces from the toolbar.",
    },
  ],
  docs: [
    {
      title: "Continuous Scroll & Zoom",
      body: "Scroll continuously across pages, jump via the left section list, and zoom between 75% and 135%.",
    },
  ],
  pdf: [
    {
      title: "Continuous Paper Paging",
      body: "Scroll continuously across pages, jump via left page cards, and adjust page zoom from the toolbar.",
    },
  ],
  slides: [
    {
      title: "Discrete Wheel Slide Paging",
      body: "Each mouse wheel notch flips one slide; also supports arrow keys and left 16:9 slide thumbnails.",
    },
  ],
  sheets: [
    {
      title: "Multi-Sheet & Formula Bar",
      body: "Switch worksheets via bottom tabs and inspect raw cell formulas live in the top formula bar.",
    },
  ],
  vector: [
    {
      title: "Collapsible Node Tree & Canvas Pan/Zoom",
      body: "Inspect nested Mermaid subgraphs and SVG <g> layer groups in the collapsible tree.",
    },
  ],
  "model-3d": [
    {
      title: "Perspective/Orthographic Views, Section Cut & Explode",
      body: "Switch among Perspective, Orthographic, and Quad views, 5 diagnostic shadings, and Section Cut, Explode, or Bone X-Ray toggles with mouse-wheel zoom, Reset View, and automatic disk hot-reload.",
    },
    {
      title: "0.5x–2.0x Drop-Up Speed & Occlusion-Free Vibe Notes",
      body: "Scrub looping clips with the 0.5x–2.0x speed drop-up menu; in Vibe Mode, pick exposed internal parts inside sliced, exploded, or Solo views (mesh-part), click bone joints (rig-joint), or drag timeline intervals (anim-range).",
    },
  ],
  web: [
    {
      title: "Engine-Agnostic HTML & 3D Interactive Stage",
      body: "Runs interactive apps adaptively inside a network-locked sandbox with reload and mute controls.",
    },
    {
      title: "Pause and annotate",
      body: "Pause manually or enter Vibe to freeze animation and media. Pick an element on the page or in the DOM tree, or draw a region. Manual pause persists after leaving Vibe.",
    },
  ],
  editor: [
    {
      title: "Raw, Split & Preview Views",
      body: "Switch smoothly between Raw editor, side-by-side Split, and rendered Preview, plus toggle word wrap.",
    },
  ],
  images: [
    {
      title: "Gallery Paging & Transform",
      body: "Flip images via left thumbnails or wheel, zoom, reset 1:1, and rotate 90° clockwise.",
    },
  ],
  videos: [
    {
      title: "Timeline & Variable Speed",
      body: "Play/pause, scrub the timeline, switch playback speed from 0.5x to 2.0x, and toggle loop playback.",
    },
  ],
  audio: [
    {
      title: "Waveform Envelope Playback",
      body: "Click anywhere along the audio waveform envelope to seek, adjust playback speed, or loop.",
    },
  ],
};

export function getAppName(appId: AppId, locale: LocaleId): string {
  if (!isBuiltinAppId(appId)) return appId;
  return locale === "en-US" ? EN_APP_NAMES[appId] : APP_CATALOG_META[appId].name;
}

export function getAppCategory(appId: AppId, locale: LocaleId): string {
  if (!isBuiltinAppId(appId)) {
    return locale === "en-US" ? "Third-Party App" : "第三方应用";
  }
  const cat = APP_CATALOG_META[appId].category;
  if (locale === "zh-CN") return cat;
  return cat === "系统核心" ? "System Core" : "Official App";
}

export function getAppDescription(appId: AppId, locale: LocaleId): string {
  if (!isBuiltinAppId(appId)) return "";
  return locale === "en-US"
    ? EN_APP_DESCRIPTIONS[appId]
    : APP_CATALOG_META[appId].description;
}

export function getFontPresetName(
  preset: OpenSourceFontPreset,
  locale: LocaleId
): string {
  return locale === "en-US" ? preset.enName : preset.name;
}

export function getWallpaperText(
  id: WallpaperId,
  locale: LocaleId
): { name: string; subtitle: string } {
  if (locale === "en-US") return EN_WALLPAPERS[id];
  const found =
    SYSTEM_WALLPAPERS.find((w) => w.id === id) ?? SYSTEM_WALLPAPERS[0];
  return { name: found.name, subtitle: found.subtitle };
}

export function getFsKindLabel(kind: FileVisualKind, locale: LocaleId): string {
  return locale === "en-US" ? EN_FS_KIND_LABELS[kind] : ZH_FS_KIND_LABELS[kind];
}

export function getFsItemDisplayName(
  item: {
    displayName: string;
    visualKind: FileVisualKind;
    crablink?: {
      kind: "app" | "workspace";
      target_id: string;
      custom_named?: boolean;
    };
  },
  locale: LocaleId,
  resolveAppTitle?: (appId: AppId, locale: LocaleId) => string
): string {
  if (item.crablink?.kind === "app" && !item.crablink.custom_named) {
    if (resolveAppTitle) {
      return resolveAppTitle(item.crablink.target_id as AppId, locale);
    }
    if (item.crablink.target_id in APP_CATALOG_META) {
      return getAppName(item.crablink.target_id as AppId, locale);
    }
  }
  return item.displayName;
}

export function formatBytesLabel(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`;
  }
  if (sizeBytes < 1024 * 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(sizeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatModifiedTimeLabel(
  mtimeMs: number,
  locale: LocaleId
): string {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) {
    return locale === "en-US" ? "Just now" : "刚刚";
  }
  const d = new Date(mtimeMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function getAppHelpEntries(
  appId: AppId,
  locale: LocaleId
): AppHelpEntry[] {
  if (!isBuiltinAppId(appId)) return [];
  return locale === "en-US"
    ? EN_APP_HELP_ENTRIES[appId]
    : ZH_APP_HELP_ENTRIES[appId];
}

export type StandardReasoningEffortId =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export interface ReasoningLevelPreset {
  id: StandardReasoningEffortId;
  label: string;
  fullLabel: string;
  description: string;
}

export const REASONING_LEVEL_PRESETS: ReasoningLevelPreset[] = [
  {
    id: "off",
    label: "关闭",
    fullLabel: "思考：关闭",
    description: "不启用额外推理，直接输出响应",
  },
  {
    id: "minimal",
    label: "极低",
    fullLabel: "思考：极低",
    description: "最小推理预算，极速返回结果",
  },
  {
    id: "low",
    label: "低",
    fullLabel: "思考：低",
    description: "低延迟快速响应",
  },
  {
    id: "medium",
    label: "中",
    fullLabel: "思考：中",
    description: "速度与推理深度均衡",
  },
  {
    id: "high",
    label: "高",
    fullLabel: "思考：高",
    description: "多步深度推理与代码校验",
  },
  {
    id: "xhigh",
    label: "超高",
    fullLabel: "思考：超高",
    description: "高预算长链推理与边界核验",
  },
  {
    id: "max",
    label: "极高",
    fullLabel: "思考：极高",
    description: "复杂架构穷尽推演",
  },
];

const STANDARD_EFFORT_ORDER = new Map<string, number>(
  REASONING_LEVEL_PRESETS.map((preset, index) => [preset.id, index])
);

export function sanitizeEffortToken(raw: string): string {
  const trimmed = raw.trim();
  return /^[A-Za-z0-9._:-]{1,48}$/.test(trimmed) ? trimmed : "";
}

export function normalizeModelEffortsList(efforts: readonly string[]): string[] {
  const seen = new Set<string>();
  const presets: string[] = [];
  const customs: string[] = [];
  for (const raw of efforts) {
    const token = sanitizeEffortToken(raw);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    if (STANDARD_EFFORT_ORDER.has(token)) {
      presets.push(token);
    } else {
      customs.push(token);
    }
  }
  presets.sort(
    (a, b) =>
      (STANDARD_EFFORT_ORDER.get(a) ?? 0) - (STANDARD_EFFORT_ORDER.get(b) ?? 0)
  );
  return [...presets, ...customs];
}

export function harnessTemplatesUseEffort(cliMappings?: {
  sendMessage?: string;
  setReasoningEffort?: string;
}): boolean {
  if (!cliMappings) return false;
  return Boolean(
    cliMappings.sendMessage?.includes("{effort}") ||
      cliMappings.setReasoningEffort?.includes("{effort}")
  );
}

export function resolveConfiguredModelEfforts(
  model: { efforts?: readonly string[] } | undefined
): string[] {
  return normalizeModelEffortsList(model?.efforts ?? []);
}

export function resolveEffectiveModelEfforts(
  model: { efforts?: readonly string[] } | undefined,
  harness?: {
    id?: string;
    binary?: string;
    cli_mappings?: { sendMessage?: string; setReasoningEffort?: string };
    cliMappings?: { sendMessage?: string; setReasoningEffort?: string };
  }
): string[] {
  const mappings = harness?.cli_mappings ?? harness?.cliMappings;
  if (!harnessTemplatesUseEffort(mappings)) {
    return [];
  }
  return resolveConfiguredModelEfforts(model);
}

export function pickPreferredEffort(
  efforts: readonly string[],
  currentEffort?: string
): string {
  if (efforts.length === 0) return "";
  if (currentEffort && efforts.includes(currentEffort)) {
    return currentEffort;
  }
  if (efforts.includes("high")) return "high";
  if (efforts.includes("medium")) return "medium";
  const nonOff = efforts.filter((e) => e !== "off");
  return nonOff.length > 0 ? nonOff[nonOff.length - 1] : efforts[0];
}

const EN_HARNESS_DESCRIPTIONS: Record<string, string> = {};

const EN_SLASH_COMMANDS: Record<
  string,
  { label: string; description: string }
> = {
  "cmd-codex-plan": {
    label: "Plan Mode",
    description: "Draft structured implementation plan before modifying files",
  },
  "cmd-codex-ask": {
    label: "Ask Mode",
    description: "Read-only codebase retrieval & analysis without file writes",
  },
  "cmd-codex-review": {
    label: "Code Diff Review",
    description: "Scan uncommitted workspace diffs and list potential bugs",
  },
  "cmd-codex-compact": {
    label: "Compact Context",
    description: "Archive early tool outputs while preserving key decisions",
  },
  "cmd-codex-diff": {
    label: "Workspace Diff",
    description: "Inspect uncommitted Git modifications and untracked files",
  },
  "cmd-cc-plan": {
    label: "Plan Mode",
    description: "Research codebase and propose stepwise plan without edits",
  },
  "cmd-cc-review": {
    label: "Code Diff Review",
    description: "Review active branch or workspace changes for potential risks",
  },
  "cmd-cc-compact": {
    label: "Compact History",
    description: "Distill long multi-turn context to free up token window",
  },
  "cmd-cc-doctor": {
    label: "CLI Environment Check",
    description: "Diagnose local binary, auth token, and workspace permissions",
  },
  "cmd-cc-init": {
    label: "Init Project Guide",
    description: "Inspect repository layout and initialize CLAUDE.md conventions",
  },
  "cmd-agy-plan": {
    label: "Stepwise Plan",
    description: "Align architecture design and checklist before execution",
  },
  "cmd-agy-boost": {
    label: "Multi-Angle Deep Boost",
    description: "Enable strategic planning, cross-checks, and verification",
  },
  "cmd-agy-goal": {
    label: "Autonomous Goal Loop",
    description: "Drive long-running engineering tasks until all checks pass",
  },
  "cmd-agy-grill": {
    label: "Interactive Plan Grill",
    description: "Align architecture trade-offs through structured Q&A",
  },
  "cmd-agy-compact": {
    label: "Compact Context",
    description: "Summarize long conversation history to free context capacity",
  },
  "cmd-oc-plan": {
    label: "Plan Mode",
    description: "Analyze project topology and draft phased refactor roadmap",
  },
  "cmd-oc-ask": {
    label: "Ask Mode",
    description: "Read-only code search and technical Q&A on active workspace",
  },
  "cmd-oc-init": {
    label: "Init Project Index",
    description: "Scan repository structure and generate AGENTS.md guidance",
  },
  "cmd-oc-compact": {
    label: "Compact Context",
    description: "Distill conversation history to reduce inference overhead",
  },
  "cmd-oc-share": {
    label: "Export Session Snapshot",
    description: "Export session transcript snapshot for team review",
  },
  "cmd-oc-undo": {
    label: "Undo Last File Edit",
    description: "Revert workspace file changes from the previous tool turn",
  },
  "cmd-pi-compact": {
    label: "Compact Context",
    description: "Compact session history with optional focus instructions",
  },
  "cmd-pi-tree": {
    label: "Session Tree Navigator",
    description: "Browse branching conversation tree and fork from any node",
  },
  "cmd-pi-session": {
    label: "Session Stats",
    description: "Inspect active session file path, message count, and token usage",
  },
  "cmd-dsh-goal": {
    label: "Autonomous Goal Loop",
    description: "Continuously execute coding, testing, and verification toward goal",
  },
  "cmd-dsh-compact": {
    label: "Compact Context",
    description: "Summarize reasoning trajectory and tool outputs to save tokens",
  },
  "cmd-openclaw-status": {
    label: "Runtime Status",
    description: "Show active agent, model route, token utilization, and health",
  },
  "cmd-openclaw-compact": {
    label: "Compact Context",
    description: "Fold older turns into a structured checkpoint while keeping recent context",
  },
  "cmd-openclaw-new": {
    label: "Start Fresh Session",
    description: "Start a clean conversation context while preserving archived transcripts",
  },
  "cmd-openclaw-think": {
    label: "Thinking Budget",
    description: "Adjust reasoning depth and thinking token budget for the session",
  },
  "cmd-hermes-goal": {
    label: "Goal Tracking",
    description: "Manage ongoing goals, acceptance criteria, and execution progress",
  },
  "cmd-hermes-new": {
    label: "New Session",
    description: "Start a fresh pre-titled session with clean context",
  },
  "cmd-hermes-sessions": {
    label: "Browse Sessions",
    description: "Browse historical conversation sessions stored in local state",
  },
  "cmd-hermes-retry": {
    label: "Retry Last Turn",
    description: "Resend the previous user message against current context",
  },
  "cmd-hermes-undo": {
    label: "Undo Last Turn",
    description: "Roll back the previous conversation turn to refine the prompt",
  },
};

export function getHarnessDescription(
  id: string,
  fallback: string,
  locale: LocaleId
): string {
  if (locale === "zh-CN") return fallback;
  return EN_HARNESS_DESCRIPTIONS[id] ?? fallback;
}

export function getSlashCommandText(
  cmd: { id: string; label: string; description: string },
  locale: LocaleId
): { label: string; description: string } {
  if (locale === "zh-CN") {
    return { label: cmd.label, description: cmd.description };
  }
  return (
    EN_SLASH_COMMANDS[cmd.id] ?? {
      label: cmd.label,
      description: cmd.description,
    }
  );
}

export function getReasoningText(
  level: ReasoningLevelPreset,
  locale: LocaleId
): { label: string; fullLabel: string; description: string } {
  if (locale === "zh-CN") {
    return {
      label: level.label,
      fullLabel: level.fullLabel,
      description: level.description,
    };
  }
  switch (level.id) {
    case "off":
      return {
        label: "Off",
        fullLabel: "Effort: Off",
        description: "Disable extra thinking and reply directly",
      };
    case "minimal":
      return {
        label: "Min",
        fullLabel: "Effort: Minimal",
        description: "Minimal thinking budget for ultra-fast replies",
      };
    case "low":
      return {
        label: "Low",
        fullLabel: "Effort: Low",
        description: "Low-latency fast response",
      };
    case "medium":
      return {
        label: "Med",
        fullLabel: "Effort: Medium",
        description: "Balanced speed & reasoning depth",
      };
    case "high":
      return {
        label: "High",
        fullLabel: "Effort: High",
        description: "Multi-step reasoning & code verification",
      };
    case "xhigh":
      return {
        label: "X-High",
        fullLabel: "Effort: Extra High",
        description: "Extended reasoning budget & edge-case checks",
      };
    default:
      return {
        label: "Max",
        fullLabel: "Effort: Max",
        description: "Exhaustive architectural deduction",
      };
  }
}

export function resolveReasoningEffortDisplay(
  effortId: string,
  locale: LocaleId
): {
  id: string;
  label: string;
  fullLabel: string;
  description: string;
  badgeLabel: string;
} {
  const preset = REASONING_LEVEL_PRESETS.find((item) => item.id === effortId);
  if (preset) {
    const text = getReasoningText(preset, locale);
    return {
      id: preset.id,
      ...text,
      badgeLabel:
        locale === "en-US" ? `${text.label} Effort` : `${text.label}思考`,
    };
  }
  const clean = effortId.trim();
  if (locale === "en-US") {
    return {
      id: clean,
      label: clean,
      fullLabel: `Effort: ${clean}`,
      description: `Custom CLI effort token: ${clean}`,
      badgeLabel: `Effort ${clean}`,
    };
  }
  return {
    id: clean,
    label: clean,
    fullLabel: `思考：${clean}`,
    description: `自定义 CLI 思考参数：${clean}`,
    badgeLabel: `思考 ${clean}`,
  };
}

export function formatShortClockOrRelative(
  isoOrLabel: string,
  locale: LocaleId
): string {
  if (!isoOrLabel) {
    return locale === "en-US" ? "Just now" : "刚刚";
  }
  const parsedMs = Date.parse(isoOrLabel);
  if (Number.isNaN(parsedMs)) {
    return isoOrLabel;
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - parsedMs) / 1000));
  if (diffSec < 45) {
    return locale === "en-US" ? "Just now" : "刚刚";
  }
  const d = new Date(parsedMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `${hh}:${mm}`;
  }
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${month}-${day} ${hh}:${mm}`;
}
