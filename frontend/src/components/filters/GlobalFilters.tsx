import React from 'react'
import { Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export interface FilterChip {
  key: string
  label: string
  onRemove: () => void
}

export const QuickDateFilter: React.FC<{
  options: { key: string; label: string }[]
  value: string
  onChange: (key: string) => void
}> = ({ options, value, onChange }) => (
  <div className="inline-flex flex-wrap gap-1 rounded-lg border border-[#E3E7E3] bg-[#F8F9F7] p-1">
    {options.map((opt) => (
      <button
        key={opt.key}
        type="button"
        onClick={() => onChange(opt.key)}
        className={`h-7 rounded-md px-3 text-[13px] font-medium transition-colors ${
          value === opt.key
            ? 'bg-brand-forest text-white'
            : 'text-brand-forest hover:bg-white'
        }`}
      >
        {opt.label}
      </button>
    ))}
  </div>
)

export const FilterSelect: React.FC<
  React.SelectHTMLAttributes<HTMLSelectElement> & { placeholderOption?: string }
> = ({ placeholderOption, children, className = '', ...props }) => (
  <select
    {...props}
    className={`h-9 min-w-[140px] rounded-lg border border-[#E3E7E3] bg-white px-3 text-[13px] font-medium text-brand-forest focus:border-brand-olive focus:outline-none ${className}`}
  >
    {placeholderOption && <option value="">{placeholderOption}</option>}
    {children}
  </select>
)

export const SearchFilter: React.FC<{
  value: string
  onChange: (val: string) => void
  placeholder?: string
  className?: string
}> = ({ value, onChange, placeholder, className = '' }) => {
  const { t } = useTranslation()
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-brand-stone" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? t('common.searchPlaceholder')}
        className="h-9 w-full rounded-lg border border-[#E3E7E3] bg-white pl-9 pr-8 text-[13px] text-brand-forest placeholder:text-brand-stone focus:border-brand-olive focus:outline-none"
      />
      {value && (
        <button
          type="button"
          aria-label={t('common.clearSearch')}
          onClick={() => onChange('')}
          className="absolute right-2.5 top-2.5 text-brand-stone hover:text-brand-forest"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}

export const ActiveFilterChips: React.FC<{
  chips: FilterChip[]
  onClearAll?: () => void
}> = ({ chips, onClearAll }) => {
  const { t } = useTranslation()
  if (chips.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <span className="text-xs font-medium text-brand-stone">{t('common.activeFilters')}</span>
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E7E3] bg-[#F8F9F7] px-2.5 py-0.5 text-xs font-medium text-brand-forest"
        >
          {c.label}
          <button type="button" onClick={c.onRemove} aria-label={c.label} className="hover:text-red-600">
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      {onClearAll && (
        <button type="button" onClick={onClearAll} className="text-xs font-medium text-brand-olive hover:underline">
          {t('common.clearAll')}
        </button>
      )}
    </div>
  )
}
