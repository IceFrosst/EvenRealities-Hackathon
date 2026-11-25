/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'mock' enables the provider routes against the local MOCK BFF. Anything else: keyless only. */
  readonly VITE_POCKETCAP_BFF?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
