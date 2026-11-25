import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { createHarnessPtt, refreshGuidance } from '../src/harnessPtt.ts';
const key = { source: 'keyboard', id: 'Space' } as const;
const pointer = { source: 'pointer', id: 1 } as const;
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function deferred<T>() { let resolve!: (v: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { resolve, promise }; }
function setup(start = vi.fn(async () => true), stop = vi.fn(async () => {})) {
  const frame = vi.fn(); const pressed = vi.fn();
  return { ptt: createHarnessPtt({ start, stop, frame, pressed }), start, stop, frame };
}
describe('synthetic browser hold ownership (fake controller, not hardware)', () => {
  it('unowned blur/release never stops an external capture', async () => {
    const s = setup(); s.ptt.release(); s.ptt.keyboardBlur(); await tick(); expect(s.stop).not.toHaveBeenCalled();
  });
  it.each([false, 'reject'])('does not stop failed start %s', async result => {
    const s = setup(vi.fn(async () => { if (result === 'reject') throw Error(); return false; }));
    s.ptt.press(key); s.ptt.release(key); await tick(); expect(s.stop).not.toHaveBeenCalled(); expect(s.frame).not.toHaveBeenCalled();
  });
  it('serializes delayed start and drain, ignores busy presses, emits 3200 bytes per completed hold', async () => {
    const start = deferred<boolean>(); const stop = deferred<void>();
    const s = setup(vi.fn(() => start.promise), vi.fn(() => stop.promise));
    s.ptt.press(key); s.ptt.release(key); s.ptt.press(pointer);
    expect(s.start).toHaveBeenCalledTimes(1); expect(s.stop).not.toHaveBeenCalled();
    start.resolve(true); await tick(); expect(s.frame).toHaveBeenCalledTimes(1); expect(s.stop).toHaveBeenCalledTimes(1);
    s.ptt.release(); s.ptt.press(pointer); expect(s.start).toHaveBeenCalledTimes(1);
    stop.resolve(); await tick(); expect(s.start).toHaveBeenCalledTimes(1);
    s.ptt.press(pointer); await tick(); s.ptt.release(pointer); await tick();
    expect(s.frame.mock.calls.length * 3200).toBe(6400); expect(s.stop).toHaveBeenCalledTimes(2);
  });
  it('matches initiating key and pointer, duplicate release/blur is idempotent', async () => {
    const s = setup(); s.ptt.press(key); await tick(); s.ptt.release({ source: 'keyboard', id: 'Enter' }); await tick(); expect(s.stop).not.toHaveBeenCalled();
    s.ptt.keyboardBlur(); s.ptt.release(); await tick(); expect(s.stop).toHaveBeenCalledTimes(1);
    s.ptt.press(pointer); await tick(); s.ptt.release({ source: 'pointer', id: 2 }); s.ptt.keyboardBlur(); await tick(); expect(s.stop).toHaveBeenCalledTimes(1);
    s.ptt.release(pointer); s.ptt.release(); await tick(); expect(s.stop).toHaveBeenCalledTimes(2);
  });
});
describe('refresh guidance', () => {
  it('directs stale unsaved purchases to available Check, saved to Recheck', () => {
    expect(refreshGuidance(true, false)).toContain('Check the purchase again');
    expect(refreshGuidance(true, true)).toContain('Recheck the saved item');
  });
  it('fresh uncertainty suggests bill review without diagnosing a stale balance', () => {
    expect(refreshGuidance(false, false)).toContain('Review suggested bills');
    expect(refreshGuidance(false, false)).not.toMatch(/Reset|Recheck/);
  });
});

it('native UI wiring has no actionable PTT or stop-on-blur outside browser guard', () => {
  const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const guard = source.indexOf('if (adapter instanceof BrowserHarnessBridgeAdapter) {');
  const end = source.indexOf('for (const locale', guard);
  const wiring = source.slice(guard, end);
  expect(wiring).toContain("window.addEventListener('blur'");
  expect(wiring).toContain('controls.appendChild(pttButton)');
  expect(source.replace(wiring, '')).not.toContain('stopPttListening()');
  expect(source.replace(wiring, '')).not.toContain("window.addEventListener('blur'");
  expect(wiring).toContain('emitSyntheticPcmFrame(3200,');
});
