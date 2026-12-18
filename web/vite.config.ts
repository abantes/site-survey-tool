import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './', // 可部署在任何子路徑（例如 GitHub Pages）
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,geojson}'],
        navigateFallbackDenylist: [/stage0/, /upload-test/],
      },
      manifest: {
        name: '污水管線現勘圖台',
        short_name: '現勘圖台',
        lang: 'zh-Hant',
        display: 'standalone',
        start_url: './',
        background_color: '#ffffff',
        theme_color: '#1565c0',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
});
