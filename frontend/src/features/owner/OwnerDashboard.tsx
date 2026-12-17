import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { AlertCircle, Calendar, IndianRupee, MapPin, Plus } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { formatCurrency, formatDate, formatTime } from '@/lib/formatters'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type DatePreset = 'today' | 'yesterday' | '7d' | '30d' | 'month'

function getGreetingKey(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'dashboard.greetingMorning'
  if (hour < 17) return 'dashboard.greetingAfternoon'
  return 'dashboard.greetingEvening'
}

function getDateRange(preset: DatePreset): { start: string; end: string } {
  const now = new Date()
  const fmt = (d: Date) => d.toISOString().slice(0, 10)
  if (preset === 'today') return { start: fmt(now), end: fmt(now) }
  if (preset === 'yesterday') {
    const y = new Date(now.getTime() - 86400000)
    return { start: fmt(y), end: fmt(y) }
  }
  if (preset === '7d') {
    const s = new Date(now.getTime() - 6 * 86400000)
    return { start: fmt(s), end: fmt(now) }
  }
  if (preset === '30d') {
    const s = new Date(now.getTime() - 29 * 86400000)
    return { start: fmt(s), end: fmt(now) }
  }
  const first = new Date(now.getFullYear(), now.getMonth(), 1)
  return { start: fmt(first), end: fmt(now) }
}

