import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher'
import { changeAndPersistLanguage } from '@/lib/i18n'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

export const OwnerLoginPage = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('owner@kothrud-arena.in')
  const [password, setPassword] = useState('TurfOS@2026')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data?.detail?.message || t('validation.invalidCredentials'))
      }
      const data = await res.json()
      localStorage.setItem('turfos_token', data.access_token)
      if (data.preferred_language) {
        await changeAndPersistLanguage(data.preferred_language)
      }
      navigate('/owner/dashboard')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('validation.loginFailed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAFAFA] p-4">
      <div className="mb-4 flex w-full max-w-md justify-end">
        <LanguageSwitcher />
      </div>
      <Card className="w-full max-w-md space-y-5">
        <div className="flex items-center gap-3">
          <img src="/icons/icon.svg" alt={t('app.name')} className="h-9 w-9 rounded-md" />
          <div>
            <h1 className="text-lg font-semibold text-brand-forest">{t('auth.title')}</h1>
            <p className="text-xs text-brand-stone">{t('auth.subtitle')}</p>
          </div>
        </div>

        {error && (
          <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-brand-stone">{t('auth.emailLabel')}</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-brand-mist px-3 text-sm focus:border-brand-olive focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-brand-stone">{t('auth.passwordLabel')}</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-brand-mist px-3 text-sm focus:border-brand-olive focus:outline-none"
            />
          </div>
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t('auth.signingIn') : t('auth.signInBtn')}
          </Button>
        </form>
      </Card>
    </div>
  )
}
