import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const shared = at('../src');

// The phone app's own files do the maths, syncing and coaching. Only what touches the phone is swapped.
const SWAPS: Record<string, string> = {
  [`${shared}/db/repo.ts`]: at('./src/shim/repo.ts'),
  [`${shared}/lib/secrets.ts`]: at('./src/shim/secrets.ts'),
  [`${shared}/api/auth.ts`]: at('./src/shim/auth.ts'),
};

const swapPhoneParts: Plugin = {
  name: 'swap-phone-parts',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (source === 'expo/fetch') return at('./src/shim/fetch.ts');
    if (!importer || source.startsWith('\0')) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    return (found && SWAPS[found.id.split('?')[0]]) ?? null;
  },
};

export default defineConfig({
  plugins: [swapPhoneParts, react()],
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${shared}/` },
      { find: /^~\//, replacement: `${at('./src')}/` },
    ],
    dedupe: ['react', 'react-dom', 'zustand'],
  },
  define: {
    'process.env.EXPO_PUBLIC_HEALTH_BASE': JSON.stringify('/api/health'),
    'process.env.EXPO_PUBLIC_SELFTEST': JSON.stringify(''),
  },
  server: { fs: { allow: [at('..')] } },
  build: { target: 'es2022' },
});
