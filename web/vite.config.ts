import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const shared = at('../src');

// The phone app's own files do the maths, syncing and coaching. Only what touches the phone is swapped.
const swaps = (phone: boolean): Record<string, string> => ({
  [`${shared}/db/repo.ts`]: at('./src/shim/repo.ts'),
  [`${shared}/lib/secrets.ts`]: at(phone ? './src/phone/secrets.ts' : './src/shim/secrets.ts'),
  [`${shared}/api/auth.ts`]: at(phone ? './src/phone/auth.ts' : './src/shim/auth.ts'),
  ...(phone && { [`${shared}/sync/syncEngine.ts`]: at('./src/phone/sync.ts') }),
});

const swapPhoneParts = (phone: boolean): Plugin => ({
  name: 'swap-phone-parts',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (source === 'expo/fetch') return at('./src/shim/fetch.ts');
    if (!importer || source.startsWith('\0')) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    return (found && swaps(phone)[found.id.split('?')[0]]) ?? null;
  },
});

export default defineConfig(({ mode }) => ({
  plugins: [swapPhoneParts(mode === 'phone'), react()],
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
  // The phone's copy becomes one file (see ../scripts/build-ui.mjs).
  build: mode === 'phone' ? { target: 'es2022', outDir: 'dist-phone', assetsInlineLimit: 1e7, modulePreload: false } : { target: 'es2022' },
}));
