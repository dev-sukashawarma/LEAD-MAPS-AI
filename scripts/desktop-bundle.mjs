// Bundles the worker and the migration script into single JS files for the desktop app, so the
// installed app runs them with Electron's Node without tsx, TypeScript sources or a full
// node_modules. Only better-sqlite3 (native) stays outside; it ships with the Next.js server.
import { build } from 'esbuild'

const result = await build({
  entryPoints: { worker: 'scripts/worker.ts', migrate: 'scripts/migrate.ts' },
  outdir: 'desktop/build',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  // Native, or optional extras Baileys only tries to load (thumbnails, link previews, audio).
  external: ['better-sqlite3', 'sharp', 'jimp', 'link-preview-js', 'audio-decode', 'qrcode-terminal'],
  minify: true,
  keepNames: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
})
for (const [file, out] of Object.entries(result.metafile.outputs)) console.log(`  ${file}  ${(out.bytes / 1024 / 1024).toFixed(1)} MB`)

