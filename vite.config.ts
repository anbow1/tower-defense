import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const test = {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  };

  if (mode === 'singlefile') {
    return {
      base: './',
      // Do not copy public/ into dist-html: the models are already embedded
      // as data URLs, and the single html must be the only needed file.
      publicDir: false,
      plugins: [viteSingleFile()],
      build: {
        outDir: 'dist-html',
        // Inline every asset (including the base64 model data URLs) into the html.
        assetsInlineLimit: Number.MAX_SAFE_INTEGER,
        chunkSizeWarningLimit: 100_000,
      },
      test,
    };
  }

  return { test };
});