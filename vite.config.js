import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 浏览器预览模式（非 Electron）下用于代理 Atlas Academy API
const API_PROXY = {
  '/atlas-cn': {
    target: 'https://api.atlasacademy.io',
    changeOrigin: true,
    rewrite: (p) => p.replace(/^\/atlas-cn/, ''),
  },
};

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: { proxy: API_PROXY },
  preview: { proxy: API_PROXY },
});
