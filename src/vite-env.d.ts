/// <reference types="vite/client" />

declare const __SISAE_IS_BUILD_COMMAND__: boolean | undefined;

interface ImportMetaEnv {
  readonly VITE_SISAE_AUTH_MODE?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
