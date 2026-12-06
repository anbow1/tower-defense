/**
 * The .glb model files as base64 data URLs, embedded at build time.
 *
 * Only pulled into the bundle by the `singlefile` build (`npm run build:html`),
 * which loads this module dynamically; the dev server and the normal build
 * never reference it, so they do not pay for the ~30 MB of base64.
 */
// With `import: 'default'` each entry is the default export itself (the
// data: URL string); vite's glob types describe the module, so cast.
const modules = import.meta.glob(
  '../../public/models/*.glb',
  { query: '?url', import: 'default', eager: true },
) as Record<string, string>;

/** Model file key (file name without extension) -> data: URL. */
export const EMBEDDED_MODELS: Record<string, string> = Object.fromEntries(
  Object.entries(modules).map(([path, url]) => {
    const key = path.slice(path.lastIndexOf('/') + 1).replace(/\.glb$/, '');
    return [key, url];
  }),
);