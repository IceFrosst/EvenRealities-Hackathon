import { defineConfig } from 'vitest/config';
import { explainProxyPlugin } from './scripts/explainProxy.ts';

// Dev/preview-only mock-BFF proxy: off unless POCKETCAP_BFF_PROXY_TARGET is set (loopback only).
const proxyTarget = process.env.POCKETCAP_BFF_PROXY_TARGET;

/**
 * The Two Cents server. Only the Even Hub package build (`npm run build:ehpk`, mode `ehpk`) needs it: inside the Even
 * app the page is not served by the Worker, so its relative `/v1/...` URLs would reach nothing. It must equal the first
 * entry of the network whitelist in app.json (tests/ehpk.manifest.test.ts checks that).
 */
const WORKER_ORIGIN = 'https://two-cents-backend.two-cents-backend.workers.dev';

export default defineConfig(({ mode }) => {
  const packaged = mode === 'ehpk';
  return {
    base: './',
    // Build-time constants read only by src/app/runtime.ts. No `.env` file: the repository ignores `.env.*`.
    // Hosted build (and dev, and tests): same-origin relative URLs, exactly as before.
    define: {
      'import.meta.env.VITE_API_BASE': JSON.stringify(packaged ? WORKER_ORIGIN : ''),
      'import.meta.env.VITE_PACKAGED': JSON.stringify(packaged ? '1' : ''),
    },
    // The phone signs requests with ../backend/src/shared/connectors.mjs (the same module the Worker uses).
    server: { fs: { allow: ['..'] } },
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
  };
});
