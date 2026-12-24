/// <reference types="vite/client" />

// Vite types every `import.meta.env.*` key as `any`. Declare each variable the
// app reads so it is `string | undefined` instead.
interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_KROGER_REDIRECT_MISMATCH_SAVE?: string;
  readonly VITE_OFF_BASE_OVERRIDE?: string;
}

// Build identity stamped into the bundle by vite.config.ts; all fields are
// empty outside the Docker build.
declare const __BUNDLE_BUILD__: {
  readonly commit: string;
  readonly committedAt: string;
  readonly version: string;
  readonly subject: string;
};

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
