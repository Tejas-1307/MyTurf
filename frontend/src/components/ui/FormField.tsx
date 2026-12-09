import React from 'react'
import { useTranslation } from 'react-i18next'

interface FormFieldProps {
  label: string
  required?: boolean
  optional?: boolean
  helperText?: string
  error?: string
  children: React.ReactNode
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  required,
  optional,
  helperText,
  error,
  children,
}) => {
  const { t } = useTranslation()
  return (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-brand-forest">
        {label}
        {required && <span className="ml-0.5 text-red-600">*</span>}
        {optional && <span className="ml-1 font-normal text-brand-stone">{t('common.optional')}</span>}
      </label>
      {children}
      {helperText && !error && <p className="text-[11px] text-brand-stone">{helperText}</p>}
      {error && <p className="text-[11px] text-red-600">{error}</p>}
    </div>
  )
}
