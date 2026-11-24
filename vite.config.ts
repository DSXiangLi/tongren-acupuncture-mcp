import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  define: {
    // 构建时间注入界面右下角，排查「加载的是不是最新前端」时不再手工维护字符串
    __BUILD_TAG__: JSON.stringify(
      new Date().toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" }).slice(0, 16),
    ),
  },
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: "server/dist",
    emptyOutDir: false,
    rollupOptions: {
      input: "mcp-app.html",
    },
  },
});
