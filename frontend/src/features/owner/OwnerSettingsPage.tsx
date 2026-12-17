import React, { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Bell, Building2, CalendarClock, CreditCard, Globe, RotateCcw, Sparkles } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher'
import { apiFetch } from '@/lib/api'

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
    queryFn: async () => (await apiFetch(`${API_BASE}/owner/settings`, { headers })).json(),
  })
  const payoutStatus = useQuery({
    queryKey: ['owner-route-payout-status'],
    enabled: section === 'payments',
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/owner/payments/route/status`, { headers })
      if (!res.ok) throw new Error(t('settings.payoutStatusError'))
      return res.json()
    },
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
  const [legalBusinessName, setLegalBusinessName] = useState('')
  const [businessType, setBusinessType] = useState('individual')
  const [payoutEmail, setPayoutEmail] = useState('')
  const [payoutPhone, setPayoutPhone] = useState('')
  const [accountHolderName, setAccountHolderName] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [ifsc, setIfsc] = useState('')
  const [pan, setPan] = useState('')
  const [termsAccepted, setTermsAccepted] = useState(false)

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
      const res = await apiFetch(`${API_BASE}/owner/settings`, {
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

  const onboardPayout = useMutation({
    mutationFn: async () => {
      const res = await apiFetch(`${API_BASE}/owner/payments/route/onboard`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          legal_business_name: legalBusinessName,
          business_type: businessType,
          email: payoutEmail,
          phone: payoutPhone,
          account_holder_name: accountHolderName,
          account_number: accountNumber,
          ifsc,
          pan: pan || null,
          terms_accepted: termsAccepted,
        }),
      })
      if (!res.ok) {
        const errorBody = await res.json().catch(() => ({}))
        throw new Error(errorBody?.detail?.message || t('settings.payoutOnboardingError'))
      }
      return res.json()
    },
    onSuccess: () => {
      setAccountNumber('')
      setIfsc('')
      setPan('')
      setTermsAccepted(false)
      qc.invalidateQueries({ queryKey: ['owner-route-payout-status'] })
      qc.invalidateQueries({ queryKey: ['owner-settings'] })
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
            <div className="space-y-7">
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

              <section className="space-y-4 border-t border-brand-mist/50 pt-6">
                <div>
                  <h3 className="text-sm font-semibold">{t('settings.payoutSetupTitle')}</h3>
                  <p className="mt-1 text-xs leading-5 text-brand-stone">{t('settings.payoutSetupDescription')}</p>
                </div>
                {payoutStatus.isLoading ? (
                  <p role="status" className="text-sm text-brand-stone">{t('settings.payoutStatusLoading')}</p>
                ) : payoutStatus.isError ? (
                  <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">
                    {t('settings.payoutStatusError')}
                  </p>
                ) : (
                  <div className="rounded-lg border border-brand-mist/50 bg-[#F8F9F7] p-3.5">
                    <p className="text-xs text-brand-stone">{t('settings.payoutStatusLabel')}</p>
                    <p className="mt-1 text-sm font-semibold">
                      {t(`settings.payoutStatuses.${payoutStatus.data?.payout_status || 'NOT_CONFIGURED'}`)}
                      {payoutStatus.data?.account_last4 ? ` ···· ${payoutStatus.data.account_last4}` : ''}
                    </p>
                    <p className={`mt-1 text-xs ${payoutStatus.data?.payments_available ? 'text-emerald-700' : 'text-amber-800'}`}>
                      {t(payoutStatus.data?.payments_available ? 'settings.onlinePaymentsReady' : 'settings.onlinePaymentsNotReady')}
                    </p>
                  </div>
                )}

                {payoutStatus.data?.payout_status === 'NOT_CONFIGURED' && (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault()
                      onboardPayout.mutate()
                    }}
                    className="space-y-4 rounded-lg border border-brand-mist/50 p-4"
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormField label={t('settings.legalBusinessName')} required>
                        <input required minLength={4} maxLength={200} value={legalBusinessName} onChange={(e) => setLegalBusinessName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                      </FormField>
                      <FormField label={t('settings.businessType')} required>
                        <select required value={businessType} onChange={(e) => setBusinessType(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist bg-white px-3 text-sm">
                          <option value="individual">{t('settings.businessTypes.individual')}</option>
                          <option value="proprietorship">{t('settings.businessTypes.proprietorship')}</option>
                          <option value="partnership">{t('settings.businessTypes.partnership')}</option>
                          <option value="llp">{t('settings.businessTypes.llp')}</option>
                          <option value="private_limited">{t('settings.businessTypes.private_limited')}</option>
                          <option value="public_limited">{t('settings.businessTypes.public_limited')}</option>
                          <option value="trust">{t('settings.businessTypes.trust')}</option>
                          <option value="society">{t('settings.businessTypes.society')}</option>
                        </select>
                      </FormField>
                      <FormField label={t('settings.payoutEmail')} required>
                        <input required type="email" autoComplete="email" value={payoutEmail} onChange={(e) => setPayoutEmail(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                      </FormField>
                      <FormField label={t('settings.payoutPhone')} required>
                        <input required type="tel" autoComplete="tel" value={payoutPhone} onChange={(e) => setPayoutPhone(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                      </FormField>
                      <FormField label={t('settings.accountHolderName')} required>
                        <input required minLength={4} maxLength={120} autoComplete="name" value={accountHolderName} onChange={(e) => setAccountHolderName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                      </FormField>
                      <FormField label={t('settings.bankAccountNumber')} required>
                        <input required minLength={5} maxLength={20} autoComplete="off" inputMode="numeric" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                      </FormField>
                      <FormField label={t('settings.ifscCode')} required>
                        <input required maxLength={11} autoCapitalize="characters" autoComplete="off" value={ifsc} onChange={(e) => setIfsc(e.target.value.toUpperCase())} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                      </FormField>
                      <FormField label={t('settings.panNumber')} optional helperText={t('settings.panHelper')}>
                        <input maxLength={10} autoCapitalize="characters" autoComplete="off" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                      </FormField>
                    </div>
                    <label className="flex items-start gap-2 text-xs leading-5">
                      <input required type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} className="mt-1" />
                      <span>{t('settings.acceptRouteTerms')}</span>
                    </label>
                    {onboardPayout.isError && (
                      <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">
                        {onboardPayout.error.message}
                      </p>
                    )}
                    {onboardPayout.isSuccess && (
                      <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                        {t('settings.payoutSubmitted')}
                      </p>
                    )}
                    <Button type="submit" disabled={onboardPayout.isPending}>
                      {onboardPayout.isPending ? t('settings.payoutSubmitting') : t('settings.submitPayoutDetails')}
                    </Button>
                  </form>
                )}
              </section>
            </div>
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
