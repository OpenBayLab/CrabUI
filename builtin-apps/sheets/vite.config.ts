import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react()],
  // fast-formula-parser 底层的 chevrotain 解析器依赖类名与规则函数名反射，压缩改名会导致运行期语法树初始化崩溃
  esbuild: {
    keepNames: true,
  },
  resolve: {
    // exceljs 默认 main 入口指向 Node stream/fs 实现，必须强制别名至预打包的纯浏览器构建产物
    alias: {
      exceljs: "exceljs/dist/exceljs.min.js",
    },
    conditions: ["crabui-src", "browser"],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
