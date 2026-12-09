import React, { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Bell, Building2, CalendarClock, CreditCard, Globe, RotateCcw, Sparkles } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type SettingsSection = 'profile' | 'localization' | 'booking' | 'cancellation' | 'payments' | 'notifications' | 'subscription'

export const OwnerSettingsPage = () => {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const [section, setSection] = useState<SettingsSection>('profile')
  const [saved, setSaved] = useState(false)

  const { data: settings } = useQuery({
    queryKey: ['owner-settings'],
    queryFn: async () => (await fetch(`${API_BASE}/owner/settings`, { headers })).json(),
  })

  // Profile
  const [displayName, setDisplayName] = useState('')
  const [tagline, setTagline] = useState('')
  const [logoUrl, setLogoUrl] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [primaryColor, setPrimaryColor] = useState('#18330C')

  // Booking Rules
  const [slotDuration, setSlotDuration] = useState(60)
  const [advanceDays, setAdvanceDays] = useState(30)
  const [allowSelfBook, setAllowSelfBook] = useState(true)

  // Cancellation
  const [cancelAllowed, setCancelAllowed] = useState(true)
  const [freeCancelHours, setFreeCancelHours] = useState(24)

  // Payments
  const [upiId, setUpiId] = useState('')
  const [allowPayAtVenue, setAllowPayAtVenue] = useState(true)
  const [advancePct, setAdvancePct] = useState(0)

  useEffect(() => {
    if (!settings) return
    setDisplayName(settings.profile?.display_name || '')
    setTagline(settings.profile?.tagline || '')
    setLogoUrl(settings.profile?.logo_url || '')
    setContactPhone(settings.profile?.contact_phone || '')
    setPrimaryColor(settings.profile?.primary_brand_color || '#18330C')
    setSlotDuration(settings.booking?.slot_duration_minutes ?? 60)
    setAdvanceDays(settings.booking?.advance_booking_days ?? 30)
    setAllowSelfBook(settings.booking?.allow_self_booking ?? true)
    setCancelAllowed(settings.cancellation?.cancellation_allowed ?? true)
    setFreeCancelHours(settings.cancellation?.free_cancellation_hours ?? 24)
    setUpiId(settings.payments?.upi_id || '')
    setAllowPayAtVenue(settings.payments?.allow_pay_at_venue ?? true)
    setAdvancePct(settings.payments?.advance_percentage ?? 0)
  }, [settings])

  const saveSection = useMutation({
    mutationFn: async ({ sec, data }: { sec: string; data: Record<string, unknown> }) => {
      const res = await fetch(`${API_BASE}/owner/settings`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ section: sec, data }),
      })
      if (!res.ok) throw new Error('Failed to save settings')
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['owner-settings'] })
      qc.invalidateQueries({ queryKey: ['owner-branding'] })
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    },
  })

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') setLogoUrl(reader.result)
    }
    reader.readAsDataURL(file)
  }

  const navItems: { key: SettingsSection; label: string; icon: React.ElementType }[] = [
    { key: 'profile', label: t('settings.nav.profile'), icon: Building2 },
    { key: 'localization', label: t('settings.nav.localization'), icon: Globe },
    { key: 'booking', label: t('settings.nav.booking'), icon: CalendarClock },
    { key: 'cancellation', label: t('settings.nav.cancellation'), icon: RotateCcw },
    { key: 'payments', label: t('settings.nav.payments'), icon: CreditCard },
    { key: 'notifications', label: t('settings.nav.notifications'), icon: Bell },
    { key: 'subscription', label: t('settings.nav.subscription'), icon: Sparkles },
  ]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('settings.title')}</h1>
        <p className="text-xs text-brand-stone">{t('settings.subtitle')}</p>
      </div>

      {saved && (
        <div className="rounded-md bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
          {t('settings.savedSuccess')}
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-4">
        {/* Left Settings Navigation */}
        <Card className="h-fit p-2">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.key}
                  onClick={() => setSection(item.key)}
                  className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors ${
                    section === item.key ? 'bg-brand-forest text-white' : 'text-brand-forest hover:bg-brand-mist/20'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </nav>
        </Card>

        {/* Right Content Area */}
        <Card className="md:col-span-3">
          {section === 'profile' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                saveSection.mutate({
                  sec: 'profile',
                  data: { display_name: displayName, tagline, logo_url: logoUrl, contact_phone: contactPhone, primary_brand_color: primaryColor },
                })
              }}
              className="space-y-4"
            >
              <h2 className="text-sm font-semibold">{t('settings.profileTitle')}</h2>
              <FormField label={t('settings.displayNameLabel')} required helperText={t('settings.displayNameHelper')}>
                <input required maxLength={60} value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('settings.taglineLabel')} optional>
                <input maxLength={100} placeholder={t('settings.taglinePlaceholder')} value={tagline} onChange={(e) => setTagline(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('settings.logoLabel')} optional>
                <div className="flex items-center gap-4">
                  <img src={logoUrl || '/icons/icon.svg'} alt={t('settings.logoLabel')} className="h-12 w-12 rounded-md border border-brand-mist/50 object-contain p-1" />
                  <input type="file" accept="image/*" onChange={handleLogoFile} className="text-xs" />
                </div>
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={t('settings.contactPhoneLabel')} optional>
                  <input placeholder={t('customers.mobilePlaceholder')} value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('settings.brandColorLabel')} optional>
                  <input type="color" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} className="h-9 w-20 rounded-md border border-brand-mist p-1" />
                </FormField>
              </div>
              <Button type="submit" disabled={saveSection.isPending}>{t('common.saveChanges')}</Button>
            </form>
          )}

          {section === 'booking' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                saveSection.mutate({
                  sec: 'booking',
                  data: { slot_duration_minutes: Number(slotDuration), advance_booking_days: Number(advanceDays), allow_self_booking: allowSelfBook },
                })
              }}
              className="space-y-4"
            >
              <h2 className="text-sm font-semibold">{t('settings.bookingTitle')}</h2>
              <FormField label={t('settings.slotDurationLabel')} helperText={t('settings.slotDurationHelper')}>
                <input type="number" min={30} step={30} value={slotDuration} onChange={(e) => setSlotDuration(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('settings.advanceWindowLabel')} helperText={t('settings.advanceWindowHelper')}>
                <input type="number" min={1} max={180} value={advanceDays} onChange={(e) => setAdvanceDays(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={allowSelfBook} onChange={(e) => setAllowSelfBook(e.target.checked)} />
                <span>{t('settings.allowSelfBooking')}</span>
              </label>
              <Button type="submit" disabled={saveSection.isPending}>{t('settings.saveBookingRules')}</Button>
            </form>
          )}

          {section === 'cancellation' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                saveSection.mutate({
                  sec: 'cancellation',
                  data: { cancellation_allowed: cancelAllowed, free_cancellation_hours: Number(freeCancelHours) },
                })
              }}
              className="space-y-4"
            >
              <h2 className="text-sm font-semibold">{t('settings.cancellationTitle')}</h2>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={cancelAllowed} onChange={(e) => setCancelAllowed(e.target.checked)} />
                <span>{t('settings.allowCancellations')}</span>
              </label>
              <FormField label={t('settings.freeCancelWindowLabel')}>
                <input type="number" min={0} value={freeCancelHours} onChange={(e) => setFreeCancelHours(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <Button type="submit" disabled={saveSection.isPending}>{t('settings.savePolicy')}</Button>
            </form>
          )}

          {section === 'payments' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                saveSection.mutate({
                  sec: 'payments',
                  data: { upi_id: upiId, allow_pay_at_venue: allowPayAtVenue, advance_percentage: Number(advancePct) },
                })
              }}
              className="space-y-4"
            >
              <h2 className="text-sm font-semibold">{t('settings.paymentsTitle')}</h2>
              <FormField label={t('settings.upiIdLabel')} optional>
                <input placeholder={t('settings.upiIdPlaceholder')} value={upiId} onChange={(e) => setUpiId(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('settings.advancePctLabel')} helperText={t('settings.advancePctHelper')}>
                <input type="number" min={0} max={100} value={advancePct} onChange={(e) => setAdvancePct(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={allowPayAtVenue} onChange={(e) => setAllowPayAtVenue(e.target.checked)} />
                <span>{t('settings.enablePayAtTurf')}</span>
              </label>
              <Button type="submit" disabled={saveSection.isPending}>{t('settings.savePaymentSettings')}</Button>
            </form>
          )}

          {section === 'localization' && (
            <div className="space-y-4">
              <h2 className="text-sm font-semibold">{t('settings.localizationTitle')}</h2>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-mist/50 bg-[#F8F9F7] p-3.5">
                <div>
                  <p className="text-xs text-brand-stone">{t('settings.appLanguageLabel')}</p>
                  <p className="mt-0.5 text-xs text-brand-stone">{t('settings.localizationHint')}</p>
                </div>
                <LanguageSwitcher />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-brand-mist/50 bg-[#F8F9F7] p-3.5">
                  <p className="text-xs text-brand-stone">{t('settings.defaultCurrencyLabel')}</p>
                  <p className="mt-1 text-sm font-semibold">{settings?.localization?.currency || 'INR'} (₹)</p>
                </div>
                <div className="rounded-lg border border-brand-mist/50 bg-[#F8F9F7] p-3.5">
                  <p className="text-xs text-brand-stone">{t('settings.timezoneLabel')}</p>
                  <p className="mt-1 text-sm font-semibold">{settings?.localization?.timezone || 'Asia/Kolkata'}</p>
                </div>
              </div>
            </div>
          )}

          {section === 'notifications' && (
            <div className="space-y-4">
              <h2 className="text-sm font-semibold">{t('settings.notificationsTitle')}</h2>
              <div className="space-y-2.5 text-sm">
                <div className="flex items-center justify-between rounded-lg border border-brand-mist/50 px-4 py-3">
                  <div>
                    <p className="font-medium">{t('settings.inAppAlerts')}</p>
                    <p className="text-xs text-brand-stone">{t('settings.inAppAlertsDesc')}</p>
                  </div>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">{t('common.active')}</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-brand-mist/50 px-4 py-3">
                  <div>
                    <p className="font-medium">{t('settings.emailConfirmations')}</p>
                    <p className="text-xs text-brand-stone">{t('settings.emailConfirmationsDesc')}</p>
                  </div>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">{t('common.active')}</span>
                </div>
              </div>
            </div>
          )}

          {section === 'subscription' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">{t('settings.subscriptionTitle')}</h2>
                <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold uppercase text-emerald-700">
                  {t(`statuses.${settings?.subscription?.status || 'ACTIVE'}`, { defaultValue: settings?.subscription?.status || 'ACTIVE' })}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-brand-mist/50 bg-[#F8F9F7] p-3.5">
                  <p className="text-xs text-brand-stone">{t('settings.businessSlugLabel')}</p>
                  <p className="mt-1 text-sm font-semibold">{settings?.subscription?.slug || 'kothrud-arena'}</p>
                </div>
                <div className="rounded-lg border border-brand-mist/50 bg-[#F8F9F7] p-3.5">
                  <p className="text-xs text-brand-stone">{t('settings.publicBookingUrlLabel')}</p>
                  <p className="mt-1 text-sm font-semibold text-brand-olive">/book/{settings?.subscription?.slug || 'kothrud-arena'}</p>
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
