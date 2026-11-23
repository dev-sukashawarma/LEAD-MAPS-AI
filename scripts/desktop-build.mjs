// Builds the Windows installer (target: well under 50 MB). No Electron: the app is
//  - BotPencariBuyer.exe: a small launcher compiled from desktop/launcher/Launcher.cs with the C#
//    compiler built into Windows (tray icon, login, Edge app window, updates),
//  - bpb-node.exe: the Node.js runtime that runs the server and the worker,
//  - server/: a Next.js "standalone" build (only the files the server uses) plus the bundled
//    worker and migrations.
// Packed with NSIS (makensis from electron-builder's download cache, or NSIS on PATH / MAKENSIS).
// Usage: npm run desktop:build  (--skip-next reuses .next, --publish uploads a GitHub release)
import { execFileSync, execSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

const root = process.cwd()
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const stageRoot = path.join(root, 'desktop', 'stage')
const appStage = path.join(stageRoot, 'app')
const stage = path.join(appStage, 'server')
const buildDir = path.join(root, 'desktop', 'build')
const distDir = path.join(root, 'desktop', 'dist')
const RELEASES_REPO = 'dev-sukashawarma/bot-pencari-buyer-releases'
const installerName = `BotPencariBuyer-Setup-${version}.exe`
const sh = (command, env = process.env) => execSync(command, { stdio: 'inherit', env })

function findMakensis() {
  if (process.env.MAKENSIS && existsSync(process.env.MAKENSIS)) return process.env.MAKENSIS
  const cache = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'electron-builder', 'Cache')
  if (existsSync(cache)) {
    for (const dir of readdirSync(cache).filter((d) => d.startsWith('nsis-') && !d.startsWith('nsis-resources'))) {
      for (const sub of readdirSync(path.join(cache, dir))) {
        const exe = path.join(cache, dir, sub, 'makensis.exe')
        if (existsSync(exe)) return exe
      }
    }
  }
  for (const p of ['C:\\Program Files (x86)\\NSIS\\makensis.exe', 'C:\\Program Files\\NSIS\\makensis.exe']) if (existsSync(p)) return p
  throw new Error('makensis.exe not found: install NSIS (nsis.sourceforge.io) or set MAKENSIS')
}
const csc = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
if (!existsSync(csc)) throw new Error(`C# compiler not found at ${csc}`)
const makensis = findMakensis()

if (!process.argv.includes('--skip-next')) {
  console.log('\n> next build (standalone)')
  const env = { ...process.env, NEXT_STANDALONE: '1' }
  try {
    sh('npm run build', env)
  } catch {
    // Next.js sometimes stops once to show an upgrade notice; the second run goes through.
    console.log('\n> next build failed, retrying once')
    sh('npm run build', env)
  }
}
if (!existsSync('.next/standalone/server.js')) throw new Error('.next/standalone missing: build with NEXT_STANDALONE=1 (drop --skip-next)')

console.log('\n> bundle worker + migrations')
execFileSync(process.execPath, ['scripts/desktop-bundle.mjs'], { stdio: 'inherit' })

console.log('\n> stage files')
rmSync(stageRoot, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })
const sa = path.join(root, '.next', 'standalone')
// Standalone output links some packages with absolute junctions: copy the real files instead.
const copy = (from, to, filter) => cpSync(from, to, { recursive: true, dereference: true, filter })
copyFileSync(path.join(sa, 'server.js'), path.join(stage, 'server.js'))
copyFileSync(path.join(sa, 'package.json'), path.join(stage, 'package.json'))
const junk = /\.(md|markdown|map|d\.ts|d\.mts|d\.cts|tsbuildinfo)$/i
copy(path.join(sa, 'node_modules'), path.join(stage, 'node_modules'), (src) => !junk.test(src))
copy(path.join(sa, '.next'), path.join(stage, '.next'), (src) => !/[\\/]\.next[\\/]cache([\\/]|$)/.test(src) && !src.endsWith('.map'))
copy(path.join(root, '.next', 'static'), path.join(stage, '.next', 'static'), (src) => !src.endsWith('.map'))
copy(path.join(root, 'public'), path.join(stage, 'public'))
copy(path.join(root, 'drizzle'), path.join(stage, 'drizzle'))
copy(path.join(root, 'data', 'cities'), path.join(stage, 'data', 'cities'))
copy(path.join(root, 'data', 'kecamatan'), path.join(stage, 'data', 'kecamatan'))
for (const f of ['worker.cjs', 'migrate.cjs']) copyFileSync(path.join(buildDir, f), path.join(stage, f))
// The Node.js running this build (renamed, so the installer can stop it without touching other Node apps).
copyFileSync(process.execPath, path.join(appStage, 'bpb-node.exe'))