export const OwnerDashboard = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const [preset, setPreset] = useState<DatePreset>('today')
  const [venueId, setVenueId] = useState<string>('')
  const range = useMemo(() => getDateRange(preset), [preset])

  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['owner-command-center', range.start, range.end, venueId],
    queryFn: async () => {
      const params = new URLSearchParams({ start_date: range.start, end_date: range.end })
      if (venueId) params.set('venue_id', venueId)
      const res = await apiFetch(`${API_BASE}/owner/dashboard/command-center?${params}`, { headers })
      if (!res.ok) throw new Error('Failed to load command center')
      return res.json()
    },
    retry: false,
    refetchInterval: 30000,
  })

  const s = data?.summary ?? {
    gross_booking_value: 0,
    amount_collected: 0,
    cash_collected: 0,
    online_collected: 0,
    pending_collection: 0,
    pending_bookings_count: 0,
    total_bookings: 0,
    confirmed_bookings: 0,
    cancelled_bookings: 0,
    utilization_pct: 0,
    active_customers: 0,
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t(getGreetingKey())}</h1>
          <p className="text-xs text-brand-stone">
            {t('dashboard.subtitle', {
              date: formatDate(new Date(), lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('dashboard.dateRangeAria')}
            value={preset}
            onChange={(e) => setPreset(e.target.value as DatePreset)}
            className="h-9 rounded-md border border-brand-mist bg-white px-2.5 text-xs font-medium"
          >
            <option value="today">{t('common.today')}</option>
            <option value="yesterday">{t('common.yesterday')}</option>
            <option value="7d">{t('common.last7Days')}</option>
            <option value="30d">{t('common.last30Days')}</option>
            <option value="month">{t('common.thisMonth')}</option>
          </select>

          {data?.venues?.length > 0 && (
            <select
              aria-label={t('dashboard.venueFilterAria')}
              value={venueId}
              onChange={(e) => setVenueId(e.target.value)}
              className="h-9 rounded-md border border-brand-mist bg-white px-2.5 text-xs font-medium"
            >
              <option value="">{t('common.allVenues')}</option>
              {data.venues.map((v: { id: string; name: string }) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          )}

          <Link to="/owner/bookings">
            <Button size="sm"><Plus className="mr-1 h-4 w-4" /> {t('dashboard.newWalkIn')}</Button>
          </Link>
          <Link to="/owner/calendar">
            <Button variant="outline" size="sm"><Calendar className="mr-1 h-4 w-4" /> {t('dashboard.calendarShortcut')}</Button>
          </Link>
          <Link to="/owner/venues">
            <Button variant="outline" size="sm"><MapPin className="mr-1 h-4 w-4" /> {t('dashboard.venuesShortcut')}</Button>
          </Link>
        </div>
      </div>

      {isError && (
        <Card className="border-red-200 bg-red-50">
          <div className="flex items-center justify-between text-sm text-red-700">
            <span>{t('dashboard.backendError')}</span>
            <Button size="sm" variant="outline" onClick={() => refetch()}>{t('common.retry')}</Button>
          </div>
        </Card>
      )}

      {isLoading ? (
        <p className="text-sm text-brand-stone">{t('common.loading')}</p>
      ) : (
        <>
          {/* 4 Primary KPI Cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            <Card>
              <p className="text-xs font-medium text-brand-stone">{t('dashboard.grossBookingValue')}</p>
              <p className="mt-2 text-2xl font-semibold">{formatCurrency(s.gross_booking_value, lang)}</p>
              <p className="mt-1 text-xs text-brand-stone">
                {t('dashboard.confirmedCancelledSummary', { confirmed: s.confirmed_bookings, cancelled: s.cancelled_bookings })}
              </p>
            </Card>
            <Card>
              <p className="text-xs font-medium text-brand-stone">{t('dashboard.amountCollected')}</p>
              <p className="mt-2 text-2xl font-semibold text-brand-olive">{formatCurrency(s.amount_collected, lang)}</p>
              <p className="mt-1 text-xs text-brand-stone">
                {t('dashboard.cashOnlineSummary', {
                  cash: formatCurrency(s.cash_collected, lang),
                  online: formatCurrency(s.online_collected, lang),
                })}
              </p>
            </Card>
            <Card>
              <p className="text-xs font-medium text-brand-stone">{t('dashboard.pendingCollection')}</p>
              <p className="mt-2 text-2xl font-semibold text-amber-700">{formatCurrency(s.pending_collection, lang)}</p>
              <Link to="/owner/finance" className="mt-1 inline-flex items-center text-xs font-medium text-brand-olive hover:underline">
                <IndianRupee className="mr-0.5 h-3 w-3" /> {t('dashboard.pendingBookingsCount', { count: s.pending_bookings_count })}
              </Link>
            </Card>
            <Card>
              <p className="text-xs font-medium text-brand-stone">{t('dashboard.groundUtilization')}</p>
              <p className="mt-2 text-2xl font-semibold">{s.utilization_pct}%</p>
              <p className="mt-1 text-xs text-brand-stone">{t('dashboard.activeCustomersCount', { count: s.active_customers })}</p>
            </Card>
          </div>

          {/* Operations & Action Center */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <h2 className="text-sm font-semibold">{t('dashboard.todaysOperations')}</h2>
              {!data?.operations?.length ? (
                <p className="mt-3 text-sm text-brand-stone">{t('dashboard.noGroundsYet')}</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {data.operations.map((op: { ground_id: string; ground_name: string; status: string; bookings_count: number }) => (
                    <div key={op.ground_id} className="flex items-center justify-between rounded-md border border-brand-mist/40 px-3 py-2 text-sm">
                      <div>
                        <span className="font-medium">{op.ground_name}</span>
                        <span className="ml-2 text-xs text-brand-stone">{t('dashboard.bookingsCount', { count: op.bookings_count })}</span>
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        op.status === 'Occupied' ? 'bg-amber-100 text-amber-800' :
                        op.status === 'Upcoming' ? 'bg-brand-sage/20 text-brand-forest' :
                        'bg-emerald-50 text-emerald-700'
                      }`}>
                        {t(`statuses.${op.status}`, { defaultValue: op.status })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <h2 className="text-sm font-semibold">{t('dashboard.actionCenterTitle')}</h2>
              {!data?.action_center?.length ? (
                <p className="mt-3 text-sm text-brand-stone">{t('dashboard.allCaughtUp')}</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {data.action_center.map((item: { type: string; title: string; action_url: string }, idx: number) => (
                    <div key={idx} className="flex items-center justify-between rounded-md bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 text-amber-700" />
                        <span>{item.title}</span>
                      </div>
                      <Link to={item.action_url} className="text-xs font-semibold underline">{t('dashboard.resolve')}</Link>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Ground Performance & Recent Activity */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <h2 className="text-sm font-semibold">{t('dashboard.groundPerformance')}</h2>
              {!data?.ground_performance?.length ? (
                <p className="mt-3 text-sm text-brand-stone">{t('dashboard.noActivityForPerf')}</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                      <tr>
                        <th className="pb-2">{t('dashboard.groundCol')}</th>
                        <th className="pb-2">{t('dashboard.bookingsCol')}</th>
                        <th className="pb-2">{t('dashboard.grossCol')}</th>
                        <th className="pb-2 text-right">{t('dashboard.utilizationCol')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-brand-mist/30">
                      {data.ground_performance.map((gp: { ground_id: string; ground_name: string; bookings: number; gross_value: number; utilization_pct: number }) => (
                        <tr key={gp.ground_id}>
                          <td className="py-2 font-medium">{gp.ground_name}</td>
                          <td className="py-2">{gp.bookings}</td>
                          <td className="py-2">{formatCurrency(gp.gross_value, lang)}</td>
                          <td className="py-2 text-right">{gp.utilization_pct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card>
              <h2 className="text-sm font-semibold">{t('dashboard.recentActivity')}</h2>
              {!data?.recent_activity?.length ? (
                <p className="mt-3 text-sm text-brand-stone">{t('dashboard.noRecentActivity')}</p>
              ) : (
                <ul className="mt-3 divide-y divide-brand-mist/30 text-sm">
                  {data.recent_activity.map((act: { id: string; action: string; entity_type: string; created_at: string }) => (
                    <li key={act.id} className="flex items-center justify-between py-2">
                      <span className="font-medium">{act.action}</span>
                      <span className="text-xs text-brand-stone">{formatTime(act.created_at, lang)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
