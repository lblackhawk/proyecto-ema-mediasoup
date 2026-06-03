import { defineConfig } from 'vite';
export default defineConfig({
  root: 'public',
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: [
      'all',
      '.ngrok-free.dev',
      'pessimist-alienate-parmesan.ngrok-free.dev'
    ]
  }
});