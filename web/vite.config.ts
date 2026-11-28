import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5177,
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:4477', ws: true },
      '/api': 'http://127.0.0.1:4477',
      '/pair': 'http://127.0.0.1:4477',
    },
  },
});
