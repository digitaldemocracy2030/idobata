import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // 管理画面は、開発でも本番でもホストの直下で配信する（本番は deploy/vision/nginx.conf の 8081）。
  // 配信するパスと食い違うと、JavaScript を読めず画面が真っ白になる
  base: "/",
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5175,
    host: "0.0.0.0",
    allowedHosts:
      process.env.VITE_ADMIN_FRONTEND_ALLOWED_HOSTS?.split(",") || [],
  },
});
