import React, { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Copy, Plus, Printer, QrCode, Search, Share2, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { formatCurrency, formatDateTime } from '@/lib/formatters'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type BookingTab = 'all' | 'today' | 'upcoming' | 'pending' | 'completed' | 'cancelled'

interface BookingItem {
  id: string
  ground_id: string
  booking_type: string
  status: string
  payment_status: string
  start_time: string
  end_time: string
  final_amount: number
}

export const OwnerBookingsPage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const qc = useQueryClient()
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const [tab, setTab] = useState<BookingTab>('all')
  const [search, setSearch] = useState('')
  const [showNewDrawer, setShowNewDrawer] = useState(false)
  const [showQrModal, setShowQrModal] = useState(false)
  const [selectedBooking, setSelectedBooking] = useState<BookingItem | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  // Fast New Booking state
  const [groundId, setGroundId] = useState('')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [startHour, setStartHour] = useState('18:00')
  const [hours, setHours] = useState(1)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [amountReceived, setAmountReceived] = useState(0)
  const [paymentMethod, setPaymentMethod] = useState('CASH')

  const { data: grounds = [] } = useQuery({
    queryKey: ['owner-grounds'],
    queryFn: async () => (await apiFetch(`${API_BASE}/owner/grounds`, { headers })).json(),
  })

  const { data: bookings = [] } = useQuery<BookingItem[]>({
    queryKey: ['owner-bookings'],
    queryFn: async () => (await apiFetch(`${API_BASE}/owner/bookings`, { headers })).json(),
  })

  const { data: qrCodes = [] } = useQuery({
    queryKey: ['owner-qrs'],
    queryFn: async () => (await apiFetch(`${API_BASE}/owner/qr-codes`, { headers })).json(),
  })

  const defaultQr = qrCodes.find((q: { is_active: boolean }) => q.is_active) || qrCodes[0]
  const bookingUrl = defaultQr ? `${window.location.origin}/q/${defaultQr.token}` : `${window.location.origin}/book/kothrud-arena`

  const ensureDefaultQr = useMutation({
    mutationFn: async () => {
      if (defaultQr) return defaultQr
      const res = await apiFetch(`${API_BASE}/owner/qr-codes`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ground_id: null, title: 'Scan to Book Your Game' }),
      })
      return res.json()
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['owner-qrs'] }),
  })

  const createBooking = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      setError('')
      const g = grounds.find((item: { id: string }) => item.id === (groundId || grounds[0]?.id))
      if (!g) throw new Error(t('validation.selectGroundFirst'))

      let customerId: string | null = null
      if (customerName && customerPhone) {
        const cRes = await apiFetch(`${API_BASE}/owner/customers`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: customerName, phone: customerPhone }),
        })
        if (cRes.ok) customerId = (await cRes.json()).id
      }

      const start = new Date(`${date}T${startHour}:00`)
      const end = new Date(start.getTime() + hours * 3600 * 1000)
      const bRes = await apiFetch(`${API_BASE}/owner/bookings`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          venue_id: g.venue_id,
          ground_id: g.id,
          part_ids: [],
          customer_id: customerId,
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          booking_type: 'WALKIN',
          amount_received: paymentMethod === 'PAY_LATER' ? 0 : Number(amountReceived),
          payment_method: paymentMethod === 'PAY_LATER' ? 'CASH' : paymentMethod,
        }),
      })
      if (!bRes.ok) {
        const err = await bRes.json().catch(() => ({}))
        throw new Error(err?.detail?.message || t('validation.bookingConflict'))
      }
      return bRes.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['owner-bookings'] })
      qc.invalidateQueries({ queryKey: ['owner-dashboard'] })
      setShowNewDrawer(false)
      setCustomerName('')
      setCustomerPhone('')
      setAmountReceived(0)
    },
    onError: (err: Error) => setError(err.message),
  })

  const markPaid = useMutation({
    mutationFn: async (b: BookingItem) => {
      await apiFetch(`${API_BASE}/owner/payments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ booking_id: b.id, amount: b.final_amount, method: 'UPI' }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['owner-bookings'] })
      setSelectedBooking(null)
    },
  })

  const cancelBooking = useMutation({
    mutationFn: async (id: string) => {
      await apiFetch(`${API_BASE}/owner/bookings/${id}/cancel`, { method: 'POST', headers })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['owner-bookings'] })
      setSelectedBooking(null)
    },
  })

  const todayStr = new Date().toISOString().slice(0, 10)
  const nowIso = new Date().toISOString()

  const summary = useMemo(() => {
    const todayCount = bookings.filter((b) => b.start_time.startsWith(todayStr) && b.status !== 'CANCELLED').length
    const upcomingCount = bookings.filter((b) => b.start_time >= nowIso && b.status !== 'CANCELLED').length
    const pendingAmt = bookings
      .filter((b) => b.payment_status !== 'PAID' && b.status !== 'CANCELLED')
      .reduce((acc, b) => acc + b.final_amount, 0)
    const collectedToday = bookings
      .filter((b) => b.start_time.startsWith(todayStr) && b.payment_status === 'PAID')
      .reduce((acc, b) => acc + b.final_amount, 0)
    return { todayCount, upcomingCount, pendingAmt, collectedToday }
  }, [bookings, todayStr, nowIso])

  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      if (tab === 'today' && !b.start_time.startsWith(todayStr)) return false
      if (tab === 'upcoming' && (b.start_time < nowIso || b.status === 'CANCELLED')) return false
      if (tab === 'pending' && (b.payment_status === 'PAID' || b.status === 'CANCELLED')) return false
      if (tab === 'completed' && b.status !== 'COMPLETED') return false
      if (tab === 'cancelled' && b.status !== 'CANCELLED') return false
      if (search && !b.id.toLowerCase().includes(search.toLowerCase()) && !b.booking_type.toLowerCase().includes(search.toLowerCase())) {
        return false
      }
      return true
    })
  }, [bookings, tab, search, todayStr, nowIso])

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('bookings.title')}</h1>
          <p className="text-xs text-brand-stone">{t('bookings.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              ensureDefaultQr.mutate()
              setShowQrModal(true)
            }}
          >
            <QrCode className="mr-1.5 h-4 w-4" /> {t('bookings.qrLinkBtn')}
          </Button>
          <Button size="sm" onClick={() => { setError(''); setShowNewDrawer(true) }}>
            <Plus className="mr-1.5 h-4 w-4" /> {t('bookings.newBookingBtn')}
          </Button>
        </div>
      </div>

      {/* 4 Compact Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="cursor-pointer p-4 hover:border-brand-olive" onClick={() => setTab('today')}>
          <p className="text-xs text-brand-stone">{t('bookings.todaysBookings')}</p>
          <p className="mt-1 text-2xl font-semibold">{summary.todayCount}</p>
        </Card>
        <Card className="cursor-pointer p-4 hover:border-brand-olive" onClick={() => setTab('upcoming')}>
          <p className="text-xs text-brand-stone">{t('bookings.upcomingBookings')}</p>
          <p className="mt-1 text-2xl font-semibold">{summary.upcomingCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('bookings.todaysCollection')}</p>
          <p className="mt-1 text-2xl font-semibold text-brand-olive">{formatCurrency(summary.collectedToday, lang)}</p>
        </Card>
        <Card className="cursor-pointer p-4 hover:border-brand-olive" onClick={() => setTab('pending')}>
          <p className="text-xs text-brand-stone">{t('bookings.pendingPayments')}</p>
          <p className="mt-1 text-2xl font-semibold text-amber-700">{formatCurrency(summary.pendingAmt, lang)}</p>
        </Card>
      </div>

      {/* Simplified QR Card */}
      <Card className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold">{t('bookings.selfBookTitle')}</h2>
          <p className="mt-0.5 text-xs text-brand-stone">
            {t('bookings.selfBookSubtitle')}
          </p>
        </div>
        <div className="flex flex-wrap shrink-0 gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              ensureDefaultQr.mutate()
              setShowQrModal(true)
            }}
          >
            <QrCode className="mr-1.5 h-4 w-4" /> {t('bookings.viewMyQr')}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              navigator.clipboard.writeText(bookingUrl)
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            }}
          >
            <Share2 className="mr-1.5 h-4 w-4" /> {copied ? t('bookings.linkCopied') : t('bookings.shareBookingLink')}
          </Button>
        </div>
      </Card>

      {/* Booking Management Tabs & List */}
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1 rounded-md border border-brand-mist/60 p-0.5">
            {(['all', 'today', 'upcoming', 'pending', 'completed', 'cancelled'] as BookingTab[]).map((tKey) => (
              <button
                key={tKey}
                onClick={() => setTab(tKey)}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  tab === tKey ? 'bg-brand-forest text-white' : 'text-brand-forest hover:bg-brand-mist/20'
                }`}
              >
                {t(`bookings.tabs.${tKey}`)}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-brand-stone" />
            <input
              placeholder={t('bookings.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 rounded-md border border-brand-mist pl-8 pr-3 text-xs focus:border-brand-olive focus:outline-none"
            />
          </div>
        </div>

        {filteredBookings.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium">{t('bookings.emptyTitle')}</p>
            <p className="mt-1 text-xs text-brand-stone">{t('bookings.emptySubtitle')}</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => setShowQrModal(true)}>
              {t('bookings.viewMyQr')}
            </Button>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                <tr>
                  <th className="pb-2">{t('bookings.colBooking')}</th>
                  <th className="pb-2">{t('bookings.colDateTime')}</th>
                  <th className="pb-2">{t('bookings.colAmount')}</th>
                  <th className="pb-2">{t('bookings.colPayment')}</th>
                  <th className="pb-2">{t('bookings.colStatus')}</th>
                  <th className="pb-2 text-right">{t('bookings.colAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-mist/30">
                {filteredBookings.map((b) => (
                  <tr key={b.id} className="hover:bg-brand-mist/10">
                    <td className="py-2.5 font-medium">{t(`bookingTypes.${b.booking_type}`, { defaultValue: b.booking_type })} · #{b.id.slice(0, 6)}</td>
                    <td className="py-2.5 text-xs text-brand-stone">{formatDateTime(b.start_time, lang)}</td>
                    <td className="py-2.5">{formatCurrency(b.final_amount, lang)}</td>
                    <td className="py-2.5 text-xs">{t(`statuses.${b.payment_status}`, { defaultValue: b.payment_status })}</td>
                    <td className="py-2.5 text-xs">{t(`statuses.${b.status}`, { defaultValue: b.status })}</td>
                    <td className="py-2.5 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setSelectedBooking(b)}>
                        {t('bookings.manageBtn')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Fast New Booking Drawer */}
      {showNewDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-brand-mist/40 pb-3">
              <h3 className="text-base font-semibold">{t('bookings.newBookingBtn')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setShowNewDrawer(false)}><X className="h-4 w-4" /></button>
            </div>
            {error && <div className="mt-3 rounded bg-red-50 p-2 text-xs text-red-700">{error}</div>}
            <form onSubmit={(e) => createBooking.mutate(e)} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-brand-stone">{t('bookings.stepGround')}</label>
                <select
                  value={groundId || grounds[0]?.id || ''}
                  onChange={(e) => setGroundId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
                >
                  {grounds.map((g: { id: string; name: string }) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-stone">{t('bookings.stepDateTime')}</label>
                <div className="mt-1 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setDate(todayStr)}>{t('common.today')}</Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDate(new Date(Date.now() + 86400000).toISOString().slice(0, 10))}
                  >
                    {t('common.tomorrow')}
                  </Button>
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-8 flex-1 rounded-md border border-brand-mist px-2 text-xs" />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <input type="time" value={startHour} onChange={(e) => setStartHour(e.target.value)} className="h-9 rounded-md border border-brand-mist px-3 text-sm" />
                  <input type="number" min={1} max={8} value={hours} onChange={(e) => setHours(Number(e.target.value))} className="h-9 rounded-md border border-brand-mist px-3 text-sm" placeholder={t('bookings.hoursPlaceholder')} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-stone">{t('bookings.stepCustomer')}</label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <input placeholder={t('bookings.namePlaceholder')} value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="h-9 rounded-md border border-brand-mist px-3 text-sm" />
                  <input placeholder={t('bookings.mobilePlaceholder')} value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} className="h-9 rounded-md border border-brand-mist px-3 text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-brand-stone">{t('bookings.stepPayment')}</label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className="h-9 rounded-md border border-brand-mist px-2 text-sm">
                    <option value="CASH">{t('paymentMethods.CASH')}</option>
                    <option value="UPI">{t('paymentMethods.UPI')}</option>
                    <option value="ONLINE">{t('paymentMethods.ONLINE')}</option>
                    <option value="PAY_LATER">{t('paymentMethods.PAY_LATER')}</option>
                  </select>
                  {paymentMethod !== 'PAY_LATER' && (
                    <input type="number" min={0} value={amountReceived} onChange={(e) => setAmountReceived(Number(e.target.value))} placeholder={t('bookings.paidNowPlaceholder')} className="h-9 rounded-md border border-brand-mist px-3 text-sm" />
                  )}
                </div>
              </div>
              <Button type="submit" className="w-full" disabled={createBooking.isPending}>
                {createBooking.isPending ? t('bookings.confirming') : t('bookings.confirmBooking')}
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* View My QR Modal */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <Card className="w-full max-w-md space-y-4 text-center">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">{t('bookings.qrModalTitle')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setShowQrModal(false)}><X className="h-4 w-4" /></button>
            </div>
            <div className="rounded-lg border border-brand-mist/50 bg-[#FAFAFA] p-6">
              <QrCode className="mx-auto h-24 w-24 text-brand-forest" />
              <p className="mt-3 text-sm font-semibold">{defaultQr?.title || t('bookings.defaultQrTitle')}</p>
              <p className="mt-1 break-all text-xs text-brand-stone">{bookingUrl}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(bookingUrl)}>
                <Copy className="mr-1 h-3.5 w-3.5" /> {t('bookings.copyLink')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => window.print()}>
                <Printer className="mr-1 h-3.5 w-3.5" /> {t('bookings.printQr')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Booking Detail Drawer */}
      {selectedBooking && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="h-full w-full max-w-sm bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-brand-mist/40 pb-3">
              <h3 className="text-base font-semibold">{t('bookings.bookingTitle', { id: selectedBooking.id.slice(0, 6) })}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setSelectedBooking(null)}><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-2 text-sm">
              <p><span className="text-brand-stone">{t('bookings.sourceLabel')}</span> {t(`bookingTypes.${selectedBooking.booking_type}`, { defaultValue: selectedBooking.booking_type })}</p>
              <p><span className="text-brand-stone">{t('calendar.timeLabel')}</span> {formatDateTime(selectedBooking.start_time, lang)}</p>
              <p><span className="text-brand-stone">{t('calendar.amountLabel')}</span> {formatCurrency(selectedBooking.final_amount, lang)}</p>
              <p><span className="text-brand-stone">{t('bookings.colPayment')}:</span> {t(`statuses.${selectedBooking.payment_status}`, { defaultValue: selectedBooking.payment_status })}</p>
              <p><span className="text-brand-stone">{t('calendar.statusLabel')}</span> {t(`statuses.${selectedBooking.status}`, { defaultValue: selectedBooking.status })}</p>
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              {selectedBooking.payment_status !== 'PAID' && selectedBooking.status !== 'CANCELLED' && (
                <Button size="sm" onClick={() => markPaid.mutate(selectedBooking)}>{t('calendar.markPaidUpi')}</Button>
              )}
              {selectedBooking.status !== 'CANCELLED' && (
                <Button size="sm" variant="outline" onClick={() => cancelBooking.mutate(selectedBooking.id)}>{t('common.cancel')}</Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
