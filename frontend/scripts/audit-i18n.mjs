import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const localesDir = path.resolve(__dirname, '../src/locales')
const languages = ['en', 'mr', 'hi']
const files = ['core.json', 'operations.json', 'commercial.json', 'platform.json']

function flattenKeys(obj, prefix = '') {
  const result = {}
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(result, flattenKeys(v, key))
    } else {
      result[key] = v
    }
  }
  return result
}

function extractPlaceholders(str) {
  return [...String(str).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort()
}

let failures = 0
let totalKeys = 0

for (const file of files) {
  const maps = {}
  for (const lang of languages) {
    const p = path.join(localesDir, lang, file)
    if (!fs.existsSync(p)) {
      console.error(`MISSING FILE: ${p}`)
      failures++
      continue
    }
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'))
    maps[lang] = flattenKeys(raw)
  }

  const enKeys = Object.keys(maps.en || {})
  totalKeys += enKeys.length

  for (const lang of ['mr', 'hi']) {
    const targetKeys = Object.keys(maps[lang] || {})
    for (const k of enKeys) {
      if (!(k in maps[lang])) {
        console.error(`MISSING KEY [${lang}/${file}]: ${k}`)
        failures++
        continue
      }
      const val = maps[lang][k]
      if (typeof val !== 'string' || val.trim() === '') {
        console.error(`EMPTY TRANSLATION [${lang}/${file}]: ${k}`)
        failures++
      }
      const enPh = extractPlaceholders(maps.en[k])
      const targetPh = extractPlaceholders(val)
      if (JSON.stringify(enPh) !== JSON.stringify(targetPh)) {
        console.error(`PLACEHOLDER MISMATCH [${lang}/${file}] ${k}: expected ${enPh}, got ${targetPh}`)
        failures++
      }
    }
    for (const k of targetKeys) {
      if (!(k in maps.en)) {
        console.error(`EXTRA KEY [${lang}/${file}]: ${k}`)
        failures++
      }
    }
  }
}

if (failures > 0) {
  console.error(`\ni18n audit FAILED with ${failures} issue(s).`)
  process.exit(1)
}

console.log(`i18n audit PASSED: ${totalKeys} keys matched 100% across en, mr, and hi.`)
