/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'mock' enables the provider routes against the local MOCK BFF. Anything else: keyless only. */
  readonly VITE_POCKETCAP_BFF?: string;
  /** 'local' only under the owner-run dev:chatgpt server; unset in every shipped build. */
  readonly VITE_POCKETCAP_SIWC?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
