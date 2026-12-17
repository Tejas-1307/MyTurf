import React, { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Ban, Calendar as CalendarIcon, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { formatCurrency, formatDateTime } from '@/lib/formatters'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type CalendarView = 'day' | 'week' | 'workweek' | 'month' | 'agenda'

interface CalendarEvent {
  id: string
  venue_id: string
  ground_id: string
  booking_type: string
  status: string
  payment_status: string
  start_time: string
  end_time: string
  final_amount: number
  notes: string | null
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`)
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

function getRangeForView(dateStr: string, view: CalendarView): { start: string; end: string } {
  if (view === 'day') return { start: dateStr, end: dateStr }
  if (view === 'week') return { start: dateStr, end: addDays(dateStr, 6) }
  if (view === 'workweek') return { start: dateStr, end: addDays(dateStr, 4) }
  if (view === 'month') {
    const d = new Date(`${dateStr}T00:00:00`)
    const first = new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10)
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10)
    return { start: first, end: last }
  }
  return { start: dateStr, end: addDays(dateStr, 14) }
}

const STATUS_BADGE: Record<string, string> = {
  CONFIRMED: 'bg-brand-forest text-white',
  PENDING: 'bg-brand-olive text-white',
  COMPLETED: 'bg-brand-stone text-white',
  CANCELLED: 'bg-red-100 text-red-700',
  BLOCK: 'bg-brand-mist/60 text-brand-forest',
}

export const OwnerCalendarPage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const qc = useQueryClient()
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [view, setView] = useState<CalendarView>(() => (localStorage.getItem('turfos_cal_view') as CalendarView) || 'day')
  const [venueFilter, setVenueFilter] = useState('')
  const [groundFilter, setGroundFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null)
  const [showNewModal, setShowNewModal] = useState(false)
  const [showBlockModal, setShowBlockModal] = useState(false)
  const [modalError, setModalError] = useState('')

  // Quick booking / block form state
  const [formGroundId, setFormGroundId] = useState('')
  const [formStartHour, setFormStartHour] = useState('18:00')
  const [formHours, setFormHours] = useState(1)
  const [formAmount, setFormAmount] = useState(0)
  const [formReason, setFormReason] = useState('Maintenance')

  const range = useMemo(() => getRangeForView(selectedDate, view), [selectedDate, view])

  const changeView = (v: CalendarView) => {
    setView(v)
    localStorage.setItem('turfos_cal_view', v)
  }

  const { data: venues = [] } = useQuery({
    queryKey: ['owner-venues'],
    queryFn: async () => (await apiFetch(`${API_BASE}/venues`, { headers })).json(),
  })

  const { data: grounds = [] } = useQuery({
    queryKey: ['owner-grounds'],
    queryFn: async () => (await apiFetch(`${API_BASE}/owner/grounds`, { headers })).json(),
  })

  const { data: events = [], isLoading, isError, refetch } = useQuery<CalendarEvent[]>({
    queryKey: ['calendar-events', range.start, range.end, venueFilter, groundFilter, statusFilter],
    queryFn: async () => {
      const params = new URLSearchParams({ start_date: range.start, end_date: range.end })
      if (venueFilter) params.set('venue_id', venueFilter)
      if (groundFilter) params.set('ground_id', groundFilter)
      if (statusFilter) params.set('status', statusFilter)
      const res = await apiFetch(`${API_BASE}/owner/calendar/events?${params}`, { headers })
      if (!res.ok) throw new Error('Failed to load calendar events')
      return res.json()
    },
  })

  const { data: intel } = useQuery({
    queryKey: ['calendar-intelligence', selectedDate, venueFilter],
    queryFn: async () => {
      const params = new URLSearchParams({ target_date: selectedDate })
      if (venueFilter) params.set('venue_id', venueFilter)
      const res = await apiFetch(`${API_BASE}/owner/calendar/intelligence?${params}`, { headers })
      if (!res.ok) return null
      return res.json()
    },
  })

  const checkIn = useMutation({
    mutationFn: async (id: string) => {
      await apiFetch(`${API_BASE}/owner/bookings/${id}/check-in`, { method: 'POST', headers })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar-events'] })
      qc.invalidateQueries({ queryKey: ['calendar-intelligence'] })
      setSelectedEvent(null)
    },
  })

  const completeSession = useMutation({
    mutationFn: async (id: string) => {
      await apiFetch(`${API_BASE}/owner/bookings/${id}/complete`, { method: 'POST', headers })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar-events'] })
      qc.invalidateQueries({ queryKey: ['calendar-intelligence'] })
      setSelectedEvent(null)
    },
  })

  const visibleGrounds = grounds.filter(
    (g: { id: string; venue_id: string }) =>
      (!venueFilter || g.venue_id === venueFilter) && (!groundFilter || g.id === groundFilter)
  )

  const createBooking = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      setModalError('')
      const g = grounds.find((item: { id: string }) => item.id === (formGroundId || grounds[0]?.id))
      if (!g) throw new Error(t('validation.selectGroundFirst'))
      const start = new Date(`${selectedDate}T${formStartHour}:00`)
      const end = new Date(start.getTime() + formHours * 3600 * 1000)
      const res = await apiFetch(`${API_BASE}/owner/bookings`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          venue_id: g.venue_id,
          ground_id: g.id,
          part_ids: [],
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          booking_type: 'WALKIN',
          amount_received: Number(formAmount),
          payment_method: 'CASH',
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.detail?.message || t('validation.bookingConflict'))
      }
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar-events'] })
      setShowNewModal(false)
    },
    onError: (err: Error) => setModalError(err.message),
  })

  const blockSlot = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      setModalError('')
      const g = grounds.find((item: { id: string }) => item.id === (formGroundId || grounds[0]?.id))
      if (!g) throw new Error(t('validation.selectGroundFirst'))
      const start = new Date(`${selectedDate}T${formStartHour}:00`)
      const end = new Date(start.getTime() + formHours * 3600 * 1000)
      const res = await apiFetch(`${API_BASE}/owner/calendar/blocks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          venue_id: g.venue_id,
          ground_id: g.id,
          part_ids: [],
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          reason: formReason,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.detail?.message || t('validation.bookingConflict'))
      }
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar-events'] })
      setShowBlockModal(false)
    },
    onError: (err: Error) => setModalError(err.message),
  })

  const cancelBooking = useMutation({
    mutationFn: async (id: string) => {
      await apiFetch(`${API_BASE}/owner/bookings/${id}/cancel`, { method: 'POST', headers })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar-events'] })
      setSelectedEvent(null)
    },
  })

  const markPaid = useMutation({
    mutationFn: async (ev: CalendarEvent) => {
      await apiFetch(`${API_BASE}/owner/payments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ booking_id: ev.id, amount: ev.final_amount, method: 'UPI' }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar-events'] })
      setSelectedEvent(null)
    },
  })

  const hours = Array.from({ length: 17 }, (_, i) => i + 6) // 06:00 to 22:00

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('calendar.title')}</h1>
          <p className="text-xs text-brand-stone">{t('calendar.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setSelectedDate(new Date().toISOString().slice(0, 10))}>
            {t('common.today')}
          </Button>
          <Button variant="outline" size="sm" aria-label="Previous day" onClick={() => setSelectedDate(addDays(selectedDate, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="h-8 rounded-md border border-brand-mist bg-white px-2.5 text-xs font-medium"
          />
          <Button variant="outline" size="sm" aria-label="Next day" onClick={() => setSelectedDate(addDays(selectedDate, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>

          <div className="flex flex-wrap rounded-md border border-brand-mist bg-white p-0.5">
            {(['day', 'week', 'workweek', 'month', 'agenda'] as CalendarView[]).map((v) => (
              <button
                key={v}
                onClick={() => changeView(v)}
                className={`rounded px-2 py-1 text-xs font-medium ${
                  view === v ? 'bg-brand-forest text-white' : 'text-brand-forest hover:bg-brand-mist/20'
                }`}
              >
                {t(`calendar.views.${v}`)}
              </button>
            ))}
          </div>

          <Button size="sm" onClick={() => { setModalError(''); setShowNewModal(true) }}>
            <Plus className="mr-1 h-4 w-4" /> {t('calendar.newBooking')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => { setModalError(''); setShowBlockModal(true) }}>
            <Ban className="mr-1 h-4 w-4" /> {t('calendar.blockSlot')}
          </Button>
        </div>
      </div>

      {/* Secondary Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={venueFilter}
          onChange={(e) => setVenueFilter(e.target.value)}
          className="h-8 rounded-md border border-brand-mist bg-white px-2.5 text-xs"
        >
          <option value="">{t('common.allVenues')}</option>
          {venues.map((v: { id: string; name: string }) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
        <select
          value={groundFilter}
          onChange={(e) => setGroundFilter(e.target.value)}
          className="h-8 rounded-md border border-brand-mist bg-white px-2.5 text-xs"
        >
          <option value="">{t('common.allGrounds')}</option>
          {grounds.map((g: { id: string; name: string }) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-md border border-brand-mist bg-white px-2.5 text-xs"
        >
          <option value="">{t('common.allStatuses')}</option>
          <option value="CONFIRMED">{t('statuses.CONFIRMED')}</option>
          <option value="PENDING">{t('statuses.PENDING')}</option>
          <option value="CANCELLED">{t('statuses.CANCELLED')}</option>
        </select>
        {(venueFilter || groundFilter || statusFilter) && (
          <Button variant="ghost" size="sm" onClick={() => { setVenueFilter(''); setGroundFilter(''); setStatusFilter('') }}>
            {t('common.clearFilters')}
          </Button>
        )}
      </div>

      {/* Layer A: Daily Business Snapshot */}
      {intel?.snapshot && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          <Card className="p-3">
            <p className="text-[11px] text-brand-stone">{t('calendar.snapshotBookings')}</p>
            <p className="text-base font-semibold">{intel.snapshot.total_bookings}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-brand-stone">{t('calendar.snapshotExpected')}</p>
            <p className="text-base font-semibold">{formatCurrency(intel.snapshot.expected_revenue, lang)}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-brand-stone">{t('calendar.snapshotCollected')}</p>
            <p className="text-base font-semibold text-brand-olive">{formatCurrency(intel.snapshot.amount_collected, lang)}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-brand-stone">{t('calendar.snapshotPending')}</p>
            <p className="text-base font-semibold text-amber-700">{formatCurrency(intel.snapshot.pending_collection, lang)}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-brand-stone">{t('calendar.snapshotOccupiedFree')}</p>
            <p className="text-base font-semibold">{t('common.hoursShort', { count: intel.snapshot.occupied_hours })} / {t('common.hoursShort', { count: intel.snapshot.available_hours })}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-brand-stone">{t('calendar.snapshotUtilization')}</p>
            <p className="text-base font-semibold">{intel.snapshot.utilization_pct}%</p>
          </Card>
        </div>
      )}

      {/* Main Calendar Body */}
      {isError && (
        <Card className="border-red-200 bg-red-50">
          <div className="flex items-center justify-between text-sm text-red-700">
            <span>{t('calendar.loadError')}</span>
            <Button size="sm" variant="outline" onClick={() => refetch()}>{t('common.retry')}</Button>
          </div>
        </Card>
      )}

      {isLoading ? (
        <Card><p className="text-sm text-brand-stone">{t('calendar.loadingCalendar')}</p></Card>
      ) : visibleGrounds.length === 0 ? (
        <Card className="text-center py-10">
          <CalendarIcon className="mx-auto h-8 w-8 text-brand-stone" />
          <p className="mt-2 text-sm font-medium">{t('calendar.emptyTitle')}</p>
          <p className="text-xs text-brand-stone">{t('calendar.emptySubtitle')}</p>
        </Card>
      ) : view === 'day' ? (
        <Card className="overflow-x-auto p-0">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-brand-mist/50 bg-[#FAFAFA]">
                <th className="w-20 p-3 font-medium text-brand-stone">{t('calendar.timeCol')}</th>
                {visibleGrounds.map((g: { id: string; name: string }) => (
                  <th key={g.id} className="min-w-[160px] border-l border-brand-mist/40 p-3 font-semibold">{g.name}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-mist/30">
              {hours.map((hr) => {
                const slotLabel = `${String(hr).padStart(2, '0')}:00`
                return (
                  <tr key={hr} className="hover:bg-brand-mist/10">
                    <td className="p-2.5 font-medium text-brand-stone">{slotLabel}</td>
                    {visibleGrounds.map((g: { id: string }) => {
                      const ev = events.find((e) => {
                        const eh = new Date(e.start_time).getHours()
                        return e.ground_id === g.id && eh === hr && e.status !== 'CANCELLED'
                      })
                      return (
                        <td key={g.id} className="border-l border-brand-mist/40 p-1.5">
                          {ev ? (
                            <button
                              onClick={() => setSelectedEvent(ev)}
                              className={`w-full rounded px-2 py-1.5 text-left text-xs font-medium ${
                                ev.booking_type === 'BLOCK' ? STATUS_BADGE.BLOCK : STATUS_BADGE[ev.status] || STATUS_BADGE.CONFIRMED
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span>{ev.booking_type === 'BLOCK' ? (ev.notes || t('bookingTypes.BLOCK')) : t(`bookingTypes.${ev.booking_type}`, { defaultValue: ev.booking_type })}</span>
                                <span>{formatCurrency(ev.final_amount, lang)}</span>
                              </div>
                              <span className="block text-[10px] opacity-80">{t(`statuses.${ev.payment_status}`, { defaultValue: ev.payment_status })}</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-brand-mist">{t('common.available')}</span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Card>
      ) : (
        <Card>
          <h2 className="mb-3 text-sm font-semibold">{t('calendar.scheduleTitle', { view: t(`calendar.views.${view}`), start: range.start, end: range.end })}</h2>
          {events.length === 0 ? (
            <p className="text-sm text-brand-stone">{t('calendar.noBookingsScheduled')}</p>
          ) : (
            <div className="space-y-2">
              {events.map((ev) => (
                <button
                  key={ev.id}
                  onClick={() => setSelectedEvent(ev)}
                  className="flex w-full items-center justify-between rounded-md border border-brand-mist/40 px-3 py-2 text-left text-sm hover:bg-brand-mist/10"
                >
                  <div>
                    <span className="font-medium">{t(`bookingTypes.${ev.booking_type}`, { defaultValue: ev.booking_type })}</span>
                    <span className="ml-2 text-xs text-brand-stone">{formatDateTime(ev.start_time, lang)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium">{formatCurrency(ev.final_amount, lang)}</span>
                    <span className={`rounded px-2 py-0.5 text-[11px] ${STATUS_BADGE[ev.status] || ''}`}>{t(`statuses.${ev.status}`, { defaultValue: ev.status })}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Layer D: Smart Empty Slot Recovery */}
      {intel?.empty_slot_opportunities?.length > 0 && (
        <Card>
          <h2 className="text-sm font-semibold">{t('calendar.emptySlotTitle')}</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {intel.empty_slot_opportunities.map((opp: { ground_id: string; ground_name: string; hour: string; potential_revenue: number }, idx: number) => (
              <div key={idx} className="flex items-center justify-between rounded-md border border-brand-mist/40 px-3 py-2 text-xs">
                <div>
                  <p className="font-medium">{opp.ground_name} · {opp.hour}</p>
                  <p className="text-brand-stone">{t('common.estimated')} {formatCurrency(opp.potential_revenue, lang)}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setFormGroundId(opp.ground_id)
                    setFormStartHour(opp.hour)
                    setModalError('')
                    setShowNewModal(true)
                  }}
                >
                  {t('calendar.bookBtn')}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Booking Detail Panel */}
      {selectedEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <Card className="w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">{t('calendar.detailsTitle')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setSelectedEvent(null)}><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-1 text-sm">
              <p><span className="text-brand-stone">{t('calendar.typeLabel')}</span> {t(`bookingTypes.${selectedEvent.booking_type}`, { defaultValue: selectedEvent.booking_type })}</p>
              <p><span className="text-brand-stone">{t('calendar.timeLabel')}</span> {formatDateTime(selectedEvent.start_time, lang)}</p>
              <p><span className="text-brand-stone">{t('calendar.amountLabel')}</span> {formatCurrency(selectedEvent.final_amount, lang)}</p>
              <p><span className="text-brand-stone">{t('calendar.statusLabel')}</span> {t(`statuses.${selectedEvent.status}`, { defaultValue: selectedEvent.status })} · {t(`statuses.${selectedEvent.payment_status}`, { defaultValue: selectedEvent.payment_status })}</p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {selectedEvent.status === 'CONFIRMED' && (
                <Button size="sm" variant="secondary" onClick={() => checkIn.mutate(selectedEvent.id)}>{t('calendar.checkIn')}</Button>
              )}
              {(selectedEvent.status === 'CONFIRMED' || selectedEvent.status === 'CHECKED_IN') && (
                <Button size="sm" variant="outline" onClick={() => completeSession.mutate(selectedEvent.id)}>{t('calendar.complete')}</Button>
              )}
              {selectedEvent.payment_status !== 'PAID' && selectedEvent.status !== 'CANCELLED' && (
                <Button size="sm" onClick={() => markPaid.mutate(selectedEvent)}>{t('calendar.markPaidUpi')}</Button>
              )}
              {selectedEvent.status !== 'CANCELLED' && (
                <Button variant="outline" size="sm" onClick={() => cancelBooking.mutate(selectedEvent.id)}>{t('common.cancel')}</Button>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Quick New Booking Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <Card className="w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">{t('calendar.newWalkInTitle')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setShowNewModal(false)}><X className="h-4 w-4" /></button>
            </div>
            {modalError && <div className="rounded bg-red-50 p-2 text-xs text-red-700">{modalError}</div>}
            <form onSubmit={(e) => createBooking.mutate(e)} className="space-y-3">
              <select
                value={formGroundId || grounds[0]?.id || ''}
                onChange={(e) => setFormGroundId(e.target.value)}
                className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
              >
                {grounds.map((g: { id: string; name: string }) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input type="time" value={formStartHour} onChange={(e) => setFormStartHour(e.target.value)} className="h-9 rounded-md border border-brand-mist px-3 text-sm" />
                <input type="number" min={1} max={6} value={formHours} onChange={(e) => setFormHours(Number(e.target.value))} className="h-9 rounded-md border border-brand-mist px-3 text-sm" placeholder={t('calendar.hoursPlaceholder')} />
              </div>
              <input type="number" min={0} value={formAmount} onChange={(e) => setFormAmount(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" placeholder={t('calendar.amountReceivedPlaceholder')} />
              <Button type="submit" className="w-full" disabled={createBooking.isPending}>{t('calendar.confirmBooking')}</Button>
            </form>
          </Card>
        </div>
      )}

      {/* Block Slot Modal */}
      {showBlockModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <Card className="w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">{t('calendar.blockGroundTitle')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setShowBlockModal(false)}><X className="h-4 w-4" /></button>
            </div>
            {modalError && <div className="rounded bg-red-50 p-2 text-xs text-red-700">{modalError}</div>}
            <form onSubmit={(e) => blockSlot.mutate(e)} className="space-y-3">
              <select
                value={formGroundId || grounds[0]?.id || ''}
                onChange={(e) => setFormGroundId(e.target.value)}
                className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
              >
                {grounds.map((g: { id: string; name: string }) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input type="time" value={formStartHour} onChange={(e) => setFormStartHour(e.target.value)} className="h-9 rounded-md border border-brand-mist px-3 text-sm" />
                <input type="number" min={1} max={8} value={formHours} onChange={(e) => setFormHours(Number(e.target.value))} className="h-9 rounded-md border border-brand-mist px-3 text-sm" />
              </div>
              <input value={formReason} onChange={(e) => setFormReason(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" placeholder={t('calendar.reasonPlaceholder')} />
              <Button type="submit" className="w-full" disabled={blockSlot.isPending}>{t('calendar.confirmBlock')}</Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  )
}
