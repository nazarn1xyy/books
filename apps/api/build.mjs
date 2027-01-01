import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  external: ['@node-rs/argon2', 'sharp', 'pino-pretty'],
  // ESM bundles of CJS deps need require(). Aliased: bundled packages may import createRequire themselves.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
};

await build({
  ...common,
  entryPoints: { server: 'src/server.ts', migrate: 'src/cli/migrate.ts', 'make-admin': 'src/cli/make-admin.ts', 'import-catalog': 'src/cli/import-catalog.ts' },
  outdir: 'dist',
});
console.log('api bundled to dist/');
