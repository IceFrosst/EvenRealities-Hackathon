/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'mock' enables the provider routes against the local MOCK BFF. Anything else: keyless only. */
  readonly VITE_POCKETCAP_BFF?: string;
  /** 'local' only under the owner-run dev:chatgpt server; unset in every shipped build. */
  readonly VITE_POCKETCAP_SIWC?: string;
  /** The Two Cents server origin in the Even Hub package build (vite.config.ts `define`); '' in the hosted build. */
  readonly VITE_API_BASE?: string;
  /** '1' only in the Even Hub package build (`npm run build:ehpk`); '' otherwise. */
  readonly VITE_PACKAGED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
