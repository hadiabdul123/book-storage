import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { cp, stat } from "node:fs/promises";


export default defineConfig({
  publicDir: ".local/affine-public",
  base: process.env.VITE_BASE_PATH || "/",
  // Scan the app, excluding HTML in local backups and browser-test artifacts.
  optimizeDeps: { entries: ["index.html"] },
  worker: { format: "es" },
  server: {
    watch: {
      ignored: [
        "**/.local/**",
        "**/test-results/**",
        "**/playwright-report/**",
      ],
    },
  },
  plugins: [
    { name: "leafmark-notebook-public", async configResolved() {
      await cp("public", ".local/affine-public", {
        recursive: true,
        filter: async (source, target) => {
          if (source.endsWith("affine-trial")) return false;
          const from = await stat(source);
          if (from.isDirectory()) return true;
          const to = await stat(target).catch(() => null);
          return !to || from.size !== to.size || from.mtimeMs > to.mtimeMs;
        },
      });
    } },
    react(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["icon.svg", "licenses/page-flip.txt"],
      manifest: {
        name: "Leafmark — your reading space",
        short_name: "Leafmark",
        description: "Your books, notes, and place in every story.",
        theme_color: "#315c86",
        background_color: "#f5f7fa",
        display: "standalone",
        start_url: "./",
        scope: "./",
        icons: [
          {
            src: "icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any",
          },
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          {
            src: "icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        // PDF.js uses an ES-module worker plus PFB/TTF fallback fonts. These
        // must be available before a reader is reopened without networking.
        globPatterns: [
          "**/*.{js,mjs,css,html,svg,png,woff,woff2,ttf,pfb,wasm,bcmap,bin}",
          "dictionary/*.json",
          "ocr/*.gz",
          "ocr/*.txt",
        ],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        globIgnores: ["**/ort-wasm-*", "affine-trial/**"],
        navigateFallback: "index.html",
        navigateFallbackDenylist: [/\/affine-trial\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [{
          urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) => sameOrigin && url.pathname.includes("/affine-trial/"),
          handler: "CacheFirst" as const,
          options: { cacheName: "leafmark-affine-v0274-7", cacheableResponse: { statuses: [200] } },
        }, {
          // Keep the optional narration runtime out of the core offline install.
          urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/npm\/@huggingface\/transformers@3\.8\.1\/dist\/ort-wasm-/,
          handler: "CacheFirst",
          options: { cacheName: "leafmark-narration-runtime-v1", cacheableResponse: { statuses: [200] } },
        }, {
          urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/assets\/ort-wasm-/.test(url.pathname),
          handler: "CacheFirst",
          options: { cacheName: "leafmark-narration-runtime-v1", cacheableResponse: { statuses: [200] } },
        }],
      },
    }),
  ],
  build: { target: "es2022" },
});
