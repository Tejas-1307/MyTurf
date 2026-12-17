import React, { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  MapPin,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher'
import { OfflineBanner } from '@/components/layout/OfflineBanner'
import { formatCurrency } from '@/lib/formatters'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

const localDateString = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const dateChoices = (language: string) =>
  Array.from({ length: 7 }, (_, index) => {
    const date = new Date()
    date.setDate(date.getDate() + index)
    return {
      value: localDateString(date),
      weekday: new Intl.DateTimeFormat(language, { weekday: 'short' }).format(date),
      day: new Intl.DateTimeFormat(language, { day: 'numeric' }).format(date),
      month: new Intl.DateTimeFormat(language, { month: 'short' }).format(date),
    }
  })

const formatBookingDate = (value: string, language: string) => {
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat(language, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(year, month - 1, day, 12))
}

interface PublicPart {
  id: string
  name: string
  part_index: number
}

interface PublicSport {
  id: string
  name: string
}

interface PublicPricingRule {
  sport_id: string | null
  price_mode: 'HOURLY' | 'DAILY'
  hourly_rate: number
  daily_rate: number | null
  currency: string
}

interface PublicGround {
  id: string
  venue_id: string
  name: string
  parts: PublicPart[]
  sports: PublicSport[]
  pricing_rules: PublicPricingRule[]
}

interface PublicTenantData {
  tenant: {
    id: string
    name: string
    tagline?: string
    logo_url?: string
    currency: string
    timezone?: string
    primary_brand_color?: string
    labels?: Record<string, string>
    features?: Record<string, boolean>
  }
  venues: Array<{ id: string; name: string; city: string }>
  grounds: PublicGround[]
  qr?: { title: string; preselected_ground_id: string | null }
}

interface PublicSlot {
  start_time: string
  end_time: string
  status: string
}

interface BookingQuote {
  price_mode: 'HOURLY' | 'DAILY'
  rate: number
  hourly_rate: number
  daily_rate: number | null
  parts: number
  hours: number
  days: number
  total_amount: number
  currency: string
}

interface PaymentCheckout {
  reference: string
  booking_id: string
  payment_status: string
  amount_paise: number
  currency: string
  provider_order_id: string
  key_id: string
  public_status_token: string
  hold_expires_at: string | null
  customer: { name: string; email: string | null; phone: string }
  business_name: string
}

interface PaymentStatus {
  payment_status: string
  booking_status: string
  reference: string
  final_amount: number
  hold_expires_at: string | null
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void }
  }
}

let razorpayScriptPromise: Promise<void> | null = null

const loadRazorpayCheckout = () => {
  if (window.Razorpay) return Promise.resolve()
  if (!razorpayScriptPromise) {
    razorpayScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
      )
      const script = existing || document.createElement('script')
      script.src = 'https://checkout.razorpay.com/v1/checkout.js'
      script.async = true
      script.onload = () => resolve()
      script.onerror = () => {
        script.remove()
        razorpayScriptPromise = null
        reject(new Error('Payment checkout could not be loaded. Please try again.'))
      }
      if (!existing) document.body.appendChild(script)
    })
  }
  return razorpayScriptPromise
}

