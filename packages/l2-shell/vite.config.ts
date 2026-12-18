import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: {
    conditions: ["crabui-src"],
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/crabui-fonts": {
        target: "http://127.0.0.1:19720",
        changeOrigin: false,
      },
      "/ws/bridge": {
        target: "ws://127.0.0.1:19720",
        ws: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
