/**
 * ISOLATED HARNESS for the phone UI (dev server only: /src/phone/demo/index.html).
 * Wires the UI to the fixture double, NOT to the PocketCap cash ledger or the main shell.
 * The real app (index.html / src/main.ts) mounts the same UI over SessionPhonePort.
 *
 * Query parameters for browser assertions:
 *   ?delay=400                                 per-call fixture latency (ms)
 *   ?fail=confirmCashSpend:throw               next call throws (unknown outcome)
 *   ?fail=previewCashSpend:INSUFFICIENT_CASH   next call returns that domain failure
 *   (several `fail` values may be comma-separated)
 */
import { PhoneController, mountPhoneSetup } from '../index.ts';
import { FIXTURE_CLOCK_ISO, FixturePhonePort, type FixtureMethod } from '../fixtures/fixturePort.ts';

const params = new URLSearchParams(window.location.search);
const delayMs = Math.max(0, Math.min(5000, Number(params.get('delay') ?? '0') || 0));
const port = new FixturePhonePort({ delayMs });
const METHODS: readonly FixtureMethod[] = [
  'readData',
  'previewCashSpend',
  'confirmCashSpend',
  'undoCashSpend',
  'saveProfile',
  'setCategoryCap',
  'removeCategoryCap',
  'setCategoryCorrection',
  'removeCategoryCorrection',
  'decideBill',
  'recheckWishlistItem',
];
for (const spec of (params.get('fail') ?? '').split(',').filter(Boolean)) {
  const [method, how] = spec.split(':');
  if (METHODS.includes(method as FixtureMethod) && how && /^[A-Za-z_]{1,40}$/.test(how)) {
    port.failNext(method as FixtureMethod, how === 'throw' ? 'throw' : { code: how });
  }
}

const root = document.getElementById('phone');
if (root) {
  const controller = new PhoneController(port, { now: () => FIXTURE_CLOCK_ISO });
  const mount = mountPhoneSetup(root, controller, {
    harnessNotice:
      'Test harness: actions go to a fixture double, not the PocketCap cash ledger. The app itself runs this screen on the real session state.',
  });
  // The fixture harness stores nothing, so it never claims to.
  mount.setSaveStatus(false);
  void controller.load();
  // Exposed for browser assertions only (fixture call log / posted count).
  (window as unknown as { __pocketcapPhoneFixture: FixturePhonePort }).__pocketcapPhoneFixture = port;
}
