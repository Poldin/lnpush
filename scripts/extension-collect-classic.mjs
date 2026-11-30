// Turns extension/collect.js into a classic script Chrome can inject.
// Content scripts do not honor "type": "module", so export syntax never runs there.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const NAMES = [
  'companyFromGoogleQuery',
  'isLinkedInPeopleQuery',
  'collectProfiles',
  'parseResultTitle',
  'normalizeProfileHref',
]

export function classicCollectSource(moduleSource) {
  const body = String(moduleSource).replace(/^export function /gm, 'function ')
  if (/\b(?:import|export)\b/.test(body)) {
    throw new Error('collect.js has an import or export the classic build does not handle.')
  }
  const header = `// Built from collect.js. Chrome injects this file as a classic content script.
// Regenerate with: node scripts/extension-collect-classic.mjs

`
  const inner = body.replace(/^\uFEFF/, '').replace(/\s*$/, '')
  const indented = inner
    .split('\n')
    .map((line) => (line ? `  ${line}` : line))
    .join('\n')
  const exposed = NAMES.map((name) => `    ${name},`).join('\n')
  return `${header}((() => {
${indented}
  self.lnpushCollect = {
${exposed}
  }
})())
`
}

const here = dirname(fileURLToPath(import.meta.url))
const modulePath = join(here, '../extension/collect.js')
const classicPath = join(here, '../extension/collect.classic.js')

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync(classicPath, classicCollectSource(readFileSync(modulePath, 'utf8')))
}
