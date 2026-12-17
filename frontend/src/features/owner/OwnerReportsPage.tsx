import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Download, Printer } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { ActiveFilterChips, FilterSelect, QuickDateFilter } from '@/components/filters/GlobalFilters'
import { formatCurrency, normalizeLanguage } from '@/lib/formatters'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type PeriodPreset = 'today' | 'yesterday' | 'week' | 'month' | 'custom'

function getRange(preset: PeriodPreset, customStart: string, customEnd: string) {
  const now = new Date()
  const fmt = (d: Date) => d.toISOString().slice(0, 10)
  if (preset === 'today') return { start: fmt(now), end: fmt(now) }
  if (preset === 'yesterday') {
    const y = new Date(now.getTime() - 86400000)
    return { start: fmt(y), end: fmt(y) }
  }
  if (preset === 'week') {
    const s = new Date(now.getTime() - 6 * 86400000)
    return { start: fmt(s), end: fmt(now) }
  }
  if (preset === 'month') {
    const first = new Date(now.getFullYear(), now.getMonth(), 1)
    return { start: fmt(first), end: fmt(now) }
  }
  return { start: customStart || fmt(now), end: customEnd || fmt(now) }
}

export const OwnerReportsPage = () => {
  const { t, i18n } = useTranslation()
  const lang = normalizeLanguage(i18n.resolvedLanguage || i18n.language)
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  const [preset, setPreset] = useState<PeriodPreset>('today')
  const [customStart, setCustomStart] = useState(() => new Date().toISOString().slice(0, 10))
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10))
  const [venueId, setVenueId] = useState('')
  const [groundId, setGroundId] = useState('')

  const range = useMemo(() => getRange(preset, customStart, customEnd), [preset, customStart, customEnd])

  const { data: venues = [] } = useQuery({
    queryKey: ['owner-venues'],
    queryFn: async () => (await apiFetch(`${API_BASE}/venues`, { headers })).json(),
  })

  const { data: grounds = [] } = useQuery({
    queryKey: ['owner-grounds'],
    queryFn: async () => (await apiFetch(`${API_BASE}/owner/grounds`, { headers })).json(),
  })

  const { data: report, isLoading } = useQuery({
    queryKey: ['reports-overview', range.start, range.end, venueId, groundId],
    queryFn: async () => {
      const params = new URLSearchParams({ start_date: range.start, end_date: range.end })
      if (venueId) params.set('venue_id', venueId)
      if (groundId) params.set('ground_id', groundId)
      const res = await apiFetch(`${API_BASE}/owner/reports/overview?${params}`, { headers })
      if (!res.ok) throw new Error('Failed to load report')
      return res.json()
    },
  })

  const fin = report?.financial ?? {
    booking_value: 0,
    amount_collected: 0,
    pending_payments: 0,
    expenses: 0,
    operating_profit: 0,
    cancelled_value: 0,
  }
  const op = report?.operational ?? {
    total_bookings: 0,
    completed_bookings: 0,
    cancelled_bookings: 0,
    booked_hours: 0,
    available_hours: 0,
    utilization_pct: 0,
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('reports.title')}</h1>
          <p className="text-xs text-brand-stone">{t('reports.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`${API_BASE}/owner/reports/export?start_date=${range.start}&end_date=${range.end}&lang=${lang}`}
            target="_blank"
            rel="noreferrer"
          >
            <Button variant="outline" size="sm">
              <Download className="mr-1.5 h-4 w-4" /> {t('reports.exportCsv')}
            </Button>
          </a>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="mr-1.5 h-4 w-4" /> {t('reports.print')}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <QuickDateFilter
            value={preset}
            onChange={(k) => setPreset(k as PeriodPreset)}
            options={[
              { key: 'today', label: t('common.today') },
              { key: 'yesterday', label: t('common.yesterday') },
              { key: 'week', label: t('common.thisWeek') },
              { key: 'month', label: t('common.thisMonth') },
              { key: 'custom', label: t('common.customRange') },
            ]}
          />
          {preset === 'custom' && (
            <div className="flex items-center gap-2">
              <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="h-9 rounded-lg border border-[#E3E7E3] px-3 text-[13px]" />
              <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="h-9 rounded-lg border border-[#E3E7E3] px-3 text-[13px]" />
            </div>
          )}
          <FilterSelect placeholderOption={t('common.allVenues')} value={venueId} onChange={(e) => setVenueId(e.target.value)}>
            {venues.map((v: { id: string; name: string }) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </FilterSelect>
          <FilterSelect placeholderOption={t('common.allGrounds')} value={groundId} onChange={(e) => setGroundId(e.target.value)}>
            {grounds.map((g: { id: string; name: string }) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </FilterSelect>
        </div>

        <ActiveFilterChips
          chips={[
            ...(venueId ? [{ key: 'venue', label: venues.find((v: { id: string }) => v.id === venueId)?.name || t('dashboard.venueFilterAria'), onRemove: () => setVenueId('') }] : []),
            ...(groundId ? [{ key: 'ground', label: grounds.find((g: { id: string }) => g.id === groundId)?.name || t('reports.colGround'), onRemove: () => setGroundId('') }] : []),
          ]}
          onClearAll={() => { setPreset('today'); setVenueId(''); setGroundId('') }}
        />
      </Card>

      {isLoading ? (
        <Card><p className="text-sm text-brand-stone">{t('reports.generating')}</p></Card>
      ) : (
        <>
          {/* Financial & Operational KPIs */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="p-4">
              <p className="text-xs text-brand-stone">{t('reports.totalBookingValue')}</p>
              <p className="mt-1 text-xl font-semibold">{formatCurrency(fin.booking_value, lang)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-brand-stone">{t('reports.amountCollected')}</p>
              <p className="mt-1 text-xl font-semibold text-brand-olive">{formatCurrency(fin.amount_collected, lang)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-brand-stone">{t('reports.expensesOperatingProfit')}</p>
              <p className="mt-1 text-xl font-semibold">{formatCurrency(fin.operating_profit, lang)}</p>
              <p className="text-[11px] text-brand-stone">{t('reports.expensesSummary', { amount: formatCurrency(fin.expenses, lang) })}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-brand-stone">{t('reports.groundUtilization')}</p>
              <p className="mt-1 text-xl font-semibold">{op.utilization_pct}%</p>
              <p className="text-[11px] text-brand-stone">{t('reports.utilizationSummary', { hours: op.booked_hours, bookings: op.total_bookings })}</p>
            </Card>
          </div>

          {/* Business Insights */}
          {report?.insights?.length > 0 && (
            <Card className="bg-brand-sage/10 border-brand-sage/40">
              <h2 className="text-sm font-semibold">{t('reports.businessInsights')}</h2>
              <ul className="mt-2 list-disc pl-5 text-xs space-y-1 text-brand-forest">
                {report.insights.map((ins: string, i: number) => (
                  <li key={i}>{ins}</li>
                ))}
              </ul>
            </Card>
          )}

          {/* Ground-wise Performance */}
          <Card>
            <h2 className="mb-3 text-sm font-semibold">{t('reports.groundPerformanceTitle')}</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                  <tr>
                    <th className="pb-2">{t('reports.colGround')}</th>
                    <th className="pb-2">{t('reports.colBookings')}</th>
                    <th className="pb-2">{t('reports.colBookedHours')}</th>
                    <th className="pb-2">{t('reports.colUtilization')}</th>
                    <th className="pb-2 text-right">{t('reports.colBookingValue')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-mist/30">
                  {(report?.ground_performance ?? []).map((gp: { ground_id: string; ground_name: string; bookings: number; booked_hours: number; utilization_pct: number; booking_value: number }) => (
                    <tr key={gp.ground_id}>
                      <td className="py-2 font-medium">{gp.ground_name}</td>
                      <td className="py-2">{gp.bookings}</td>
                      <td className="py-2">{t('common.hoursShort', { count: gp.booked_hours })}</td>
                      <td className="py-2">{gp.utilization_pct}%</td>
                      <td className="py-2 text-right font-medium text-brand-olive">{formatCurrency(gp.booking_value, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  )
}
