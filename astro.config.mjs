import { defineConfig } from "astro/config";
import optimizeImages from "./integrations/optimize-images.mjs";

export default defineConfig({
  site: "https://www.wujunchi.com",
  output: "static",
  // 鼠标悬停/触摸链接时预取页面，点击后几乎立即打开
  prefetch: { prefetchAll: true, defaultStrategy: "hover" },
  integrations: [optimizeImages()],
});
