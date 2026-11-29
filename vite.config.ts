import { defineConfig } from "vite";

// `base: "./"` keeps asset paths relative so the build works on GitHub Pages
// (served from /world-evolution/) or any static host.
export default defineConfig({
  base: "./",
  build: { sourcemap: true },
});
