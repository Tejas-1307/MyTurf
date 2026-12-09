import { Globe } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { normalizeLanguage } from '@/lib/formatters'
import { changeAndPersistLanguage } from '@/lib/i18n'

export const LanguageSwitcher = () => {
  const { t, i18n } = useTranslation()
  const currentLang = normalizeLanguage(i18n.resolvedLanguage || i18n.language)

  return (
    <div className="relative inline-flex items-center">
      <Globe className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-brand-stone" aria-hidden="true" />
      <select
        aria-label={t('common.language')}
        value={currentLang}
        onChange={(e) => void changeAndPersistLanguage(e.target.value)}
        className="h-9 rounded-md border border-brand-mist bg-white pl-8 pr-3 text-sm font-medium text-brand-forest transition-colors focus:border-brand-olive focus:outline-none"
      >
        <option value="en">English</option>
        <option value="mr">मराठी</option>
        <option value="hi">हिन्दी</option>
      </select>
    </div>
  )
}
