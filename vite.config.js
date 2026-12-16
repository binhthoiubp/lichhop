import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isLocalSandbox = process.env.VITE_LOCAL_SANDBOX === 'true';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: isLocalSandbox
      ? {
          'firebase/app': path.resolve(__dirname, 'src/local-sandbox/mockApp.js'),
          'firebase/auth': path.resolve(__dirname, 'src/local-sandbox/mockAuth.js'),
          'firebase/firestore': path.resolve(__dirname, 'src/local-sandbox/mockFirestore.js'),
        }
      : {},
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
      '/_local_auth': { target: 'http://localhost:3000', changeOrigin: true },
      '/_local_db': { target: 'http://localhost:3000', changeOrigin: true },
      '/_local_drive': { target: 'http://localhost:3000', changeOrigin: true },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: isLocalSandbox
          ? undefined
          : {
              firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore'],
              docx: ['docxtemplater', 'pizzip', 'file-saver'],
              xlsx: ['xlsx'],
            },
      },
    },
  },
});
