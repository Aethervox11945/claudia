import { build } from 'esbuild'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { badge, icon, iconSvg, logoSvg } from './icons.mjs'

// --try builds the app aside, to see whether it works.
const out = process.argv.includes('--try') ? 'node_modules/.claudia-try' : 'dist'
const node = { bundle: true, platform: 'node', target: 'node20', format: 'esm', packages: 'external', logLevel: 'warning' }

if (process.argv.includes('--test')) {
  rmSync('dist-test', { recursive: true, force: true })
  const tests = readdirSync('test').filter(name => /\.test\.ts$|^demo\.ts$/.test(name)).map(name => `test/${name}`)
  await build({ ...node, entryPoints: tests, outdir: 'dist-test', outExtension: { '.js': '.mjs' } })
}

rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/web`, { recursive: true })
await build({ ...node, entryPoints: ['src/server/main.ts'], outfile: `${out}/server.mjs` })
await build({
  entryPoints: { app: 'src/web/main.tsx', start: 'src/web/start.ts', style: 'src/web/style.css' },
  outdir: `${out}/web`,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['safari16', 'chrome110'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  logLevel: 'warning',
})
cpSync('src/web/static', `${out}/web`, { recursive: true })
writeFileSync(`${out}/web/index.html`, readFileSync('src/web/static/index.html', 'utf8').replace('<!--logo-->', () => logoSvg()))
// iOS only cuts the corners. Android's start screen leaves a circle two thirds as
// wide as the icon; how much smaller is also in the splash's width, see style.css.
for (const [name, pixels, smaller] of [['icon-180', 180, 1.14], ['icon-192', 192], ['icon-512', 512], ['icon-full', 512, 1.4]]) writeFileSync(`${out}/web/${name}.png`, icon(pixels, smaller))
writeFileSync(`${out}/web/icon-badge.png`, badge(96))
writeFileSync(`${out}/web/icon.svg`, iconSvg())

// The helper counts too: what it sends along with the files is kept with them.
const version = createHash('sha256')
for (const file of ['server.mjs', 'web/index.html', 'web/start.js', 'web/style.css', 'web/app.js']) version.update(readFileSync(`${out}/${file}`))
writeFileSync(`${out}/web/sw.js`, readFileSync('src/web/static/sw.js', 'utf8').replace('<!--version-->', version.digest('hex').slice(0, 16)))

const size = ['app.js', 'start.js', 'style.css', 'index.html'].reduce((sum, f) => sum + gzipSync(readFileSync(`${out}/web/${f}`)).length, 0)
console.log(`App code: ${(size / 1024).toFixed(1)} KB gzipped`)
if (size > 100 * 1024) throw new Error('The app is over its 100 KB budget.')
