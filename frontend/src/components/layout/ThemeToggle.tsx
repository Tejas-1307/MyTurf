import { Monitor, Moon, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ThemeMode, useTheme } from '@/context/ThemeProvider'

export const ThemeToggle = () => {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()

  const options: { key: ThemeMode; icon: React.ElementType; label: string }[] = [
    { key: 'light', icon: Sun, label: t('theme.light') },
    { key: 'dark', icon: Moon, label: t('theme.dark') },
    { key: 'system', icon: Monitor, label: t('theme.system') },
  ]

  return (
    <div className="inline-flex rounded-md border border-brand-mist/60 bg-white p-0.5">
      {options.map((opt) => {
        const Icon = opt.icon
        const active = theme === opt.key
        const modeTitle = t('theme.modeLabel', { mode: opt.label })
        return (
          <button
            key={opt.key}
            type="button"
            title={modeTitle}
            aria-label={modeTitle}
            onClick={() => setTheme(opt.key)}
            className={`rounded p-1.5 transition-colors ${
              active ? 'bg-brand-forest text-white' : 'text-brand-stone hover:text-brand-forest'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        )
      })}
    </div>
  )
}
