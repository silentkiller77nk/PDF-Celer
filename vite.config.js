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
        globPatterns: ["**/*.{html,js,css,woff2,png,svg,webmanifest}"],
        globIgnores: [
          "**/pdf-*.js",
          "**/pdf.worker*",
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
