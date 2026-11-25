import { defineConfig } from 'vitest/config';
import { explainProxyPlugin } from './scripts/explainProxy.ts';

// Dev/preview-only mock-BFF proxy: off unless POCKETCAP_BFF_PROXY_TARGET is set (loopback only).
const proxyTarget = process.env.POCKETCAP_BFF_PROXY_TARGET;

export default defineConfig({
  base: './',
  ...(proxyTarget ? { plugins: [explainProxyPlugin(proxyTarget)] } : {}),
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
