/**
 * The Even Hub manifest and the two builds (spec D1, D7): version 1.0.1, the four whitelisted origins, the permission
 * text, and the build wiring that puts the Worker origin into the package build only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STRIPE_CHECKOUT_ORIGIN, STRIPE_PORTAL_ORIGIN } from '../src/app/plan.ts';
import { ETHERFI_AUTHORIZE_URL, ETHERFI_RESOURCE } from '../src/sources/etherfi.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), 'utf8');
const WORKER = 'https://two-cents-backend.two-cents-backend.workers.dev';

interface Manifest {
  readonly package_id: string;
  readonly version: string;
  readonly entrypoint: string;
  readonly permissions: ReadonlyArray<{ readonly name: string; readonly desc: string; readonly whitelist?: readonly string[] }>;
}
const app = JSON.parse(read('app.json')) as Manifest;
const net = app.permissions.find((p) => p.name === 'network')!;

describe('app.json for 1.0.1', () => {
  it('is version 1.0.1 of the same package', () => {
    expect(app.version).toBe('1.0.1');
    expect(app.package_id).toBe('com.twocents.g2');
    expect(app.entrypoint).toBe('index.html');
  });

  it('whitelists exactly the Worker, ether.fi and the two Stripe origins, as bare https origins', () => {
    expect(net.whitelist).toEqual([WORKER, 'https://mcp.ether.fi', 'https://checkout.stripe.com', 'https://billing.stripe.com']);
    for (const o of net.whitelist!) {
      expect(o).toMatch(/^https:\/\/[a-z0-9.-]+$/);
      expect(new URL(o).origin).toBe(o);
    }
  });

  it('the network text is the agreed sentence and fits the 300-character limit', () => {
    expect(net.desc).toBe(
      'Talks to the Two Cents server for speech-to-text, AI answers and read-only balances of accounts you connect. Opens ether.fi sign-in and Stripe checkout only when you choose them. No accounts; the server keeps nothing beyond a 10-minute sign-in record.',
    );
    expect(net.desc.length).toBeLessThanOrEqual(300);
    for (const p of app.permissions) {
      expect(p.desc.length, p.name).toBeGreaterThanOrEqual(1);
      expect(p.desc.length, p.name).toBeLessThanOrEqual(300);
    }
  });

  it('every origin the client code names is in the whitelist (and the constants are full origins)', () => {
    const list = net.whitelist!;
    expect(list).toContain(STRIPE_CHECKOUT_ORIGIN);
    expect(list).toContain(STRIPE_PORTAL_ORIGIN);
    expect(list).toContain(new URL(ETHERFI_AUTHORIZE_URL).origin);
    expect(list).toContain(new URL(ETHERFI_RESOURCE).origin);
  });
});

describe('two builds from one code base', () => {
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  const config = read('vite.config.ts');

  it('the hosted build is unchanged and the package build has its own mode and folder', () => {
    expect(pkg.scripts.build).toBe('vite build');
    expect(pkg.scripts['build:ehpk']).toBe('vite build --mode ehpk --outDir dist-ehpk');
    expect(pkg.scripts['check:ehpk']).toBe('node scripts/checkEhpkBundle.mjs');
    expect(fs.existsSync(path.join(ROOT, 'scripts/checkEhpkBundle.mjs'))).toBe(true);
  });

  it('vite.config.ts defines the two constants from the mode: the Worker origin and "1" only in mode ehpk', () => {
    expect(config).toContain('export default defineConfig(({ mode }) => {');
    expect(config).toContain("const packaged = mode === 'ehpk';");
    expect(config).toContain(`const WORKER_ORIGIN = '${net.whitelist![0]}';`);
    expect(config).toContain("'import.meta.env.VITE_API_BASE': JSON.stringify(packaged ? WORKER_ORIGIN : ''),");
    expect(config).toContain("'import.meta.env.VITE_PACKAGED': JSON.stringify(packaged ? '1' : ''),");
    // The dev proxy and the test settings are still there.
    expect(config).toContain('...(proxyTarget ? { plugins: [explainProxyPlugin(proxyTarget)] } : {}),');
    expect(config).toContain("include: ['tests/**/*.test.ts'],");
    expect(config).toContain("outDir: 'dist',");
  });

  it('the constants are declared for TypeScript and come from the config, not from an env file', () => {
    const env = read('src/vite-env.d.ts');
    expect(env).toContain('readonly VITE_API_BASE?: string;');
    expect(env).toContain('readonly VITE_PACKAGED?: string;');
    expect(config).not.toMatch(/loadEnv|envDir|envPrefix/);
  });

  it('the package build folder and the Vite cache are ignored by git', () => {
    const ignore = fs.readFileSync(path.join(ROOT, '..', '.gitignore'), 'utf8').split(/\r?\n/);
    expect(ignore).toContain('dist/');
    expect(ignore).toContain('dist-ehpk/');
    expect(ignore).toContain('.vite/');
  });
});
