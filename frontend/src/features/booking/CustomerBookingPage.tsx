import React, { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CheckCircle2 } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher'
import { OfflineBanner } from '@/components/layout/OfflineBanner'
import { formatCurrency } from '@/lib/formatters'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

export const CustomerBookingPage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const { slug, token } = useParams()
  const qc = useQueryClient()
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [selectedGroundId, setSelectedGroundId] = useState<string>('')
  const [selectedSlot, setSelectedSlot] = useState<{ start_time: string; end_time: string } | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [confirmed, setConfirmed] = useState<{ reference: string; final_amount: number } | null>(null)
  const [error, setError] = useState('')

  const { data: tenantData, isLoading } = useQuery({
    queryKey: ['public-booking-entry', slug, token],
    queryFn: async () => {
      const endpoint = token ? `${API_BASE}/public/qr/${token}` : `${API_BASE}/public/tenants/${slug || 'kothrud-arena'}`
      const res = await fetch(endpoint)
      if (!res.ok) throw new Error(t('validation.notFound'))
      return res.json()
    },
  })

  const activeGroundId =
    selectedGroundId || tenantData?.qr?.preselected_ground_id || tenantData?.grounds?.[0]?.id || ''
  const activeGround = tenantData?.grounds?.find((g: { id: string }) => g.id === activeGroundId)

  const { data: availData } = useQuery({
    queryKey: ['availability', tenantData?.tenant?.id, activeGroundId, selectedDate],
    enabled: Boolean(tenantData?.tenant?.id && activeGroundId),
    queryFn: async () => {
      const res = await fetch(
        `${API_BASE}/availability?tenant_id=${tenantData.tenant.id}&ground_id=${activeGroundId}&target_date=${selectedDate}`
      )
      if (!res.ok) throw new Error(t('validation.loadFailed'))
      return res.json()
    },
  })

  const bookSlot = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      setError('')
      if (!selectedSlot || !activeGround) throw new Error(t('validation.selectSlotFirst'))
      const res = await fetch(`${API_BASE}/public/bookings/self-book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_id: tenantData.tenant.id,
          venue_id: activeGround.venue_id,
          ground_id: activeGround.id,
          part_ids: [],
          start_time: selectedSlot.start_time,
          end_time: selectedSlot.end_time,
          customer_name: customerName,
          customer_phone: customerPhone,
          source: token ? 'QR' : 'DIRECT_LINK',
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.detail?.message || t('validation.bookingConflict'))
      }
      return res.json()
    },
    onSuccess: (data) => {
      setConfirmed(data)
      qc.invalidateQueries({ queryKey: ['availability'] })
    },
    onError: (err: Error) => setError(err.message),
  })

  if (isLoading) return <p className="p-6 text-sm text-brand-stone">{t('publicBooking.loadingTurf')}</p>

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-brand-forest">
      <OfflineBanner />
      <header className="border-b border-brand-mist/50 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <div>
            <h1 className="text-lg font-semibold">{tenantData?.tenant?.name ?? t('app.name')}</h1>
            <p className="text-xs text-brand-stone">
              {tenantData?.qr?.title || tenantData?.venues?.[0]?.city || 'Pune'}
            </p>
          </div>
          <LanguageSwitcher />
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
        {confirmed ? (
          <Card className="space-y-3 text-center py-8">
            <CheckCircle2 className="mx-auto h-10 w-10 text-brand-olive" />
            <h2 className="text-xl font-semibold">{t('publicBooking.bookedTitle')}</h2>
            <p className="text-sm text-brand-stone">{t('publicBooking.referenceLabel')} <strong>{confirmed.reference}</strong></p>
            <p className="text-sm">{t('publicBooking.amountDueAtTurf')} <strong>{formatCurrency(confirmed.final_amount, lang)}</strong></p>
            <Button variant="outline" onClick={() => { setConfirmed(null); setSelectedSlot(null) }}>
              {t('publicBooking.bookAnotherSlot')}
            </Button>
          </Card>
        ) : (
          <Card>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <label className="block text-xs font-medium text-brand-stone">{t('publicBooking.groundLabel')}</label>
                <select
                  value={activeGroundId}
                  onChange={(e) => { setSelectedGroundId(e.target.value); setSelectedSlot(null) }}
                  className="mt-1 h-9 rounded-md border border-brand-mist bg-white px-3 text-sm"
                >
                  {tenantData?.grounds?.map((g: { id: string; name: string }) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-stone">{t('publicBooking.dateLabel')}</label>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => { setSelectedDate(e.target.value); setSelectedSlot(null) }}
                  className="mt-1 h-9 rounded-md border border-brand-mist bg-white px-3 text-sm"
                />
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {availData?.slots?.map((slot: { start_time: string; end_time: string; status: string }) => {
                const label = slot.start_time.slice(11, 16)
                const available = slot.status === 'AVAILABLE'
                const isSelected = selectedSlot?.start_time === slot.start_time
                const slotStatusLabel = isSelected
                  ? t('publicBooking.selectedSlot')
                  : available
                    ? t('publicBooking.freeSlot')
                    : t(`statuses.${slot.status}`, { defaultValue: slot.status })
                return (
                  <Button
                    key={slot.start_time}
                    type="button"
                    variant={isSelected ? 'primary' : available ? 'outline' : 'ghost'}
                    disabled={!available}
                    onClick={() => setSelectedSlot(slot)}
                  >
                    {label} · {slotStatusLabel}
                  </Button>
                )
              })}
            </div>

            {selectedSlot && (
              <form onSubmit={(e) => bookSlot.mutate(e)} className="mt-6 space-y-3 border-t border-brand-mist/40 pt-4">
                <h3 className="text-sm font-semibold">{t('publicBooking.confirmTitle')}</h3>
                {error && <div className="rounded bg-red-50 p-2 text-xs text-red-700">{error}</div>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <input
                    required
                    placeholder={t('publicBooking.yourNamePlaceholder')}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="h-9 rounded-md border border-brand-mist px-3 text-sm"
                  />
                  <input
                    required
                    placeholder={t('publicBooking.mobilePlaceholder')}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="h-9 rounded-md border border-brand-mist px-3 text-sm"
                  />
                </div>
                <Button type="submit" className="w-full" disabled={bookSlot.isPending}>
                  {bookSlot.isPending ? t('publicBooking.bookingInProgress') : t('publicBooking.bookSlotBtn')}
                </Button>
              </form>
            )}
          </Card>
        )}
      </main>
    </div>
  )
}
