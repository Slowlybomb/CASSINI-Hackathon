// Vite configuration for the SAOL dashboard.
//
// The scenario data lives with the Flutter app so both apps read the same files.
// The aliases below point at those folders; nothing is copied into web/.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const appAssets = fileURLToPath(new URL('../app/assets', import.meta.url));
const webRoot = fileURLToPath(new URL('.', import.meta.url));

// The SAOL API (server/). The dashboard calls /api on its own address, and Vite
// forwards those requests here. Set SAOL_API to use a server on another machine.
const apiTarget = process.env.SAOL_API ?? 'http://localhost:8787';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@scenario': `${appAssets}/scenarios/flood_demo`,
      '@mapstyles': `${appAssets}/map_styles`,
    },
  },
  server: {
    // Allow the dev server to read the shared app assets, and nothing else outside web/.
    fs: { allow: [webRoot, appAssets] },
    proxy: { '/api': apiTarget },
  },
  preview: {
    proxy: { '/api': apiTarget },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
