export type HoldInput = { source: 'keyboard'; id: string } | { source: 'pointer'; id: number };
/** Browser-only ownership gate. Busy presses are deliberately ignored until a clean new press. */
export function createHarnessPtt(ops: {
  start(): Promise<boolean>; stop(): Promise<unknown>; frame(): void;
  pressed(value: boolean): void;
}) {
  let active: { input: HoldInput; released: boolean; release: () => void } | null = null;
  return {
    press(input: HoldInput) {
      if (active) return;
      let release!: () => void;
      const released = new Promise<void>(resolve => { release = resolve; });
      const hold = { input, released: false, release };
      active = hold;
      ops.pressed(true);
      void (async () => {
        try {
          if (!await ops.start()) return;
          // Exactly one synthetic frame belongs to each successfully started hold,
          // including a quick release while start was pending.
          ops.frame();
          await released;
          await ops.stop();
        } catch { /* A rejected start never grants capture ownership. */ }
        finally {
          if (active === hold) { active = null; ops.pressed(false); }
        }
      })();
    },
    release(input?: HoldInput) {
      const hold = active;
      if (!hold || hold.released || (input && (input.source !== hold.input.source || input.id !== hold.input.id))) return;
      hold.released = true;
      ops.pressed(false);
      hold.release();
    },
    keyboardBlur() { if (active?.input.source === 'keyboard') this.release(); },
  };
}

export function refreshGuidance(stale: boolean, canRecheck: boolean): string {
  if (stale) return `Use Reset deposit + clock below, then ${canRecheck ? 'Recheck the saved item' : 'Check the purchase again'}.`;
  return 'Review suggested bills in Phone companion and confirm or dismiss any uncertain bills. Review your plan, then Check again.';
}
