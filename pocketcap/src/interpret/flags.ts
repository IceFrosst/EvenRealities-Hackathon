/**
 * Kill-switch for model interpretation with the tester's own key (BYOK). DEFAULT TRUE: interpretation is enabled
 * iff a BYOK credential is saved (see `selectInterpreter`); without a key the keyless local parser (Arm A) runs
 * and no /v1/interpret request exists. Set to false to force local-only everywhere, whatever is saved.
 */
export const BYOK_INTERPRET_ENABLED: boolean = true;
