import type { LiveBankTarget } from './moneySource.ts';
const owners = new WeakMap<LiveBankTarget, object>();
/** A source can withdraw or update only its own bank, including late failures. */
export function ownedBank(target: LiveBankTarget): LiveBankTarget & { claim(): void; owns(): boolean } {
  const token = {};
  return {
    claim: () => { owners.set(target, token); },
    owns: () => owners.get(target) === token,
    homeCurrency: target.homeCurrency ? () => target.homeCurrency!() : undefined,
    setLiveBank: value => { if (owners.get(target) === token) return target.setLiveBank(value); },
    setLiveSpending: value => { if (owners.get(target) === token) return target.setLiveSpending?.(value); },
  };
}
