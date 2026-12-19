import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

async function checkFile(relative, { text = true } = {}) {
  const full = path.join(root, relative)
  try {
    const stat = await fs.stat(full)
    if (!stat.isFile()) failures.push(`not a file: ${relative}`)
    else if (!text && stat.size > 256 * 1024) failures.push(`asset too large: ${relative}`)
    return full
  } catch {
    failures.push(`missing file: ${relative}`)
    return null
  }
}

const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
if (!pkg.dsh?.bundle?.patch) failures.push('package.json must declare dsh.bundle.patch')
if (pkg.name !== 'dsh-scoped-browser-assistant') failures.push('unexpected package name')
if (pkg.private === true) failures.push('package.json must not be private for npm publication')
if (pkg.license !== 'MIT') failures.push('package.json must declare the MIT license')
if (!pkg.engines?.dsh || !pkg.engines?.node) failures.push('package.json should declare engines.dsh and engines.node')
for (const entry of Object.values(pkg.exports || {})) {
  if (typeof entry !== 'string') continue
  if (entry.includes('*')) continue
  await checkFile(entry)
}
for (const required of ['cordis.patch.yml', 'icon.svg', 'README.md', 'README.en.md', 'LICENSE', 'SECURITY.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'locale/en.json', 'locale/zh.json', 'index.js']) {
  await checkFile(required)
}

const patch = await fs.readFile(path.join(root, 'cordis.patch.yml'), 'utf8')
if (!patch.includes('id: scoped-browser-assistant') || !patch.includes('dsh-scoped-browser-assistant')) {
  failures.push('cordis.patch.yml does not insert the expected plugin row')
}

const iconPath = await checkFile('icon.svg', { text: false })
if (iconPath) {
  const svg = await fs.readFile(iconPath, 'utf8')
  if (!/<svg\b[^>]*width="36"[^>]*height="36"[^>]*viewBox="0 0 36 36"/.test(svg)) failures.push('icon must be 36x36 with viewBox 0 0 36 36')
  if (/<script|<foreignObject|<style|<image\b|on\w+\s*=|javascript:/.test(svg)) failures.push('icon contains forbidden active/dependent content')
  if (!svg.includes('aria-label')) failures.push('icon should have an accessible label')
}

for (const locale of ['en', 'zh']) {
  const data = JSON.parse(await fs.readFile(path.join(root, 'locale', `${locale}.json`), 'utf8'))
  if (!data.meta?.title || !data.meta?.description) failures.push(`${locale} metadata is incomplete`)
  if (data.meta?.detail) failures.push(`${locale} declares an absent detail document`)
}

const jsFiles = ['index.js']
for (const name of (await fs.readdir(path.join(root, 'src'))).filter(name => name.endsWith('.js'))) jsFiles.push(`src/${name}`)
for (const relative of jsFiles) {
  await checkFile(relative)
  try {
    await import(pathToFileURL(path.join(root, relative)).href)
  } catch (error) {
    failures.push(`module import failed for ${relative}: ${error.message}`)
  }
}

if (failures.length > 0) {
  console.error('Plugin checks failed:')
  for (const failure of failures) console.error(` - ${failure}`)
  process.exit(1)
}

console.log(`Plugin checks passed: ${jsFiles.length} modules, manifest, patch, both locales, and icon (${pkg.name}@${pkg.version}).`)
