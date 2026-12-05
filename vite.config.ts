import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';

// version shown in the menu, so it's easy to check the phone has the latest build
let sha = 'dev';
try {
  sha = execSync('git rev-parse --short HEAD').toString().trim();
} catch {
  /* not a git checkout */
}
const BUILD = `${sha} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// base './' so the build works from any GitHub Pages sub-path
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(BUILD) },
  build: { target: 'es2022' },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // registered in src/main.ts
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Just Try to Survive',
        short_name: 'Survive',
        description: 'Offline zombie survival sim — your squad tries to survive on its own.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0e1113',
        theme_color: '#0e1113',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache everything so the game runs in airplane mode
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}'],
        navigateFallback: 'index.html',
      },
    }),
  ],
});
