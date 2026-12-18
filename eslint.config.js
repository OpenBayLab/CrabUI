import { builtinModules } from "node:module";
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

const NODE_BUILTINS = [
  ...builtinModules,
  ...builtinModules.map((mod) => `node:${mod}`),
];

const FS_MODULES = ["fs", "node:fs", "fs/promises", "node:fs/promises"];

const L1_MODULES = [
  "object-runtime",
  "tool-runtime",
  "app-runtime",
  "harness-runtime",
  "ssh-runtime",
  "server",
];

const OFFICIAL_APPS = [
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

const PARENT_EXTERNAL_TEST_DIR = ["..", "e2e"].join("/");

const E2E_BAN_PATTERN = {
  group: [
    "**/e2e",
    "**/e2e/**",
    PARENT_EXTERNAL_TEST_DIR,
    `${PARENT_EXTERNAL_TEST_DIR}/**`,
  ],
  message: "crabui/code/main 必须完全自包含，严禁引用外部闭源端到端测试目录。",
};

const L1_BASE_PATHS = [
  { name: "electron", message: "packages/l1 为纯 Node 内核，严禁依赖 electron。" },
  { name: "react", message: "packages/l1 禁止引用 react。" },
  { name: "react-dom", message: "packages/l1 禁止引用 react-dom。" },
  { name: "@crabui/l2-shell", message: "packages/l1 禁止引用 l2-shell。" },
  { name: "@crabui/host-electron", message: "packages/l1 禁止引用 host-electron。" },
  { name: "@crabui/sdk", message: "packages/l1 禁止引用 sdk。" },
  { name: "@crabui/ui", message: "packages/l1 禁止引用 ui。" },
];

const L1_FS_BAN_PATHS = FS_MODULES.map((name) => ({
  name,
  message: "仅 object-runtime 允许直接访问文件系统，请经 object-runtime/index.ts 调用。",
}));

const L1_BASE_GROUP_PATTERN = {
  group: [
    "@crabui/l2-shell/*",
    "@crabui/host-electron/*",
    "@crabui/sdk/*",
    "@crabui/ui/*",
    "**/l2-shell/**",
    "**/host-electron/**",
    "**/sdk/**",
    "**/ui/**",
    "**/builtin-apps/**",
  ],
  message: "packages/l1 禁止引用前端壳层、Electron 宿主、SDK、UI 或内置应用。",
};

function buildL1CrossModuleRegexPatterns(excludeModule) {
  return L1_MODULES.filter((mod) => mod !== excludeModule).map((mod) => ({
    regex: `(^|/)${mod}/(?!index(\\.(ts|js|mjs))?$).+`,
    message: `跨 L1 模块仅允许通过 ${mod}/index.ts 公开入口引用，禁止访问内部子文件。`,
  }));
}

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.dev_data/**",
      "**/.tmp/**",
      "assets/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,js,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: {
        ...globals.es2022,
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [E2E_BAN_PATTERN],
        },
      ],
    },
  },
  {
    files: ["scripts/**/*.{js,mjs}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ["packages/ui/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...NODE_BUILTINS.map((name) => ({
              name,
              message: "packages/ui 为纯无状态浏览器视觉原语包，禁止引用 Node 内置模块。",
            })),
            { name: "electron", message: "packages/ui 禁止引用 electron。" },
            { name: "ws", message: "packages/ui 禁止引用 ws。" },
            { name: "@crabui/shell-bridge", message: "packages/ui 禁止依赖 shell-bridge。" },
            { name: "@crabui/l1", message: "packages/ui 禁止依赖 l1。" },
            { name: "@crabui/l2-shell", message: "packages/ui 禁止依赖 l2-shell。" },
            { name: "@crabui/host-electron", message: "packages/ui 禁止依赖 host-electron。" },
            { name: "@crabui/sdk", message: "packages/ui 禁止依赖 sdk。" },
          ],
          patterns: [
            E2E_BAN_PATTERN,
            {
              group: [
                "node:*",
                "@crabui/shell-bridge/*",
                "@crabui/l1/*",
                "@crabui/l2-shell/*",
                "@crabui/host-electron/*",
                "@crabui/sdk/*",
                "**/shell-bridge/**",
                "**/l1/**",
                "**/l2-shell/**",
                "**/host-electron/**",
                "**/sdk/**",
                "**/builtin-apps/**",
              ],
              message: "packages/ui 严禁跨层依赖其他工作区包或内置应用。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/sdk/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...NODE_BUILTINS.map((name) => ({
              name,
              message: "packages/sdk 运行在浏览器 iframe 沙箱中，禁止引用 Node 内置模块。",
            })),
            { name: "electron", message: "packages/sdk 禁止引用 electron。" },
            { name: "ws", message: "packages/sdk 禁止引用 ws。" },
            { name: "react", message: "packages/sdk 必须保持框架无关，禁止依赖 react。" },
            { name: "react-dom", message: "packages/sdk 必须保持框架无关，禁止依赖 react-dom。" },
            { name: "@crabui/ui", message: "packages/sdk 禁止依赖 ui。" },
            { name: "@crabui/shell-bridge", message: "packages/sdk 禁止依赖 shell-bridge。" },
            { name: "@crabui/l1", message: "packages/sdk 禁止依赖 l1。" },
            { name: "@crabui/l2-shell", message: "packages/sdk 禁止依赖 l2-shell。" },
            { name: "@crabui/host-electron", message: "packages/sdk 禁止依赖 host-electron。" },
          ],
          patterns: [
            E2E_BAN_PATTERN,
            {
              group: [
                "node:*",
                "@crabui/*",
                "**/ui/**",
                "**/shell-bridge/**",
                "**/l1/**",
                "**/l2-shell/**",
                "**/host-electron/**",
                "**/builtin-apps/**",
              ],
              message: "packages/sdk 必须保持零跨包运行时依赖。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/shell-bridge/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...NODE_BUILTINS.map((name) => ({
              name,
              message: "packages/shell-bridge 必须保持零外部与零 Node 运行时依赖。",
            })),
            { name: "electron", message: "packages/shell-bridge 禁止引用 electron。" },
            { name: "ws", message: "packages/shell-bridge 禁止直接依赖 ws。" },
            { name: "react", message: "packages/shell-bridge 禁止依赖 react。" },
            { name: "react-dom", message: "packages/shell-bridge 禁止依赖 react-dom。" },
            { name: "@crabui/ui", message: "packages/shell-bridge 禁止依赖 ui。" },
            { name: "@crabui/l1", message: "packages/shell-bridge 禁止依赖 l1。" },
            { name: "@crabui/l2-shell", message: "packages/shell-bridge 禁止依赖 l2-shell。" },
            { name: "@crabui/host-electron", message: "packages/shell-bridge 禁止依赖 host-electron。" },
            { name: "@crabui/sdk", message: "packages/shell-bridge 禁止依赖 sdk。" },
          ],
          patterns: [
            E2E_BAN_PATTERN,
            {
              group: [
                "node:*",
                "@crabui/*",
                "**/ui/**",
                "**/l1/**",
                "**/l2-shell/**",
                "**/host-electron/**",
                "**/sdk/**",
                "**/builtin-apps/**",
              ],
              message: "packages/shell-bridge 必须保持零跨包运行时依赖。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/l1/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...L1_BASE_PATHS, ...L1_FS_BAN_PATHS],
          patterns: [
            E2E_BAN_PATTERN,
            L1_BASE_GROUP_PATTERN,
            ...buildL1CrossModuleRegexPatterns(null),
          ],
        },
      ],
    },
  },
  {
    files: ["packages/l1/src/object-runtime/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: L1_BASE_PATHS,
          patterns: [
            E2E_BAN_PATTERN,
            L1_BASE_GROUP_PATTERN,
            ...buildL1CrossModuleRegexPatterns("object-runtime"),
          ],
        },
      ],
    },
  },
  ...L1_MODULES.filter((mod) => mod !== "object-runtime").map((mod) => ({
    files: [`packages/l1/src/${mod}/**/*.{ts,tsx}`],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...L1_BASE_PATHS, ...L1_FS_BAN_PATHS],
          patterns: [
            E2E_BAN_PATTERN,
            L1_BASE_GROUP_PATTERN,
            ...buildL1CrossModuleRegexPatterns(mod),
          ],
        },
      ],
    },
  })),
  {
    files: ["packages/l2-shell/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...NODE_BUILTINS.map((name) => ({
              name,
              message: "packages/l2-shell 为纯浏览器环境，严禁引用 Node 内置模块。",
            })),
            { name: "electron", message: "packages/l2-shell 严禁引用 electron。" },
            { name: "ws", message: "packages/l2-shell 严禁引用 Node ws。" },
            { name: "chokidar", message: "packages/l2-shell 严禁引用 chokidar。" },
            { name: "@crabui/l1", message: "packages/l2-shell 严禁引用 l1。" },
            { name: "@crabui/host-electron", message: "packages/l2-shell 严禁引用 host-electron。" },
            { name: "@crabui/sdk", message: "packages/l2-shell 严禁引用 Crab App sdk。" },
          ],
          patterns: [
            E2E_BAN_PATTERN,
            {
              group: [
                "node:*",
                "@crabui/l1/*",
                "@crabui/host-electron/*",
                "@crabui/sdk/*",
                "**/packages/l1/**",
                "**/l1/src/**",
                "**/host-electron/**",
                "**/packages/sdk/**",
                "**/builtin-apps/**",
              ],
              message: "packages/l2-shell 工作区内仅允许依赖 @crabui/shell-bridge 与 @crabui/ui。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/host-electron/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "@crabui/l2-shell", message: "packages/host-electron 禁止引用 l2-shell 源码。" },
            { name: "@crabui/sdk", message: "packages/host-electron 禁止引用 sdk。" },
            { name: "@crabui/ui", message: "packages/host-electron 禁止引用 ui。" },
          ],
          patterns: [
            E2E_BAN_PATTERN,
            {
              group: [
                "@crabui/l1/*",
                "**/l1/src/**",
                "**/l2-shell/**",
                "**/sdk/**",
                "**/ui/**",
                "**/builtin-apps/**",
              ],
              message: "packages/host-electron 仅允许调用 @crabui/l1 顶层公开入口 bootstrapL1，禁止跨入子模块。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["builtin-apps/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...NODE_BUILTINS.map((name) => ({
              name,
              message: "builtin-apps 运行在浏览器沙箱中，严禁引用 Node 内置模块。",
            })),
            { name: "electron", message: "builtin-apps 严禁引用 electron。" },
            { name: "@crabui/l1", message: "builtin-apps 严禁引用 l1。" },
            { name: "@crabui/l2-shell", message: "builtin-apps 严禁引用 l2-shell。" },
            { name: "@crabui/shell-bridge", message: "builtin-apps 严禁引用 shell-bridge。" },
            { name: "@crabui/host-electron", message: "builtin-apps 严禁引用 host-electron。" },
          ],
          patterns: [
            E2E_BAN_PATTERN,
            {
              group: [
                "node:*",
                "@crabui/l1/*",
                "@crabui/l2-shell/*",
                "@crabui/shell-bridge/*",
                "@crabui/host-electron/*",
                "**/packages/l1/**",
                "**/packages/l2-shell/**",
                "**/packages/shell-bridge/**",
                "**/packages/host-electron/**",
              ],
              message: "builtin-apps 仅允许依赖 @crabui/sdk 与 @crabui/ui。",
            },
          ],
        },
      ],
    },
  },
  ...OFFICIAL_APPS.map((app) => ({
    files: [`builtin-apps/${app}/**/*.{ts,tsx}`],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...NODE_BUILTINS.map((name) => ({
              name,
              message: "builtin-apps 严禁引用 Node 内置模块。",
            })),
            { name: "electron", message: "builtin-apps 严禁引用 electron。" },
            { name: "@crabui/l1", message: "builtin-apps 严禁引用 l1。" },
            { name: "@crabui/l2-shell", message: "builtin-apps 严禁引用 l2-shell。" },
            { name: "@crabui/shell-bridge", message: "builtin-apps 严禁引用 shell-bridge。" },
            { name: "@crabui/host-electron", message: "builtin-apps 严禁引用 host-electron。" },
          ],
          patterns: [
            E2E_BAN_PATTERN,
            {
              group: [
                "node:*",
                "@crabui/l1/*",
                "@crabui/l2-shell/*",
                "@crabui/shell-bridge/*",
                "@crabui/host-electron/*",
                "**/packages/l1/**",
                "**/packages/l2-shell/**",
                "**/packages/shell-bridge/**",
                "**/packages/host-electron/**",
                ...OFFICIAL_APPS.filter((other) => other !== app).flatMap(
                  (other) => [`**/${other}`, `**/${other}/**`]
                ),
              ],
              message: `builtin-apps/${app} 必须独立构建，仅允许依赖 @crabui/sdk 与 @crabui/ui，禁止跨应用引用。`,
            },
          ],
        },
      ],
    },
  }))
);
