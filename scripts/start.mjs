// Container entrypoint for single-container hosting (e.g. Coolify's Dockerfile build pack):
// migrate the database once, then run the web app and the worker side by side. If either
// stops, stop the other too and exit, so the platform restarts the whole container.
import { spawn, spawnSync } from 'node:child_process'

const node = process.execPath
const tsx = 'node_modules/tsx/dist/cli.mjs'

const migrated = spawnSync(node, [tsx, 'scripts/migrate.ts'], { stdio: 'inherit' })
if (migrated.status !== 0) process.exit(migrated.status ?? 1)

const children = [
  spawn(node, ['node_modules/next/dist/bin/next', 'start', '-H', '0.0.0.0', '-p', process.env.PORT || '3000'], { stdio: 'inherit' }),
  spawn(node, [tsx, 'scripts/worker.ts'], { stdio: 'inherit' }),
]

let stopping = false
function stopAll(signal) {
  if (stopping) return
  stopping = true
  for (const child of children) if (child.exitCode === null) child.kill(signal)
}

for (const child of children) {
  child.on('exit', (code) => {
    stopAll('SIGTERM')
    // Give the other process a moment to close the WhatsApp socket and the database.
    setTimeout(() => process.exit(code ?? 1), 3000)
  })
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => stopAll(signal))
