import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Relative base: the same build runs on GitHub Pages (/ampy-studio/) and locally.
export default defineConfig({
  base: "./",
  plugins: [svelte()],
  build: { target: "es2020" },
  worker: { format: "es" },
});