export const CustomerBookingPage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const { slug, token } = useParams()
  const qc = useQueryClient()
  const [selectedDate, setSelectedDate] = useState(() => localDateString(new Date()))
  const [selectedVenueId, setSelectedVenueId] = useState('')
  const [selectedGroundId, setSelectedGroundId] = useState<string>('')
  const [selectedSportId, setSelectedSportId] = useState<string>('')
  const [selectedPartIds, setSelectedPartIds] = useState<string[]>([])
  const [durationHours, setDurationHours] = useState(1)
  const [selectedSlot, setSelectedSlot] = useState<{ start_time: string; end_time: string } | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [confirmed, setConfirmed] = useState<{
    reference: string
    final_amount: number
    payment_method: 'ONLINE' | 'PAY_AT_VENUE'
  } | null>(null)
  const [checkout, setCheckout] = useState<PaymentCheckout | null>(null)
  const [paymentError, setPaymentError] = useState('')
  const [currentTime, setCurrentTime] = useState(Date.now())
  const [error, setError] = useState('')

  const { data: tenantData, isLoading, isError: tenantError } = useQuery<PublicTenantData>({
    queryKey: ['public-booking-entry', slug, token],
    queryFn: async () => {
      const endpoint = token ? `${API_BASE}/public/qr/${token}` : `${API_BASE}/public/tenants/${slug || 'kothrud-arena'}`
      const res = await fetch(endpoint)
      if (!res.ok) throw new Error(t('validation.notFound'))
      return res.json()
    },
  })

  const qrGround = tenantData?.grounds?.find(
    (ground) => ground.id === tenantData.qr?.preselected_ground_id,
  )
  const activeVenueId =
    selectedVenueId || qrGround?.venue_id || tenantData?.venues?.[0]?.id || ''
  const venueGrounds = tenantData?.grounds?.filter((ground) => ground.venue_id === activeVenueId) ?? []
  const selectedVenueGround = venueGrounds.find((ground) => ground.id === selectedGroundId)
  const activeGroundId =
    selectedVenueGround?.id ||
    (qrGround?.venue_id === activeVenueId ? qrGround.id : '') ||
    venueGrounds[0]?.id ||
    ''
  const activeGround = tenantData?.grounds?.find((ground: PublicGround) => ground.id === activeGroundId)
  const publicLabels = tenantData?.tenant?.labels ?? {}
  const fieldLabel = (key: string, translationKey: string) =>
    publicLabels[key] || t(translationKey)
  const primaryColor = tenantData?.tenant?.primary_brand_color || '#18330C'
  const onlineBookingEnabled = tenantData?.tenant?.features?.online_booking !== false
  const onlinePaymentsEnabled = tenantData?.tenant?.features?.online_payments === true
  const payAtVenueEnabled = tenantData?.tenant?.features?.pay_at_venue !== false
  const activeSportId = selectedSportId || activeGround?.sports?.[0]?.id || ''
  const activePricingRule =
    activeGround?.pricing_rules?.find((rule) => rule.sport_id === activeSportId) ||
    activeGround?.pricing_rules?.find((rule) => rule.sport_id === null) ||
    activeGround?.pricing_rules?.[0]
  const activePriceMode = activePricingRule?.price_mode || 'HOURLY'
  const dateOptions = dateChoices(lang)

  const { data: availData, isLoading: availabilityLoading, isError: availabilityError } = useQuery({
    queryKey: ['availability', tenantData?.tenant?.id, activeGroundId, selectedDate, selectedPartIds],
    enabled: Boolean(onlineBookingEnabled && tenantData?.tenant?.id && activeGroundId),
    queryFn: async () => {
      if (!tenantData) throw new Error(t('validation.notFound'))
      const params = new URLSearchParams({
        tenant_id: tenantData.tenant.id,
        ground_id: activeGroundId,
        target_date: selectedDate,
      })
      selectedPartIds.forEach((partId) => params.append('part_ids', partId))
      const res = await fetch(`${API_BASE}/availability?${params}`)
      if (!res.ok) throw new Error(t('validation.loadFailed'))
      return res.json()
    },
  })

  const slots: PublicSlot[] = availData?.slots ?? []
  const selectedSlotIndex = selectedSlot
    ? slots.findIndex((slot) => slot.start_time === selectedSlot.start_time)
    : -1
  let maxConsecutiveHours = 0
  if (selectedSlotIndex >= 0) {
    for (const slot of slots.slice(selectedSlotIndex, selectedSlotIndex + 6)) {
      if (slot.status !== 'AVAILABLE') break
      maxConsecutiveHours += 1
    }
  }
  const durationOptions = Array.from(
    { length: Math.max(1, maxConsecutiveHours) },
    (_, index) => index + 1,
  )
  const selectedRange =
    selectedSlotIndex >= 0
      ? activePriceMode === 'DAILY'
        ? selectedSlotIndex === 0 ? slots : []
        : slots.slice(selectedSlotIndex, selectedSlotIndex + durationHours)
      : []
  const selectionAvailable =
    selectedRange.length > 0 &&
    (activePriceMode === 'DAILY' || selectedRange.length === durationHours) &&
    selectedRange.every((slot) => slot.status === 'AVAILABLE')
  const fullDayAvailable = slots.length > 0 && slots.every((slot) => slot.status === 'AVAILABLE')
  const availableSlotCount = slots.filter((slot) => slot.status === 'AVAILABLE').length
  const selectedSlotEnd = selectedRange.length
    ? selectedRange[selectedRange.length - 1].end_time
    : ''
  const groupedSlots = [
    { key: 'morning', slots: slots.filter((slot) => Number(slot.start_time.slice(11, 13)) < 12) },
    {
      key: 'afternoon',
      slots: slots.filter((slot) => {
        const hour = Number(slot.start_time.slice(11, 13))
        return hour >= 12 && hour < 17
      }),
    },
    { key: 'evening', slots: slots.filter((slot) => Number(slot.start_time.slice(11, 13)) >= 17) },
  ].filter((group) => group.slots.length > 0)
  const selectedEndTime = selectionAvailable
    ? selectedRange[selectedRange.length - 1].end_time
    : ''

  const { data: quote, isLoading: quoteLoading, isError: quoteError } = useQuery<BookingQuote>({
    queryKey: [
      'booking-quote',
      tenantData?.tenant?.id,
      activeGroundId,
      activeSportId,
      selectedPartIds,
      selectedSlot?.start_time,
      selectedEndTime,
    ],
    enabled: Boolean(selectionAvailable && tenantData?.tenant?.id && activeGroundId),
    queryFn: async () => {
      if (!tenantData) throw new Error(t('validation.notFound'))
      const res = await fetch(`${API_BASE}/bookings/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_id: tenantData.tenant.id,
          ground_id: activeGroundId,
          sport_id: activeSportId || null,
          part_ids: selectedPartIds,
          start_time: selectedSlot?.start_time,
          end_time: selectedEndTime,
        }),
      })
      if (!res.ok) throw new Error(t('validation.loadFailed'))
      return res.json()
    },
  })

  const idempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null)
  const getBookingPayload = () => {
    if (!tenantData || !selectedSlot || !activeGround || !selectionAvailable || !quote) {
      throw new Error(t('validation.selectSlotFirst'))
    }
    return {
      tenant_id: tenantData.tenant.id,
      venue_id: activeGround.venue_id,
      ground_id: activeGround.id,
      part_ids: selectedPartIds,
      sport_id: activeSportId || null,
      start_time: selectedSlot.start_time,
      end_time: selectedEndTime,
      customer_name: customerName,
      customer_phone: customerPhone,
      customer_email: customerEmail || null,
      source: token ? 'QR' : 'DIRECT_LINK',
    }
  }
  const getIdempotencyKey = (payload: ReturnType<typeof getBookingPayload>) => {
    const fingerprint = JSON.stringify(payload)
    if (!idempotencyRef.current || idempotencyRef.current.fingerprint !== fingerprint) {
      idempotencyRef.current = { fingerprint, key: crypto.randomUUID() }
    }
    return idempotencyRef.current.key
  }

  const openCheckout = async (data: PaymentCheckout) => {
    try {
      await loadRazorpayCheckout()
      if (!window.Razorpay) throw new Error('Checkout unavailable')
      new window.Razorpay({
        key: data.key_id,
        amount: data.amount_paise,
        currency: data.currency,
        order_id: data.provider_order_id,
        name: data.business_name,
        description: data.reference,
        prefill: data.customer,
        notes: { booking_id: data.booking_id },
        theme: { color: primaryColor },
        method: { upi: true },
        handler: () => {
          void qc.invalidateQueries({ queryKey: ['payment-status', data.public_status_token] })
        },
        modal: {
          ondismiss: () => {
            void qc.invalidateQueries({ queryKey: ['payment-status', data.public_status_token] })
          },
        },
      }).open()
    } catch {
      setPaymentError(t('publicBooking.checkoutLoadError'))
    }
  }

  const payAtVenue = useMutation({
    mutationFn: async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      setError('')
      const res = await fetch(`${API_BASE}/public/bookings/self-book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(getBookingPayload()),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.detail?.message || t('validation.bookingConflict'))
      }
      return res.json()
    },
    onSuccess: (data) => {
      setConfirmed({ ...data, payment_method: 'PAY_AT_VENUE' })
      qc.invalidateQueries({ queryKey: ['availability'] })
    },
    onError: (err: Error) => setError(err.message),
  })

  const createCheckout = useMutation({
    mutationFn: async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      setError('')
      setPaymentError('')
      const payload = getBookingPayload()
      const res = await fetch(`${API_BASE}/public/bookings/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, idempotency_key: getIdempotencyKey(payload) }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.detail?.message || t('validation.bookingConflict'))
      }
      return res.json() as Promise<PaymentCheckout>
    },
    onSuccess: async (data) => {
      setCheckout(data)
      setPaymentError('')
      qc.invalidateQueries({ queryKey: ['availability'] })
      await openCheckout(data)
    },
    onError: (err: Error) => setError(err.message),
  })

  const paymentStatus = useQuery<PaymentStatus>({
    queryKey: ['payment-status', checkout?.public_status_token],
    enabled: Boolean(checkout?.public_status_token),
    queryFn: async () => {
      if (!checkout) throw new Error(t('publicBooking.paymentStatusError'))
      const res = await fetch(
        `${API_BASE}/public/payments/status/${encodeURIComponent(checkout.public_status_token)}`,
      )
      if (!res.ok) throw new Error(t('publicBooking.paymentStatusError'))
      return res.json()
    },
    refetchInterval: (query) => {
      const status = query.state.data?.payment_status
      return ['PAID', 'REFUND_PENDING', 'REFUNDED', 'FAILED'].includes(status || '')
        ? false
        : query.state.data?.booking_status === 'EXPIRED'
          ? 10000
          : 2000
    },
  })

  useEffect(() => {
    if (!checkout) return
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [checkout])

  useEffect(() => {
    const status = paymentStatus.data
    if (status?.payment_status === 'PAID' && status.booking_status === 'CONFIRMED') {
      setConfirmed({
        reference: status.reference,
        final_amount: status.final_amount,
        payment_method: 'ONLINE',
      })
      setCheckout(null)
      qc.invalidateQueries({ queryKey: ['availability'] })
    }
  }, [paymentStatus.data, qc])

  const handleBookingSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    if (submitter?.value === 'pay-at-venue') {
      payAtVenue.mutate(event)
    } else if (onlinePaymentsEnabled) {
      createCheckout.mutate(event)
    } else {
      event.preventDefault()
    }
  }
  const remainingHoldSeconds = checkout?.hold_expires_at
    ? Math.max(0, Math.ceil((Date.parse(checkout.hold_expires_at) - currentTime) / 1000))
    : null
  const holdCountdown = remainingHoldSeconds === null
    ? ''
    : `${Math.floor(remainingHoldSeconds / 60)}:${String(remainingHoldSeconds % 60).padStart(2, '0')}`

  if (isLoading) return <p className="p-6 text-sm text-brand-stone">{t('publicBooking.loadingTurf')}</p>
  if (tenantError || !tenantData) {
    return <p className="p-6 text-sm text-red-700">{t('validation.notFound')}</p>
  }

  return (
    <div className="min-h-screen bg-[#F5F7F4] text-brand-forest">
      <OfflineBanner />
      <header className="sticky top-0 z-30 border-b border-brand-mist/40 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {tenantData.tenant.logo_url ? (
              <img
                src={tenantData.tenant.logo_url}
                alt={`${tenantData.tenant.name} ${t('publicBooking.logoAlt')}`}
                className="h-10 w-10 shrink-0 rounded-md object-contain"
              />
            ) : (
              <div
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-sm font-bold text-white"
                style={{ backgroundColor: primaryColor }}
                aria-hidden="true"
              >
                {tenantData.tenant.name.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold sm:text-lg" style={{ color: primaryColor }}>
                {tenantData.tenant.name}
              </h1>
              <p className="hidden truncate text-xs text-brand-stone sm:block">
                {tenantData.tenant.tagline || tenantData?.venues?.[0]?.city || ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            <span className="hidden items-center gap-1.5 text-xs font-medium text-brand-stone sm:inline-flex">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {t('publicBooking.secureBooking')}
            </span>
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-5 sm:px-6 sm:py-8">
        {confirmed ? (
          <Card className="mx-auto max-w-xl space-y-4 py-10 text-center sm:py-14">
            <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-50">
              <CheckCircle2 className="h-9 w-9 text-emerald-700" aria-hidden="true" />
            </div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
              {t('publicBooking.bookingConfirmed')}
            </p>
            <h2 className="text-2xl font-bold">{t('publicBooking.bookedTitle')}</h2>
            <p className="text-sm text-brand-stone">{t('publicBooking.confirmationMessage')}</p>
            <div className="mx-auto grid max-w-sm gap-3 rounded-xl bg-[#F5F7F4] p-4 text-left sm:grid-cols-2">
              <div>
                <p className="text-xs text-brand-stone">{t('publicBooking.referenceLabel')}</p>
                <p className="mt-1 font-semibold">{confirmed.reference}</p>
              </div>
              <div>
                <p className="text-xs text-brand-stone">
                  {t(confirmed.payment_method === 'ONLINE' ? 'publicBooking.amountPaid' : 'publicBooking.amountDueAtTurf')}
                </p>
                <p className="mt-1 font-semibold">{formatCurrency(confirmed.final_amount, lang)}</p>
              </div>
            </div>
            <Button
              variant="outline"
              style={{ borderColor: primaryColor, color: primaryColor }}
              onClick={() => {
                setConfirmed(null)
                setSelectedSlot(null)
                setSelectedDate(localDateString(new Date()))
              }}
            >
              {t('publicBooking.bookAnotherSlot')}
            </Button>
          </Card>
        ) : !onlineBookingEnabled ? (
          <Card className="mx-auto max-w-xl py-10 text-center">
            <h2 className="font-semibold">{t('publicBooking.bookingUnavailableTitle')}</h2>
            <p className="mt-2 text-sm text-brand-stone">{t('publicBooking.bookingUnavailableDescription')}</p>
          </Card>
        ) : (
          <>
            <section
              className="relative isolate overflow-hidden rounded-2xl px-5 py-7 text-white shadow-lg sm:px-8 sm:py-9"
              style={{ background: `linear-gradient(115deg, ${primaryColor}, #12231a 88%)` }}
            >
              <div className="pointer-events-none absolute -right-10 -top-20 h-64 w-64 rounded-full border border-white/10" />
              <div className="pointer-events-none absolute -right-2 -top-12 h-48 w-48 rounded-full border border-white/10" />
              <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
                <div className="max-w-2xl">
                  <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/85">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {tenantData.qr?.title || t('publicBooking.bookingExperience')}
                  </div>
                  <h2 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl">
                    {t('publicBooking.heroTitle', { name: tenantData.tenant.name })}
                  </h2>
                  <p className="mt-2 max-w-xl text-sm leading-6 text-white/75 sm:text-base">
                    {t('publicBooking.heroDescription')}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-sm text-white/80">
                  <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {tenantData.venues.find((venue) => venue.id === activeVenueId)?.city ||
                      tenantData.venues[0]?.city ||
                      tenantData.tenant.timezone ||
                      ''}
                  </span>
                </div>
              </div>
              <div className="relative mt-7 grid grid-cols-3 gap-2 border-t border-white/15 pt-5 text-xs sm:max-w-lg sm:gap-4">
                {(['stepGame', 'stepTime', 'stepDetails'] as const).map((step, index) => {
                  const stepActive =
                    index === 0 ? !selectedSlot : index === 1 ? Boolean(selectedSlot) : Boolean(selectedSlot)
                  return (
                    <div key={step} className="flex items-center gap-2">
                      <span
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${
                          stepActive ? 'bg-white text-brand-forest' : 'border border-white/30 text-white/70'
                        }`}
                      >
                        {selectedSlot && index === 0 ? <Check className="h-3.5 w-3.5" /> : index + 1}
                      </span>
                      <span className={stepActive ? 'font-semibold text-white' : 'text-white/60'}>
                        {t(`publicBooking.${step}`)}
                      </span>
                    </div>
                  )
                })}
              </div>
            </section>

            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,0.8fr)]">
              <div className="space-y-5">
                <Card className="space-y-6 border-0 shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em]" style={{ color: primaryColor }}>
                        {t('publicBooking.stepOne')}
                      </p>
                      <h3 className="mt-1 text-xl font-bold">{t('publicBooking.chooseGame')}</h3>
                      <p className="mt-1 text-sm text-brand-stone">{t('publicBooking.chooseGameDescription')}</p>
                    </div>
                    {activeGround && (
                      <span className="rounded-full bg-[#F2F5EF] px-3 py-1 text-xs font-medium text-brand-forest">
                        {activeGround.name}
                      </span>
                    )}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    {tenantData.venues.length > 1 && (
                      <label className="block text-sm font-medium">
                        {fieldLabel('venue', 'publicBooking.venueLabel')}
                        <select
                          value={activeVenueId}
                          onChange={(event) => {
                            setSelectedVenueId(event.target.value)
                            setSelectedGroundId('')
                            setSelectedSportId('')
                            setSelectedPartIds([])
                            setSelectedSlot(null)
                            setError('')
                          }}
                          className="mt-2 h-11 w-full rounded-lg border border-brand-mist/70 bg-white px-3 text-sm font-normal shadow-sm focus:border-brand-olive focus:outline-none focus:ring-2 focus:ring-brand-olive/15"
                        >
                          {tenantData.venues.map((venue) => (
                            <option key={venue.id} value={venue.id}>
                              {venue.name}{venue.city ? ` · ${venue.city}` : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="block text-sm font-medium">
                      {fieldLabel('ground', 'publicBooking.groundLabel')}
                      <select
                        value={activeGroundId}
                        onChange={(event) => {
                          setSelectedGroundId(event.target.value)
                          setSelectedSportId('')
                          setSelectedPartIds([])
                          setSelectedSlot(null)
                          setError('')
                        }}
                        className="mt-2 h-11 w-full rounded-lg border border-brand-mist/70 bg-white px-3 text-sm font-normal shadow-sm focus:border-brand-olive focus:outline-none focus:ring-2 focus:ring-brand-olive/15"
                      >
                        {venueGrounds.map((ground) => (
                          <option key={ground.id} value={ground.id}>{ground.name}</option>
                        ))}
                      </select>
                    </label>
                    {activeGround && activeGround.sports.length > 0 && (
                      <label className="block text-sm font-medium">
                        {fieldLabel('sport', 'publicBooking.sportLabel')}
                        <select
                          value={activeSportId}
                          onChange={(event) => {
                            setSelectedSportId(event.target.value)
                            setSelectedSlot(null)
                            setError('')
                          }}
                          className="mt-2 h-11 w-full rounded-lg border border-brand-mist/70 bg-white px-3 text-sm font-normal shadow-sm focus:border-brand-olive focus:outline-none focus:ring-2 focus:ring-brand-olive/15"
                        >
                          {activeGround.sports.map((sport) => (
                            <option key={sport.id} value={sport.id}>{sport.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="block text-sm font-medium">
                      {fieldLabel('date', 'publicBooking.dateLabel')}
                      <span className="relative mt-2 block">
                        <CalendarDays className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-stone" aria-hidden="true" />
                        <input
                          type="date"
                          value={selectedDate}
                          onChange={(event) => {
                            setSelectedDate(event.target.value)
                            setSelectedSlot(null)
                            setError('')
                          }}
                          className="h-11 w-full rounded-lg border border-brand-mist/70 bg-white pl-10 pr-3 text-sm font-normal shadow-sm focus:border-brand-olive focus:outline-none focus:ring-2 focus:ring-brand-olive/15"
                        />
                      </span>
                    </label>
                  </div>

                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-brand-stone">
                      {t('publicBooking.quickDateLabel')}
                    </p>
                    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                      {dateOptions.map((option) => {
                        const selected = selectedDate === option.value
                        return (
                          <button
                            key={option.value}
                            type="button"
                            onClick={() => {
                              setSelectedDate(option.value)
                              setSelectedSlot(null)
                              setError('')
                            }}
                            aria-pressed={selected}
                            className={`flex min-w-[66px] flex-col items-center rounded-xl border px-3 py-2.5 transition-colors ${
                              selected
                                ? 'border-transparent text-white shadow-sm'
                                : 'border-brand-mist/60 bg-white text-brand-forest hover:border-brand-olive/60'
                            }`}
                            style={selected ? { backgroundColor: primaryColor } : undefined}
                          >
                            <span className="text-[11px] font-medium opacity-80">{option.weekday}</span>
                            <span className="mt-0.5 text-lg font-bold leading-6">{option.day}</span>
                            <span className="text-[11px] opacity-80">{option.month}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {activeGround && activeGround.parts.length > 0 && (
                    <fieldset>
                      <legend className="mb-2 text-sm font-semibold">
                        {fieldLabel('parts', 'publicBooking.partsLabel')}
                      </legend>
                      <div className="flex flex-wrap gap-2">
                        {[
                          { id: '', name: t('publicBooking.wholeGround') },
                          ...activeGround.parts.map((part) => ({ id: part.id, name: part.name })),
                        ].map((part) => {
                          const selected = part.id
                            ? selectedPartIds.includes(part.id)
                            : selectedPartIds.length === 0
                          return (
                            <button
                              key={part.id || 'whole'}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => {
                                setSelectedPartIds((current) => {
                                  if (!part.id) return []
                                  return current.includes(part.id)
                                    ? current.filter((id) => id !== part.id)
                                    : [...current, part.id]
                                })
                                setSelectedSlot(null)
                              }}
                              className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors ${
                                selected
                                  ? 'border-transparent text-white'
                                  : 'border-brand-mist/60 bg-white text-brand-forest hover:border-brand-olive/60'
                              }`}
                              style={selected ? { backgroundColor: primaryColor } : undefined}
                            >
                              {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                              {part.name}
                            </button>
                          )
                        })}
                      </div>
                    </fieldset>
                  )}
                </Card>

                <Card className="border-0 shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em]" style={{ color: primaryColor }}>
                        {t('publicBooking.stepTwo')}
                      </p>
                      <h3 className="mt-1 text-xl font-bold">{t('publicBooking.availableTimes')}</h3>
                      <p className="mt-1 text-sm text-brand-stone">
                        {formatBookingDate(selectedDate, lang)}
                      </p>
                    </div>
                    {!availabilityLoading && !availabilityError && slots.length > 0 && (
                      <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                        {t('publicBooking.availableCount', { count: availableSlotCount })}
                      </span>
                    )}
                  </div>

                  <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2 border-b border-brand-mist/40 pb-4 text-xs text-brand-stone">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                      {t('publicBooking.freeSlot')}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-brand-forest" />
                      {t('publicBooking.selectedSlot')}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                      {t('publicBooking.unavailableSlot')}
                    </span>
                  </div>

                  {availabilityLoading ? (
                    <div role="status" className="py-12 text-center">
                      <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-brand-mist border-t-brand-forest" />
                      <p className="mt-3 text-sm text-brand-stone">{t('publicBooking.loadingAvailability')}</p>
                    </div>
                  ) : availabilityError ? (
                    <div role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-800">
                      {t('publicBooking.availabilityError')}
                    </div>
                  ) : slots.length === 0 ? (
                    <div className="py-12 text-center">
                      <CalendarDays className="mx-auto h-8 w-8 text-brand-stone/70" aria-hidden="true" />
                      <p className="mt-3 font-semibold">{t('publicBooking.noSlotsTitle')}</p>
                      <p className="mt-1 text-sm text-brand-stone">{t('publicBooking.noSlotsDescription')}</p>
                    </div>
                  ) : activePriceMode === 'DAILY' ? (
                    <div className="mt-5">
                      <button
                        type="button"
                        disabled={!fullDayAvailable}
                        aria-pressed={Boolean(selectedSlot)}
                        onClick={() => {
                          setSelectedSlot(fullDayAvailable ? slots[0] : null)
                          setError('')
                        }}
                        className={`flex w-full items-center justify-between rounded-xl border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 ${
                          selectedSlot ? 'border-transparent text-white' : 'border-brand-mist/60 bg-white hover:border-brand-olive/60'
                        }`}
                        style={selectedSlot ? { backgroundColor: primaryColor } : undefined}
                      >
                        <span>
                          <span className="block font-semibold">
                            {fullDayAvailable ? t('publicBooking.fullDayAvailable') : t('publicBooking.fullDayUnavailable')}
                          </span>
                          <span className={`mt-1 block text-xs ${selectedSlot ? 'text-white/75' : 'text-brand-stone'}`}>
                            {slots[0]?.start_time.slice(11, 16)} – {slots[slots.length - 1]?.end_time.slice(11, 16)}
                          </span>
                        </span>
                        {selectedSlot && <CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
                      </button>
                    </div>
                  ) : (
                    <div className="mt-5 space-y-6">
                      {groupedSlots.map((group) => (
                        <section key={group.key}>
                          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-brand-stone">
                            {t(`publicBooking.${group.key}`)}
                          </h4>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                            {group.slots.map((slot) => {
                              const slotIndex = slots.findIndex((item) => item.start_time === slot.start_time)
                              const available = slot.status === 'AVAILABLE'
                              const selected =
                                selectedSlotIndex >= 0 &&
                                slotIndex >= selectedSlotIndex &&
                                slotIndex < selectedSlotIndex + durationHours &&
                                available
                              const isStart = selectedSlot?.start_time === slot.start_time
                              return (
                                <button
                                  key={slot.start_time}
                                  type="button"
                                  disabled={!available}
                                  aria-pressed={isStart}
                                  onClick={() => {
                                    setSelectedSlot(slot)
                                    setDurationHours(1)
                                    setError('')
                                  }}
                                  className={`flex min-h-[62px] flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-all ${
                                    selected
                                      ? 'border-transparent text-white shadow-sm'
                                      : available
                                        ? 'border-brand-mist/60 bg-white hover:-translate-y-0.5 hover:border-brand-olive/60 hover:shadow-sm'
                                        : 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
                                  }`}
                                  style={selected ? { backgroundColor: primaryColor } : undefined}
                                >
                                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                                    <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                                    {slot.start_time.slice(11, 16)}
                                    {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                                  </span>
                                  <span className={`mt-1 text-[11px] ${
                                    selected ? 'text-white/75' : available ? 'text-emerald-700' : 'text-slate-500'
                                  }`}>
                                    {available
                                      ? selected ? t('publicBooking.selectedSlot') : t('publicBooking.freeSlot')
                                      : t(`statuses.${slot.status}`, { defaultValue: t('publicBooking.unavailableSlot') })}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        </section>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              <aside className="lg:sticky lg:top-24">
                <Card className="overflow-hidden border-0 p-0 shadow-md">
                  <div className="px-5 py-4 text-white" style={{ backgroundColor: primaryColor }}>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/70">
                      {t('publicBooking.stepThree')}
                    </p>
                    <h3 className="mt-1 text-lg font-bold">{t('publicBooking.bookingSummary')}</h3>
                  </div>
                  <div className="space-y-5 p-5">
                    <div>
                      <p className="text-xs font-medium text-brand-stone">{t('publicBooking.groundLabel')}</p>
                      <p className="mt-1 font-semibold">{activeGround?.name || t('publicBooking.selectGround')}</p>
                      {tenantData.venues.find((venue) => venue.id === activeVenueId) && (
                        <p className="mt-1 flex items-center gap-1 text-xs text-brand-stone">
                          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                          {tenantData.venues.find((venue) => venue.id === activeVenueId)?.name}
                        </p>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3 border-y border-brand-mist/40 py-4">
                      <div>
                        <p className="text-xs text-brand-stone">{t('publicBooking.dateLabel')}</p>
                        <p className="mt-1 text-sm font-semibold">{formatBookingDate(selectedDate, lang)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-brand-stone">{t('publicBooking.selectedTime')}</p>
                        <p className="mt-1 text-sm font-semibold">
                          {selectedSlot && selectionAvailable
                            ? `${selectedSlot.start_time.slice(11, 16)} – ${selectedSlotEnd.slice(11, 16)}`
                            : t('publicBooking.notSelected')}
                        </p>
                      </div>
                    </div>

                    {selectedSlot && activePriceMode === 'HOURLY' && (
                      <label className="block text-sm font-medium">
                        {t('publicBooking.durationLabel')}
                        <select
                          value={durationHours}
                          onChange={(event) => setDurationHours(Number(event.target.value))}
                          className="mt-2 h-11 w-full rounded-lg border border-brand-mist/70 bg-white px-3 text-sm font-normal focus:border-brand-olive focus:outline-none focus:ring-2 focus:ring-brand-olive/15"
                        >
                          {durationOptions.map((hours) => (
                            <option key={hours} value={hours}>
                              {hours} {hours === 1 ? t('publicBooking.hourLabel') : t('publicBooking.hoursLabel')}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    <div className="rounded-xl bg-[#F5F7F4] p-4">
                      {selectedSlot && quoteLoading ? (
                        <p role="status" className="text-sm text-brand-stone">{t('publicBooking.loadingQuote')}</p>
                      ) : selectedSlot && quoteError ? (
                        <p role="alert" className="text-sm text-red-700">{t('publicBooking.quoteError')}</p>
                      ) : quote ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-xs text-brand-stone">
                            <span>
                              {quote.price_mode === 'DAILY'
                                ? `${quote.days} ${t('publicBooking.daysLabel')} × ${quote.parts} ${fieldLabel('parts', 'publicBooking.partsLabel').toLowerCase()}`
                                : `${quote.hours} ${quote.hours === 1 ? t('publicBooking.hourLabel') : t('publicBooking.hoursLabel')} × ${quote.parts} ${fieldLabel('parts', 'publicBooking.partsLabel').toLowerCase()}`}
                            </span>
                            <span>{formatCurrency(quote.rate, lang)} / {quote.price_mode === 'DAILY' ? t('publicBooking.daysLabel') : t('publicBooking.hourLabel')}</span>
                          </div>
                          <div className="mt-3 flex items-end justify-between border-t border-brand-mist/50 pt-3">
                            <span className="text-sm font-semibold">{t('publicBooking.total')}</span>
                            <strong className="text-2xl font-bold" style={{ color: primaryColor }}>
                              {formatCurrency(quote.total_amount, lang)}
                            </strong>
                          </div>
                        </>
                      ) : (
                        <>
                          <p className="text-sm font-semibold">{t('publicBooking.priceAfterSelection')}</p>
                          <p className="mt-1 text-xs leading-5 text-brand-stone">{t('publicBooking.priceHint')}</p>
                        </>
                      )}
                    </div>

                    {selectedSlot ? (
                      <form onSubmit={handleBookingSubmit} className="space-y-3">
                        <div>
                          <h4 className="text-sm font-semibold">{t('publicBooking.playerDetails')}</h4>
                          <p className="mt-1 text-xs text-brand-stone">{t('publicBooking.playerDetailsDescription')}</p>
                        </div>
                        {error && (
                          <div role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-800">
                            {error}
                          </div>
                        )}
                        {paymentError && (
                          <div role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-800">
                            {paymentError}
                          </div>
                        )}
                        <label className="block text-xs font-semibold">
                          {t('publicBooking.fullNameLabel')}
                          <input
                            required
                            autoComplete="name"
                            placeholder={t('publicBooking.yourNamePlaceholder')}
                            value={customerName}
                            onChange={(event) => setCustomerName(event.target.value)}
                            className="mt-1.5 h-11 w-full rounded-lg border border-brand-mist/70 px-3 text-sm font-normal focus:border-brand-olive focus:outline-none focus:ring-2 focus:ring-brand-olive/15"
                          />
                        </label>
                        <label className="block text-xs font-semibold">
                          {t('publicBooking.phoneLabel')}
                          <input
                            required
                            type="tel"
                            autoComplete="tel"
                            placeholder={t('publicBooking.mobilePlaceholder')}
                            value={customerPhone}
                            onChange={(event) => setCustomerPhone(event.target.value)}
                            className="mt-1.5 h-11 w-full rounded-lg border border-brand-mist/70 px-3 text-sm font-normal focus:border-brand-olive focus:outline-none focus:ring-2 focus:ring-brand-olive/15"
                          />
                        </label>
                        <label className="block text-xs font-semibold">
                          {t('publicBooking.emailLabel')}
                          <span className="ml-1 font-normal text-brand-stone">{t('publicBooking.optionalLabel')}</span>
                          <input
                            type="email"
                            autoComplete="email"
                            placeholder={t('publicBooking.emailOptional')}
                            value={customerEmail}
                            onChange={(event) => setCustomerEmail(event.target.value)}
                            className="mt-1.5 h-11 w-full rounded-lg border border-brand-mist/70 px-3 text-sm font-normal focus:border-brand-olive focus:outline-none focus:ring-2 focus:ring-brand-olive/15"
                          />
                        </label>
                        {checkout ? (
                          <div className="space-y-3 rounded-xl border border-brand-mist/60 bg-[#F5F7F4] p-4">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <p className="text-sm font-semibold">{t('publicBooking.paymentPendingTitle')}</p>
                                <p className="mt-1 text-xs leading-5 text-brand-stone">
                                  {paymentStatus.data?.payment_status === 'REFUND_PENDING'
                                    ? t('publicBooking.refundPending')
                                    : paymentStatus.data?.payment_status === 'REFUNDED'
                                      ? t('publicBooking.refundComplete')
                                      : t('publicBooking.paymentPendingDescription')}
                                </p>
                              </div>
                              {remainingHoldSeconds !== null && (
                                <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-semibold">
                                  {t('publicBooking.holdTimer', { time: holdCountdown })}
                                </span>
                              )}
                            </div>
                            {paymentStatus.isError && (
                              <p role="alert" className="text-xs text-red-700">
                                {t('publicBooking.paymentStatusError')}
                              </p>
                            )}
                            <Button
                              type="button"
                              size="lg"
                              className="w-full rounded-lg"
                              style={{ backgroundColor: primaryColor }}
                              disabled={
                                remainingHoldSeconds === 0 ||
                                ['PAID', 'REFUND_PENDING', 'REFUNDED'].includes(paymentStatus.data?.payment_status || '')
                              }
                              onClick={() => void openCheckout(checkout)}
                            >
                              {t('publicBooking.openPaymentCheckout')}
                            </Button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {onlinePaymentsEnabled && (
                              <Button
                                type="submit"
                                value="online"
                                size="lg"
                                className="w-full rounded-lg"
                                style={{ backgroundColor: primaryColor }}
                                disabled={createCheckout.isPending || payAtVenue.isPending || !selectionAvailable || quoteLoading || !quote}
                              >
                                {createCheckout.isPending
                                  ? t('publicBooking.checkoutPreparing')
                                  : t('publicBooking.payOnline')}
                              </Button>
                            )}
                            {payAtVenueEnabled && (
                              <Button
                                type="submit"
                                value="pay-at-venue"
                                size="lg"
                                variant={onlinePaymentsEnabled ? 'outline' : 'primary'}
                                className="w-full rounded-lg"
                                style={!onlinePaymentsEnabled ? { backgroundColor: primaryColor } : undefined}
                                disabled={createCheckout.isPending || payAtVenue.isPending || !selectionAvailable || quoteLoading || !quote}
                              >
                                {payAtVenue.isPending
                                  ? t('publicBooking.bookingInProgress')
                                  : t('publicBooking.payAtVenue')}
                              </Button>
                            )}
                            {!onlinePaymentsEnabled && !payAtVenueEnabled && (
                              <p role="alert" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                                {t('publicBooking.noPaymentMethods')}
                              </p>
                            )}
                          </div>
                        )}
                        <p className="flex items-start gap-2 text-[11px] leading-5 text-brand-stone">
                          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          {checkout
                            ? t('publicBooking.paymentVerificationNote')
                            : t('publicBooking.bookingPolicyNote')}
                        </p>
                      </form>
                    ) : (
                      <div className="rounded-lg border border-dashed border-brand-mist p-3 text-center text-xs text-brand-stone">
                        {t('publicBooking.selectTimePrompt')}
                      </div>
                    )}
                  </div>
                </Card>
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  )
}
