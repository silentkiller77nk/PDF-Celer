import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    VitePWA({
      registerType: "prompt",
      includeAssets: ["icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-512-maskable.png"],
      manifest: {
        name: "PDF Celer",
        short_name: "PDF Celer",
        description: "Lightweight offline PDF toolkit. Your files never leave your device.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#0F1115",
        theme_color: "#0F1115",
        icons: [
          {
            src: "icons/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "icons/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "icons/icon-512-maskable.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable"
          }
        ],
        file_handlers: [
          {
            action: "/",
            accept: {
              "application/pdf": [".pdf"]
            }
          }
        ]
      },
      workbox: {
        // Precache the shell plus every lazy screen/tool chunk so the whole app
        // works from a cold cache. Large third-party engines and fonts are left
        // to the runtimeCaching rule below so the install stays small.
        globPatterns: ["**/*.{html,js,mjs,css,woff2,ttf,txt,png,svg,webmanifest}"],
        globIgnores: [
          "**/pdf.worker*",
          "**/pdf-????????.js",
          "**/es-*.js",
          "**/fontkit*",
          "**/NotoSans*",
          "**/pako-*.js",
          "**/runtime-*.js"
        ],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/(pdf-|pdf\.worker|es-|fontkit|NotoSans|pako-|runtime-)/.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "pdf-celer-lazy-assets",
              expiration: {
                maxEntries: 30,
                maxAgeSeconds: 60 * 60 * 24 * 30
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ]
});
