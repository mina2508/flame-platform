import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The old local Express server (localhost:4000) has been removed. The live
  // backend is the Cloudflare Worker, so local `npm run dev` proxies /api and
  // /uploads straight to it. (You can still override via VITE_API_BASE_URL.)
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'https://flame-api.flamefunction.workers.dev', changeOrigin: true, secure: true },
      '/uploads': { target: 'https://flame-api.flamefunction.workers.dev', changeOrigin: true, secure: true },
    },
  },
});
