/**
 * M4 phone setup/review UI, mounted by main.ts over the production `SessionPhonePort`
 * (shared SyntheticSessionState: accepted CashLedger + session WishlistStore + setup).
 * The fixture double lives in `./fixtures/fixturePort.ts` (tests and the isolated demo
 * harness only) and is deliberately not exported here.
 */
export const M4_PHONE_UI_STATUS = 'INTEGRATED_M4_PHONE_UI' as const;

export * from './port.ts';
export * from './sessionPort.ts';
export * from './controller.ts';
export * from './derive.ts';
export * from './format.ts';
export * from './messages.ts';
export { mountPhoneSetup, type LastAnswer, type LastAnswerSource, type MountOptions, type PhoneMount } from './view.ts';
export * from './viewModel.ts';
export * from './copy.ts';
