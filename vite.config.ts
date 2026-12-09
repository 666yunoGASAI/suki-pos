import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { syncApi } from './server/vitePlugin';

export default defineConfig({
  plugins: [
    react(),
    syncApi(),
    // The service worker caches the app itself, so it opens and works with no internet at all.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Suki POS',
        short_name: 'Suki POS',
        description: 'Offline-first point of sale for a sari-sari store',
        theme_color: '#1d5a3a',
        background_color: '#eef1ec',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
});
