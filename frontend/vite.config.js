import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  server: { proxy: { '/api': 'http://localhost:8226' } },
  test: {
    include: ['test/**/*.test.js'],
    coverage: { include: ['src/lib/**/*.js'], reporter: ['text', 'json-summary'] }
  }
});
