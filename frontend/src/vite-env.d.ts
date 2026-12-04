/// <reference types="vite/client" />

// Vite types every `import.meta.env.*` key as `any`. Declare each variable the
// app reads so it is `string | undefined` instead.
interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_KROGER_REDIRECT_MISMATCH_SAVE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
