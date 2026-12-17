import React, { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { formatCurrency } from '@/lib/formatters'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type MembershipTab = 'overview' | 'plans' | 'members' | 'renewals'

export const OwnerMembershipsPage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const qc = useQueryClient()
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const [tab, setTab] = useState<MembershipTab>('overview')
  const [showPlanDrawer, setShowPlanDrawer] = useState(false)
  const [showAssignDrawer, setShowAssignDrawer] = useState(false)
  const [error, setError] = useState('')

  // Plan form
  const [planName, setPlanName] = useState('')
  const [groundId, setGroundId] = useState('')
  const [durationMonths, setDurationMonths] = useState(3)
  const [weekday, setWeekday] = useState(5) // Saturday
  const [startTime, setStartTime] = useState('19:00')
  const [endTime, setEndTime] = useState('21:00')
  const [price, setPrice] = useState(9000)

  // Assign form
  const [assignPlanId, setAssignPlanId] = useState('')
  const [custName, setCustName] = useState('')
  const [custPhone, setCustPhone] = useState('')
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10))

  const { data: grounds = [] } = useQuery({
    queryKey: ['owner-grounds'],
    queryFn: async () => (await apiFetch(`${API_BASE}/owner/grounds`, { headers })).json(),
  })

  const { data: overview, isLoading } = useQuery({
    queryKey: ['memberships-overview'],
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/owner/memberships/overview`, { headers })
      if (!res.ok) throw new Error('Failed to load memberships')
      return res.json()
    },
  })

  const createPlan = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      setError('')
      const gId = groundId || grounds[0]?.id
      if (!gId) throw new Error(t('validation.selectGroundFirst'))
      const res = await apiFetch(`${API_BASE}/owner/memberships/plans`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: planName,
          ground_id: gId,
          duration_months: Number(durationMonths),
          weekdays: [Number(weekday)],
          start_time: `${startTime}:00`,
          end_time: `${endTime}:00`,
          price: Number(price),
        }),
      })
      if (!res.ok) throw new Error('Failed to create plan')
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['memberships-overview'] })
      setShowPlanDrawer(false)
      setPlanName('')
    },
    onError: (err: Error) => setError(err.message),
  })

  const assignMember = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      setError('')
      const pId = assignPlanId || overview?.plans?.[0]?.id
      if (!pId) throw new Error(t('validation.planRequired'))
      const res = await apiFetch(`${API_BASE}/owner/memberships/assign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          plan_id: pId,
          customer_name: custName,
          customer_phone: custPhone,
          start_date: startDate,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.detail?.message || t('validation.membershipConflict'))
      }
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['memberships-overview'] })
      qc.invalidateQueries({ queryKey: ['owner-bookings'] })
      setShowAssignDrawer(false)
      setCustName('')
      setCustPhone('')
    },
    onError: (err: Error) => setError(err.message),
  })

  const s = overview?.summary ?? { active_memberships: 0, total_plans: 0, total_collections: 0, renewals_due: 0 }
  const plans = overview?.plans ?? []
  const members = overview?.members ?? []

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('memberships.title')}</h1>
          <p className="text-xs text-brand-stone">{t('memberships.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => { setError(''); setShowPlanDrawer(true) }}>
            <Plus className="mr-1 h-4 w-4" /> {t('memberships.createPlanBtn')}
          </Button>
          <Button size="sm" onClick={() => { setError(''); setShowAssignDrawer(true) }}>
            <Plus className="mr-1 h-4 w-4" /> {t('memberships.assignMemberBtn')}
          </Button>
        </div>
      </div>

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('memberships.activeMemberships')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.active_memberships}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('memberships.membershipPlans')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.total_plans}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('memberships.totalCollections')}</p>
          <p className="mt-1 text-2xl font-semibold text-brand-olive">{formatCurrency(s.total_collections, lang)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('memberships.renewalsDue')}</p>
          <p className="mt-1 text-2xl font-semibold text-amber-700">{s.renewals_due}</p>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 rounded-md border border-brand-mist/60 bg-white p-1 w-fit">
        {(['overview', 'plans', 'members', 'renewals'] as MembershipTab[]).map((tKey) => (
          <button
            key={tKey}
            onClick={() => setTab(tKey)}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              tab === tKey ? 'bg-brand-forest text-white' : 'text-brand-forest hover:bg-brand-mist/20'
            }`}
          >
            {t(`memberships.tabs.${tKey}`)}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Card><p className="text-sm text-brand-stone">{t('memberships.loadingMemberships')}</p></Card>
      ) : tab === 'plans' ? (
        <div className="grid gap-4 md:grid-cols-2">
          {plans.length === 0 ? (
            <Card><p className="text-sm text-brand-stone">{t('memberships.noPlansYet')}</p></Card>
          ) : (
            plans.map((p: { id: string; name: string; duration_months: number; start_time: string; end_time: string; price: number }) => (
              <Card key={p.id}>
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold">{p.name}</h2>
                  <span className="text-sm font-semibold text-brand-olive">{formatCurrency(p.price, lang)}</span>
                </div>
                <p className="mt-1 text-xs text-brand-stone">
                  {t('memberships.monthsSummary', { months: p.duration_months, start: p.start_time, end: p.end_time })}
                </p>
              </Card>
            ))
          )}
        </div>
      ) : (
        <Card>
          <h2 className="mb-3 text-sm font-semibold">{t('memberships.activeMembersTitle')}</h2>
          {members.length === 0 ? (
            <p className="text-sm text-brand-stone">{t('memberships.noMembersYet')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                  <tr>
                    <th className="pb-2">{t('memberships.colMember')}</th>
                    <th className="pb-2">{t('memberships.colPlan')}</th>
                    <th className="pb-2">{t('memberships.colValidity')}</th>
                    <th className="pb-2 text-right">{t('memberships.colStatus')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-mist/30">
                  {members.map((m: { id: string; customer_name: string; customer_phone: string; plan_name: string; start_date: string; end_date: string; status: string }) => (
                    <tr key={m.id}>
                      <td className="py-2 font-medium">{m.customer_name} <span className="text-xs text-brand-stone">({m.customer_phone})</span></td>
                      <td className="py-2">{m.plan_name}</td>
                      <td className="py-2 text-xs text-brand-stone">{m.start_date} → {m.end_date}</td>
                      <td className="py-2 text-right text-xs font-medium text-brand-olive">{t(`statuses.${m.status}`, { defaultValue: m.status })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Create Plan Drawer */}
      {showPlanDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-brand-mist/40 pb-3">
              <h3 className="text-base font-semibold">{t('memberships.drawerCreatePlan')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setShowPlanDrawer(false)}><X className="h-4 w-4" /></button>
            </div>
            {error && <div className="mt-3 rounded bg-red-50 p-2 text-xs text-red-700">{error}</div>}
            <form onSubmit={(e) => createPlan.mutate(e)} className="mt-4 space-y-4">
              <FormField label={t('memberships.planNameLabel')} required>
                <input required placeholder={t('memberships.planNamePlaceholder')} value={planName} onChange={(e) => setPlanName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('memberships.eligibleGroundLabel')} required>
                <select value={groundId || grounds[0]?.id || ''} onChange={(e) => setGroundId(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm">
                  {grounds.map((g: { id: string; name: string }) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label={t('memberships.durationMonthsLabel')} required>
                  <input type="number" min={1} max={12} value={durationMonths} onChange={(e) => setDurationMonths(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('memberships.weeklyDayLabel')} required>
                  <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-2 text-sm">
                    {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                      <option key={d} value={d}>{t(`weekdays.${d}`)}</option>
                    ))}
                  </select>
                </FormField>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <FormField label={t('memberships.startTimeLabel')} required>
                  <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('memberships.endTimeLabel')} required>
                  <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
              </div>
              <FormField label={t('memberships.priceLabel')} required>
                <input type="number" min={100} value={price} onChange={(e) => setPrice(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <Button type="submit" className="w-full" disabled={createPlan.isPending}>{t('memberships.savePlanBtn')}</Button>
            </form>
          </div>
        </div>
      )}

      {/* Assign Member Drawer */}
      {showAssignDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-brand-mist/40 pb-3">
              <h3 className="text-base font-semibold">{t('memberships.drawerAssignMember')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setShowAssignDrawer(false)}><X className="h-4 w-4" /></button>
            </div>
            {error && <div className="mt-3 rounded bg-red-50 p-2 text-xs text-red-700">{error}</div>}
            <form onSubmit={(e) => assignMember.mutate(e)} className="mt-4 space-y-4">
              <FormField label={t('memberships.selectPlanLabel')} required>
                <select value={assignPlanId || plans[0]?.id || ''} onChange={(e) => setAssignPlanId(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm">
                  {plans.map((p: { id: string; name: string }) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </FormField>
              <FormField label={t('customers.fullNameLabel')} required>
                <input required placeholder={t('customers.fullNamePlaceholder')} value={custName} onChange={(e) => setCustName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('customers.mobileLabel')} required>
                <input required placeholder={t('customers.mobilePlaceholder')} value={custPhone} onChange={(e) => setCustPhone(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('memberships.startDateLabel')} required>
                <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <Button type="submit" className="w-full" disabled={assignMember.isPending}>
                {assignMember.isPending ? t('memberships.generatingSchedule') : t('memberships.activateMembershipBtn')}
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
