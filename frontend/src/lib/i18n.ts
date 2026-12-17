import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import enCore from '@/locales/en/core.json'
import enOperations from '@/locales/en/operations.json'
import enCommercial from '@/locales/en/commercial.json'
import enPlatform from '@/locales/en/platform.json'

import mrCore from '@/locales/mr/core.json'
import mrOperations from '@/locales/mr/operations.json'
import mrCommercial from '@/locales/mr/commercial.json'
import mrPlatform from '@/locales/mr/platform.json'

import hiCore from '@/locales/hi/core.json'
import hiOperations from '@/locales/hi/operations.json'
import hiCommercial from '@/locales/hi/commercial.json'
import hiPlatform from '@/locales/hi/platform.json'
import { normalizeLanguage } from './formatters'
import { apiFetch } from './api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

const enTranslation = { ...enCore, ...enOperations, ...enCommercial, ...enPlatform }
const mrTranslation = { ...mrCore, ...mrOperations, ...mrCommercial, ...mrPlatform }
const hiTranslation = { ...hiCore, ...hiOperations, ...hiCommercial, ...hiPlatform }

function applyHtmlLang(lang: string) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = normalizeLanguage(lang)
  }
}

const storedLang = typeof window !== 'undefined' ? localStorage.getItem('turfos_lang') : null
if (storedLang) {
  applyHtmlLang(storedLang)
}

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: enTranslation },
      mr: { translation: mrTranslation },
      hi: { translation: hiTranslation },
    },
    fallbackLng: 'en',
    supportedLngs: ['en', 'mr', 'hi'],
    nonExplicitSupportedLngs: true,
    interpolation: {
      escapeValue: false,
    },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      lookupLocalStorage: 'turfos_lang',
    },
    missingKeyHandler: (lngs, ns, key) => {
      if (import.meta.env.DEV) {
        console.warn(`[i18n missing key] lng=${lngs.join(',')} ns=${ns} key=${key}`)
      }
    },
  })

applyHtmlLang(i18n.resolvedLanguage || i18n.language || 'en')

i18n.on('languageChanged', (lng) => {
  applyHtmlLang(lng)
})

export async function changeAndPersistLanguage(lang: string) {
  const normalized = normalizeLanguage(lang)
  await i18n.changeLanguage(normalized)
  localStorage.setItem('turfos_lang', normalized)
  const token = localStorage.getItem('turfos_token')
  if (token) {
    apiFetch(`${API_BASE}/auth/language`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ language: normalized }),
    }).catch(() => {
      // Best-effort account sync; local persistence already updated
    })
  }
}

export default i18n
