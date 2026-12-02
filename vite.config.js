import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, projectRoot, 'VITE_');
  if (mode === 'production' && (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_PUBLISHABLE_KEY)) {
    throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY before building for production.');
  }

  return {
    plugins: [react()],
    base: '/property_and_facility_mgt/',
    build: {
      rollupOptions: {
        input: {
          index: resolve(projectRoot, 'index.html'),
          dashboard: resolve(projectRoot, 'property_mgt_system_dahsboard.html'),
        },
      },
    },
  };
});