console.log('\n> launcher (C#)')
mkdirSync(buildDir, { recursive: true })
// Icon with several sizes (PNG entries, Windows Vista+), from desktop/assets/icon.png.
const sizes = [16, 24, 32, 48, 64, 256]
const pngs = await Promise.all(sizes.map((s) => sharp('desktop/assets/icon.png').resize(s, s).png().toBuffer()))
const header = Buffer.alloc(6 + 16 * sizes.length)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
sizes.forEach((s, i) => {
  const e = 6 + 16 * i
  header.writeUInt8(s === 256 ? 0 : s, e)
  header.writeUInt8(s === 256 ? 0 : s, e + 1)
  header.writeUInt16LE(1, e + 4)
  header.writeUInt16LE(32, e + 6)
  header.writeUInt32LE(pngs[i].length, e + 8)
  header.writeUInt32LE(offset, e + 12)
  offset += pngs[i].length
})
const ico = path.join(buildDir, 'app.ico')
writeFileSync(ico, Buffer.concat([header, ...pngs]))
writeFileSync(
  path.join(buildDir, 'AppVersion.cs'),
  `[assembly: System.Reflection.AssemblyTitle("Bot Pencari Buyer")]\n[assembly: System.Reflection.AssemblyProduct("Bot Pencari Buyer")]\n[assembly: System.Reflection.AssemblyCompany("bot24jam.com")]\n[assembly: System.Reflection.AssemblyVersion("${version}.0")]\n[assembly: System.Reflection.AssemblyFileVersion("${version}.0")]\nnamespace BotPencariBuyer { static class AppVersion { public const string Value = "${version}"; } }\n`,
)
execFileSync(
  csc,
  [
    '/nologo', '/target:winexe', '/optimize+', '/platform:anycpu',
    `/out:${path.join(appStage, 'BotPencariBuyer.exe')}`,
    `/win32icon:${ico}`,
    `/win32manifest:${path.join(root, 'desktop', 'launcher', 'app.manifest')}`,
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Security.dll', '/r:System.Web.Extensions.dll',
    path.join(root, 'desktop', 'launcher', 'Launcher.cs'),
    path.join(buildDir, 'AppVersion.cs'),
  ],
  { stdio: 'inherit' },
)

const sizeMb = (dir) => {
  let total = 0
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else total += statSync(p).size
    }
  }
  walk(dir)
  return (total / 1024 / 1024).toFixed(1)
}
console.log(`  staged app: ${sizeMb(appStage)} MB (server ${sizeMb(stage)} MB)`)

console.log('\n> smoke test: staged server on the bundled Node')
const node = path.join(appStage, 'bpb-node.exe')
await new Promise((resolve, reject) => {
  const port = 39000 + Math.floor(Math.random() * 1000)
  const tmp = path.join(stageRoot, 'smoke')
  const env = { ...process.env, PORT: String(port), HOSTNAME: '127.0.0.1', DATABASE_PATH: path.join(tmp, 'smoke.db'), WA_SESSION_DIR: path.join(tmp, 'wa') }
  execFileSync(node, ['migrate.cjs'], { cwd: stage, env, stdio: 'ignore' })
  const child = spawn(node, ['server.js'], { cwd: stage, env, stdio: 'ignore' })
  const until = Date.now() + 60_000
  const poll = async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`)
      if (res.ok) {
        console.log('  migrations ran, server answers /api/health')
        child.kill()
        return resolve()
      }
    } catch {}
    if (Date.now() > until) {
      child.kill()
      return reject(new Error('Staged server did not start'))
    }
    setTimeout(poll, 500)
  }
  poll()
})
await new Promise((r) => setTimeout(r, 1000))
rmSync(path.join(stageRoot, 'smoke'), { recursive: true, force: true })

console.log('\n> installer (NSIS)')
mkdirSync(distDir, { recursive: true })
const out = path.join(distDir, installerName)
execFileSync(makensis, ['/V2', `/DVERSION=${version}`, `/DSRC=${appStage}`, `/DOUT=${out}`, `/DICON=${ico}`, path.join(root, 'desktop', 'installer.nsi')], { stdio: 'inherit' })
const bytes = readFileSync(out)
const manifest = {
  version,
  url: `https://github.com/${RELEASES_REPO}/releases/download/v${version}/${installerName}`,
  sha256: createHash('sha256').update(bytes).digest('hex'),
  size: bytes.length,
}
writeFileSync(path.join(distDir, 'latest.json'), JSON.stringify(manifest, null, 2))
console.log(`  ${out}  ${(bytes.length / 1024 / 1024).toFixed(1)} MB`)

// --publish: a GitHub release with the installer and latest.json; installed apps update from it.
if (process.argv.includes('--publish')) {
  console.log(`\n> publish v${version} to ${RELEASES_REPO}`)
  execFileSync('gh', ['release', 'create', `v${version}`, out, path.join(distDir, 'latest.json'), '--repo', RELEASES_REPO, '--title', `Bot Pencari Buyer ${version}`, '--notes', `Versi ${version}`], { stdio: 'inherit' })
}
