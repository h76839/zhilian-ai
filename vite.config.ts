import { cpSync, readFileSync } from 'node:fs'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// 保留 PDF.js 要求的原始文件名，本地提供中文映射、标准字体和图像解码资源。
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync('node_modules/pdfjs-dist/' + dir, 'public/pdfjs/' + dir, { recursive: true, force: true })
}

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), tailwindcss(), VitePWA({
    registerType: 'autoUpdate',
    injectRegister: false,
    manifest: {
      name: '知练 AI', short_name: '知练AI', lang: 'zh-CN',
      description: '在本地管理题库、练习与复习错题',
      theme_color: '#008968', background_color: '#f5f8f7',
      display: 'standalone', start_url: '/', scope: '/',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    workbox: {
      maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
      globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff,woff2,ttf,wasm,bcmap,pfb,icc}'],
      navigateFallback: '/index.html',
      cleanupOutdatedCaches: true,
      clientsClaim: true, skipWaiting: true,
    },
  })],
  preview: mode === 'lan' ? {
    https: { key: readFileSync('.local/tls/lan-key.pem'), cert: readFileSync('.local/tls/lan.pem') },
  } : {},
  optimizeDeps: { include: ['pdfjs-dist', 'xlsx', 'mammoth'] },
  server: {
    strictPort: true,
    watch: { ignored: ['**/.local/**'] },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.local/**'] },
  },
}))
