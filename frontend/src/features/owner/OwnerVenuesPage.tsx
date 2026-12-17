import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Pencil, Plus, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { formatCurrency } from '@/lib/formatters'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type VenueTab = 'facilities' | 'grounds' | 'pricing' | 'performance' | 'maintenance'
type PriceMode = 'HOURLY' | 'DAILY'

interface GroundOverview {
  id: string
  name: string
  surface_type: string
  parts_count: number
  price_mode: PriceMode
  hourly_rate: number
  daily_rate: number | null
  total_bookings: number
  completed_games: number
  total_revenue: number
}

const hasConfiguredRate = (ground: Pick<GroundOverview, 'price_mode' | 'hourly_rate' | 'daily_rate'>) =>
  ground.price_mode === 'DAILY'
    ? (ground.daily_rate ?? 0) > 0
    : ground.hourly_rate > 0

export const OwnerVenuesPage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const qc = useQueryClient()
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const [tab, setTab] = useState<VenueTab>('facilities')
  const [showVenueDrawer, setShowVenueDrawer] = useState(false)
  const [showGroundDrawer, setShowGroundDrawer] = useState(false)
  const [editingGround, setEditingGround] = useState<{
    id: string
    name: string
    surface_type: string
    parts_count: number
    price_mode: PriceMode
    hourly_rate: number
    daily_rate: number
  } | null>(null)

  const [venueName, setVenueName] = useState('')
  const [venueCity, setVenueCity] = useState('Pune')
  const [venueAddress, setVenueAddress] = useState('')

  const [groundName, setGroundName] = useState('')
  const [venueId, setVenueId] = useState('')
  const [surfaceType, setSurfaceType] = useState('FIFA Pro Turf')
  const [partsCount, setPartsCount] = useState(2)
  const [priceMode, setPriceMode] = useState<PriceMode>('HOURLY')
  const [hourlyRate, setHourlyRate] = useState('')
  const [dailyRate, setDailyRate] = useState('')

  const { data: overview, isLoading, isError } = useQuery({
    queryKey: ['venues-overview'],
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/owner/venues/overview`, { headers })
      if (!res.ok) throw new Error('Failed to load venues overview')
      return res.json()
    },
  })

  const addVenue = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      await apiFetch(`${API_BASE}/venues`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: venueName, city: venueCity, address: venueAddress }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['venues-overview'] })
      setShowVenueDrawer(false)
      setVenueName('')
      setVenueAddress('')
    },
  })

  const addGround = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      const targetVenue = venueId || overview?.venues?.[0]?.id
      if (!targetVenue) return
      const gRes = await apiFetch(`${API_BASE}/owner/grounds`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          venue_id: targetVenue,
          name: groundName,
          surface_type: surfaceType,
          parts_count: Number(partsCount),
        }),
      })
      if (!gRes.ok) throw new Error(t('validation.saveFailed'))
      const g = await gRes.json()
      const pricingRes = await apiFetch(`${API_BASE}/owner/pricing`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ground_id: g.id,
          price_mode: priceMode,
          hourly_rate: priceMode === 'HOURLY' ? Number(hourlyRate) : undefined,
          daily_rate: priceMode === 'DAILY' ? Number(dailyRate) : undefined,
        }),
      })
      if (!pricingRes.ok) throw new Error(t('validation.saveFailed'))
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['venues-overview'] })
      qc.invalidateQueries({ queryKey: ['owner-grounds'] })
      setShowGroundDrawer(false)
      setGroundName('')
      setPriceMode('HOURLY')
      setHourlyRate('')
      setDailyRate('')
    },
  })

  const updateGround = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      if (!editingGround) return
      const res = await apiFetch(`${API_BASE}/owner/grounds/${editingGround.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: editingGround.name,
          surface_type: editingGround.surface_type,
          parts_count: Number(editingGround.parts_count),
          price_mode: editingGround.price_mode,
          hourly_rate: Number(editingGround.hourly_rate),
          daily_rate: Number(editingGround.daily_rate),
        }),
      })
      if (!res.ok) {
        const errorBody = await res.json().catch(() => ({}))
        throw new Error(errorBody?.detail?.message || t('validation.saveFailed'))
      }
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['venues-overview'] })
      qc.invalidateQueries({ queryKey: ['owner-grounds'] })
      setEditingGround(null)
    },
  })

  const s = overview?.summary ?? { total_venues: 0, total_grounds: 0, active_sports: 0, available_slots_today: 0 }
  const venues = overview?.venues ?? []
  const grounds: GroundOverview[] = overview?.grounds ?? []
  const configuredRateCount = grounds.filter(hasConfiguredRate).length
  const missingRateCount = grounds.length - configuredRateCount

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('venues.title')}</h1>
          <p className="text-xs text-brand-stone">{t('venues.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowVenueDrawer(true)}>
            <Plus className="mr-1 h-4 w-4" /> {t('venues.addVenueBtn')}
          </Button>
          <Button size="sm" onClick={() => setShowGroundDrawer(true)}>
            <Plus className="mr-1 h-4 w-4" /> {t('venues.addGroundBtn')}
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Card className="cursor-pointer p-4" onClick={() => setTab('facilities')}>
          <p className="text-xs text-brand-stone">{t('venues.totalVenues')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.total_venues}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setTab('grounds')}>
          <p className="text-xs text-brand-stone">{t('venues.totalGrounds')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.total_grounds}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setTab('performance')}>
          <p className="text-xs text-brand-stone">{t('venues.activeSports')}</p>
          <p className="mt-1 text-2xl font-semibold text-brand-olive">{s.active_sports}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('venues.todaysAvailableSlots')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.available_slots_today}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setTab('pricing')}>
          <p className="text-xs text-brand-stone">{t('venues.pricedGrounds')}</p>
          <p className={`mt-1 text-2xl font-semibold ${missingRateCount ? 'text-amber-700' : 'text-emerald-700'}`}>
            {configuredRateCount}/{grounds.length}
          </p>
          <p className="mt-1 text-xs text-brand-stone">
            {missingRateCount
              ? t('venues.missingRates', { count: missingRateCount })
              : t('venues.allRatesConfigured')}
          </p>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 rounded-md border border-brand-mist/60 bg-white p-1 w-fit">
        {(['facilities', 'grounds', 'pricing', 'performance', 'maintenance'] as VenueTab[]).map((key) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              tab === key ? 'bg-brand-forest text-white' : 'text-brand-forest hover:bg-brand-mist/20'
            }`}
          >
            {t(`venues.tabs.${key}`)}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Card><p className="text-sm text-brand-stone">{t('venues.loadingFacilities')}</p></Card>
      ) : isError ? (
        <Card>
          <p role="alert" className="text-sm text-red-700">{t('venues.loadError')}</p>
        </Card>
      ) : tab === 'facilities' ? (
        <div className="grid gap-4 md:grid-cols-2">
          {venues.map((v: { id: string; name: string; city: string; grounds_count: number; today_bookings: number; today_revenue: number }) => (
            <Card key={v.id}>
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-semibold">{v.name}</h2>
                  <p className="text-xs text-brand-stone">{v.city} · {t('venues.groundsCount', { count: v.grounds_count })}</p>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">{t('common.active')}</span>
              </div>
              <div className="mt-4 flex flex-wrap gap-6 text-xs text-brand-stone">
                <span>{t('venues.todaysBookings')} <strong className="text-brand-forest">{v.today_bookings}</strong></span>
                <span>{t('venues.todaysRevenue')} <strong className="text-brand-forest">{formatCurrency(v.today_revenue, lang)}</strong></span>
              </div>
            </Card>
          ))}
        </div>
      ) : tab === 'grounds' ? (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                <tr>
                  <th className="pb-2">{t('venues.colGround')}</th>
                  <th className="pb-2">{t('venues.colSurfaceSport')}</th>
                  <th className="pb-2">{t('venues.colParts')}</th>
                  <th className="pb-2 text-right">{t('venues.colPriceRate')}</th>
                  <th className="pb-2 text-right">{t('common.action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-mist/30">
                {grounds.map((g) => (
                  <tr key={g.id} className="hover:bg-brand-mist/10">
                    <td className="py-2.5 font-medium">{g.name}</td>
                    <td className="py-2.5 text-xs text-brand-stone">{g.surface_type}</td>
                    <td className="py-2.5">{g.parts_count}</td>
                    <td className="py-2.5 text-right font-medium">
                      {hasConfiguredRate(g) ? (
                        <>
                          {formatCurrency(g.price_mode === 'DAILY' ? g.daily_rate ?? 0 : g.hourly_rate, lang)}
                          <span className="ml-1 text-xs text-brand-stone">
                            {g.price_mode === 'DAILY' ? t('venues.dailyUnit') : t('venues.hourlyUnit')}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs font-medium text-amber-700">{t('venues.rateNotSet')}</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      <Button
                        size="sm"
                        variant={hasConfiguredRate(g) ? 'outline' : 'primary'}
                        onClick={() =>
                          setEditingGround({
                            id: g.id,
                            name: g.name,
                            surface_type: g.surface_type,
                            parts_count: g.parts_count,
                            price_mode: g.price_mode,
                            hourly_rate: g.hourly_rate,
                            daily_rate: g.daily_rate ?? 0,
                          })
                        }
                      >
                        {hasConfiguredRate(g)
                          ? <><Pencil className="mr-1 h-3.5 w-3.5" /> {t('common.edit')}</>
                          : <><Plus className="mr-1 h-3.5 w-3.5" /> {t('venues.setPrice')}</>}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : tab === 'pricing' ? (
        <div className="space-y-4">
          <Card className="border-brand-olive/20 bg-brand-sage/10">
            <h2 className="text-base font-semibold">{t('venues.pricingSetupTitle')}</h2>
            <p className="mt-1 max-w-3xl text-sm text-brand-stone">{t('venues.pricingSetupDescription')}</p>
            {missingRateCount > 0 && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {t('venues.pricingSetupWarning', { count: missingRateCount })}
              </p>
            )}
          </Card>
          {grounds.length === 0 ? (
            <Card className="py-8 text-center">
              <p className="font-medium">{t('venues.noGroundsForPricing')}</p>
              <p className="mt-1 text-sm text-brand-stone">{t('venues.addGroundForPricing')}</p>
            </Card>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {grounds.map((ground) => {
                const configured = hasConfiguredRate(ground)
                return (
                  <Card key={ground.id} className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="font-semibold">{ground.name}</h3>
                      <p className="mt-1 text-xs text-brand-stone">
                        {configured
                          ? `${formatCurrency(
                              ground.price_mode === 'DAILY'
                                ? ground.daily_rate ?? 0
                                : ground.hourly_rate,
                              lang,
                            )} ${ground.price_mode === 'DAILY' ? t('venues.dailyUnit') : t('venues.hourlyUnit')}`
                          : t('venues.rateNotSet')}
                      </p>
                      <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${
                        configured ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'
                      }`}>
                        {configured
                          ? ground.price_mode === 'DAILY' ? t('venues.dailyMode') : t('venues.hourlyMode')
                          : t('venues.needsPricing')}
                      </span>
                    </div>
                    <Button
                      variant={configured ? 'outline' : 'primary'}
                      onClick={() =>
                        setEditingGround({
                          id: ground.id,
                          name: ground.name,
                          surface_type: ground.surface_type,
                          parts_count: ground.parts_count,
                          price_mode: ground.price_mode,
                          hourly_rate: ground.hourly_rate,
                          daily_rate: ground.daily_rate ?? 0,
                        })
                      }
                    >
                      {configured
                        ? <><Pencil className="mr-1.5 h-4 w-4" /> {t('venues.editPrice')}</>
                        : <><Plus className="mr-1.5 h-4 w-4" /> {t('venues.setPrice')}</>}
                    </Button>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
      ) : tab === 'performance' ? (
        <div className="space-y-4">
          {grounds.length > 0 && (
            <Card className="bg-brand-sage/10 border-brand-sage/40">
              <h2 className="text-sm font-semibold">{t('venues.insightsTitle')}</h2>
              <p className="mt-1 text-xs text-brand-forest">
                {t('venues.topGroundInsight')}{' '}
                <strong>
                  {[...grounds].sort((a: { total_revenue: number }, b: { total_revenue: number }) => b.total_revenue - a.total_revenue)[0]?.name}
                </strong>
                . {t('venues.reviewOffPeakInsight')}
              </p>
            </Card>
          )}
          <Card>
            <h2 className="mb-3 text-sm font-semibold">{t('venues.perfTableTitle')}</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                  <tr>
                    <th className="pb-2">{t('venues.colGround')}</th>
                    <th className="pb-2">{t('venues.colTotalBookings')}</th>
                    <th className="pb-2">{t('venues.colCompletedGames')}</th>
                    <th className="pb-2 text-right">{t('venues.colRevenue')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-mist/30">
                  {grounds.map((g: { id: string; name: string; total_bookings: number; completed_games: number; total_revenue: number }) => (
                    <tr key={g.id}>
                      <td className="py-2.5 font-medium">{g.name}</td>
                      <td className="py-2.5">{g.total_bookings}</td>
                      <td className="py-2.5">{g.completed_games}</td>
                      <td className="py-2.5 text-right font-medium text-brand-olive">{formatCurrency(g.total_revenue, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : (
        <Card>
          <h2 className="text-sm font-semibold">{t('venues.maintenanceTitle')}</h2>
          <p className="mt-2 text-xs text-brand-stone">
            {t('venues.maintenanceDesc')}
          </p>
        </Card>
      )}

      {/* Add Venue Drawer */}
      {showVenueDrawer && createPortal(
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]" onClick={() => setShowVenueDrawer(false)}>
          <div className="flex h-full w-full max-w-md flex-col bg-white text-brand-forest shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center justify-between border-b border-brand-mist/40 px-6 py-4">
              <h3 className="text-base font-semibold">{t('venues.drawerAddVenue')}</h3>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setShowVenueDrawer(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-brand-mist/60 text-brand-forest transition-colors hover:bg-brand-mist/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => addVenue.mutate(e)} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
                <FormField label={t('venues.venueName')} required>
                  <input required placeholder={t('venues.venueNamePlaceholder')} value={venueName} onChange={(e) => setVenueName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('venues.city')} required>
                  <input required placeholder={t('venues.cityPlaceholder')} value={venueCity} onChange={(e) => setVenueCity(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('venues.fullAddress')} optional>
                  <input placeholder={t('venues.fullAddressPlaceholder')} value={venueAddress} onChange={(e) => setVenueAddress(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
              </div>
              <div className="shrink-0 border-t border-brand-mist/40 px-6 py-4">
                <Button type="submit" className="w-full" disabled={addVenue.isPending}>{t('venues.saveVenue')}</Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Add Ground Drawer */}
      {showGroundDrawer && createPortal(
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]" onClick={() => setShowGroundDrawer(false)}>
          <div className="flex h-full w-full max-w-md flex-col bg-white text-brand-forest shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center justify-between border-b border-brand-mist/40 px-6 py-4">
              <h3 className="text-base font-semibold">{t('venues.drawerAddGround')}</h3>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setShowGroundDrawer(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-brand-mist/60 text-brand-forest transition-colors hover:bg-brand-mist/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => addGround.mutate(e)} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
                <FormField label={t('venues.selectVenue')} required>
                  <select value={venueId || venues[0]?.id || ''} onChange={(e) => setVenueId(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm">
                    {venues.map((v: { id: string; name: string }) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </FormField>
                <FormField label={t('venues.groundName')} required>
                  <input required placeholder={t('venues.groundNamePlaceholder')} value={groundName} onChange={(e) => setGroundName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('venues.surfaceSportLabel')} optional>
                  <input placeholder={t('venues.surfaceSportPlaceholder')} value={surfaceType} onChange={(e) => setSurfaceType(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('venues.priceModeLabel')} required>
                  <select
                    value={priceMode}
                    onChange={(e) => setPriceMode(e.target.value as PriceMode)}
                    className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
                  >
                    <option value="HOURLY">{t('venues.hourlyMode')}</option>
                    <option value="DAILY">{t('venues.dailyMode')}</option>
                  </select>
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('venues.bookableSections')} helperText={t('venues.bookableSectionsHelp')}>
                    <input type="number" min={1} max={6} value={partsCount} onChange={(e) => setPartsCount(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                  </FormField>
                  {priceMode === 'HOURLY' ? (
                    <FormField label={t('venues.hourlyRateLabel')} helperText={t('venues.hourlyRateHelp')}>
                      <input required type="number" min={1} step={50} value={hourlyRate} onChange={(e) => setHourlyRate(e.target.value)} placeholder={t('venues.enterHourlyRate')} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                    </FormField>
                  ) : (
                    <FormField label={t('venues.dailyRateLabel')} helperText={t('venues.dailyRateHelp')}>
                      <input required type="number" min={1} step={100} value={dailyRate} onChange={(e) => setDailyRate(e.target.value)} placeholder={t('venues.enterDailyRate')} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                    </FormField>
                  )}
                </div>
              </div>
              <div className="shrink-0 border-t border-brand-mist/40 px-6 py-4">
                {addGround.isError && (
                  <p role="alert" className="mb-3 text-xs text-red-700">
                    {addGround.error instanceof Error ? addGround.error.message : t('validation.saveFailed')}
                  </p>
                )}
                <Button type="submit" className="w-full" disabled={addGround.isPending}>{t('venues.saveGround')}</Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Edit Ground & Pricing Drawer */}
      {editingGround && createPortal(
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]" onClick={() => setEditingGround(null)}>
          <div className="flex h-full w-full max-w-md flex-col bg-white text-brand-forest shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center justify-between border-b border-brand-mist/40 px-6 py-4">
              <h3 className="text-base font-semibold">{t('venues.drawerEditGround')}</h3>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setEditingGround(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-brand-mist/60 text-brand-forest transition-colors hover:bg-brand-mist/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => updateGround.mutate(e)} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
                <FormField label={t('venues.groundName')} required>
                  <input
                    required
                    value={editingGround.name}
                    onChange={(e) => setEditingGround({ ...editingGround, name: e.target.value })}
                    className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
                  />
                </FormField>
                <FormField label={t('venues.surfaceSportLabel')} optional>
                  <input
                    value={editingGround.surface_type}
                    onChange={(e) => setEditingGround({ ...editingGround, surface_type: e.target.value })}
                    className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
                  />
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('venues.bookableSections')} helperText={t('venues.bookableSectionsHelp')}>
                    <input
                      required
                      type="number"
                      min={1}
                      max={6}
                      value={editingGround.parts_count}
                      onChange={(e) => setEditingGround({ ...editingGround, parts_count: Number(e.target.value) })}
                      className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
                    />
                  </FormField>
                  <FormField label={t('venues.priceModeLabel')} required>
                    <select
                      value={editingGround.price_mode}
                      onChange={(e) => setEditingGround({ ...editingGround, price_mode: e.target.value as PriceMode })}
                      className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
                    >
                      <option value="HOURLY">{t('venues.hourlyMode')}</option>
                      <option value="DAILY">{t('venues.dailyMode')}</option>
                    </select>
                  </FormField>
                  {editingGround.price_mode === 'HOURLY' ? (
                    <FormField label={t('venues.hourlyRateLabel')} helperText={t('venues.hourlyRateHelp')} required>
                    <input
                      required
                      type="number"
                      min={1}
                      step={50}
                      value={editingGround.hourly_rate}
                      onChange={(e) => setEditingGround({ ...editingGround, hourly_rate: Number(e.target.value) })}
                      className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
                    />
                    </FormField>
                  ) : (
                    <FormField label={t('venues.dailyRateLabel')} helperText={t('venues.dailyRateHelp')} required>
                      <input
                        required
                        type="number"
                        min={1}
                        step={100}
                        value={editingGround.daily_rate}
                        onChange={(e) => setEditingGround({ ...editingGround, daily_rate: Number(e.target.value) })}
                        className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm"
                      />
                    </FormField>
                  )}
                </div>
              </div>
              <div className="shrink-0 border-t border-brand-mist/40 px-6 py-4">
                {updateGround.isError && (
                  <p role="alert" className="mb-3 text-xs text-red-700">
                    {updateGround.error instanceof Error ? updateGround.error.message : t('validation.saveFailed')}
                  </p>
                )}
                <Button type="submit" className="w-full" disabled={updateGround.isPending}>{t('common.saveChanges')}</Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
