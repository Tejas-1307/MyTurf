import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { formatCurrency } from '@/lib/formatters'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type EventTab = 'events' | 'enquiries' | 'organizations'

export const OwnerEventsPage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const qc = useQueryClient()
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const [tab, setTab] = useState<EventTab>('events')
  const [showEventDrawer, setShowEventDrawer] = useState(false)
  const [showOrgDrawer, setShowOrgDrawer] = useState(false)
  const [showEnquiryDrawer, setShowEnquiryDrawer] = useState(false)
  const [error, setError] = useState('')

  // Event Booking form
  const [eventName, setEventName] = useState('')
  const [eventType, setEventType] = useState('Corporate Tournament')
  const [orgId, setOrgId] = useState('')
  const [selectedGroundIds, setSelectedGroundIds] = useState<string[]>([])
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [dailyStart, setDailyStart] = useState('09:00')
  const [dailyEnd, setDailyEnd] = useState('18:00')
  const [quotedAmount, setQuotedAmount] = useState(25000)
  const [collectedAmount, setCollectedAmount] = useState(10000)

  // Organization form
  const [orgName, setOrgName] = useState('')
  const [orgType, setOrgType] = useState('Corporate')
  const [contactPerson, setContactPerson] = useState('')
  const [orgPhone, setOrgPhone] = useState('')
  const [gstin, setGstin] = useState('')

  // Enquiry form
  const [enqTitle, setEnqTitle] = useState('')
  const [enqContact, setEnqContact] = useState('')
  const [enqPhone, setEnqPhone] = useState('')
  const [enqDate, setEnqDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [enqBudget, setEnqBudget] = useState(20000)

  const { data: grounds = [] } = useQuery({
    queryKey: ['owner-grounds'],
    queryFn: async () => (await apiFetch(`${API_BASE}/owner/grounds`, { headers })).json(),
  })

  const { data: overview, isLoading } = useQuery({
    queryKey: ['events-overview'],
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/owner/events/overview`, { headers })
      if (!res.ok) throw new Error('Failed to load events')
      return res.json()
    },
  })

  const createOrg = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      await apiFetch(`${API_BASE}/owner/events/organizations`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: orgName,
          org_type: orgType,
          contact_person: contactPerson,
          phone: orgPhone,
          gstin: gstin || null,
        }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['events-overview'] })
      setShowOrgDrawer(false)
      setOrgName('')
      setContactPerson('')
      setOrgPhone('')
    },
  })

  const createEnquiry = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      await apiFetch(`${API_BASE}/owner/events/enquiries`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: enqTitle,
          contact_name: enqContact,
          contact_phone: enqPhone,
          preferred_date: enqDate,
          estimated_budget: Number(enqBudget),
        }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['events-overview'] })
      setShowEnquiryDrawer(false)
      setEnqTitle('')
      setEnqContact('')
      setEnqPhone('')
    },
  })

  const bookEvent = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      setError('')
      const gIds = selectedGroundIds.length > 0 ? selectedGroundIds : grounds[0] ? [grounds[0].id] : []
      if (!gIds.length) throw new Error(t('validation.selectGroundFirst'))
      const res = await apiFetch(`${API_BASE}/owner/events/book`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organization_id: orgId || null,
          name: eventName,
          event_type: eventType,
          ground_ids: gIds,
          start_date: startDate,
          end_date: endDate,
          daily_start_time: `${dailyStart}:00`,
          daily_end_time: `${dailyEnd}:00`,
          quoted_amount: Number(quotedAmount),
          amount_collected: Number(collectedAmount),
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.detail?.message || t('validation.eventConflict'))
      }
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['events-overview'] })
      qc.invalidateQueries({ queryKey: ['calendar-events'] })
      setShowEventDrawer(false)
      setEventName('')
    },
    onError: (err: Error) => setError(err.message),
  })

  const s = overview?.summary ?? { total_enquiries: 0, confirmed_events: 0, total_organizations: 0, event_revenue: 0 }
  const orgs = overview?.organizations ?? []
  const enquiries = overview?.enquiries ?? []
  const events = overview?.events ?? []

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('events.title')}</h1>
          <p className="text-xs text-brand-stone">{t('events.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowOrgDrawer(true)}>
            <Plus className="mr-1 h-4 w-4" /> {t('events.addOrgBtn')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowEnquiryDrawer(true)}>
            <Plus className="mr-1 h-4 w-4" /> {t('events.newEnquiryBtn')}
          </Button>
          <Button size="sm" onClick={() => { setError(''); setShowEventDrawer(true) }}>
            <Plus className="mr-1 h-4 w-4" /> {t('events.bookEventBtn')}
          </Button>
        </div>
      </div>

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="cursor-pointer p-4" onClick={() => setTab('enquiries')}>
          <p className="text-xs text-brand-stone">{t('events.totalEnquiries')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.total_enquiries}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setTab('events')}>
          <p className="text-xs text-brand-stone">{t('events.confirmedEvents')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.confirmed_events}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setTab('organizations')}>
          <p className="text-xs text-brand-stone">{t('events.organizations')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.total_organizations}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('events.eventRevenueCollected')}</p>
          <p className="mt-1 text-2xl font-semibold text-brand-olive">{formatCurrency(s.event_revenue, lang)}</p>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 rounded-md border border-brand-mist/60 bg-white p-1 w-fit">
        {(['events', 'enquiries', 'organizations'] as EventTab[]).map((key) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              tab === key ? 'bg-brand-forest text-white' : 'text-brand-forest hover:bg-brand-mist/20'
            }`}
          >
            {t(`events.tabs.${key}`)}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Card><p className="text-sm text-brand-stone">{t('events.loadingEvents')}</p></Card>
      ) : tab === 'events' ? (
        <Card>
          <h2 className="mb-3 text-sm font-semibold">{t('events.confirmedEventsTitle')}</h2>
          {events.length === 0 ? (
            <p className="text-sm text-brand-stone">{t('events.noEventsYet')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                  <tr>
                    <th className="pb-2">{t('events.colEvent')}</th>
                    <th className="pb-2">{t('events.colOrganization')}</th>
                    <th className="pb-2">{t('events.colDatesHours')}</th>
                    <th className="pb-2">{t('events.colGrounds')}</th>
                    <th className="pb-2 text-right">{t('events.colQuotedPaid')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-mist/30">
                  {events.map((ev: { id: string; name: string; event_type: string; organization_name: string; start_date: string; end_date: string; daily_start_time: string; daily_end_time: string; grounds_count: number; quoted_amount: number; amount_collected: number }) => (
                    <tr key={ev.id}>
                      <td className="py-2.5">
                        <p className="font-medium">{ev.name}</p>
                        <p className="text-xs text-brand-stone">{t(`events.eventTypes.${ev.event_type}`, { defaultValue: ev.event_type })}</p>
                      </td>
                      <td className="py-2.5">{ev.organization_name}</td>
                      <td className="py-2.5 text-xs text-brand-stone">
                        {ev.start_date} → {ev.end_date} ({ev.daily_start_time}–{ev.daily_end_time})
                      </td>
                      <td className="py-2.5">{ev.grounds_count}</td>
                      <td className="py-2.5 text-right">
                        <span className="font-medium">{formatCurrency(ev.quoted_amount, lang)}</span>
                        <span className="block text-xs text-brand-olive">{t('events.paidLabel', { amount: formatCurrency(ev.amount_collected, lang) })}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : tab === 'enquiries' ? (
        <Card>
          <h2 className="mb-3 text-sm font-semibold">{t('events.enquiriesTitle')}</h2>
          {enquiries.length === 0 ? (
            <p className="text-sm text-brand-stone">{t('events.noEnquiriesYet')}</p>
          ) : (
            <div className="space-y-2">
              {enquiries.map((eq: { id: string; title: string; contact_name: string; contact_phone: string; preferred_date: string; estimated_budget: number; status: string }) => (
                <div key={eq.id} className="flex items-center justify-between rounded-md border border-brand-mist/40 px-4 py-2.5 text-sm">
                  <div>
                    <p className="font-medium">{eq.title}</p>
                    <p className="text-xs text-brand-stone">{eq.contact_name} ({eq.contact_phone}) · {eq.preferred_date}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-medium">{t('common.estimated')} {formatCurrency(eq.estimated_budget, lang)}</p>
                    <span className="text-[11px] text-brand-olive">{t(`statuses.${eq.status}`, { defaultValue: eq.status })}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : (
        <Card>
          <h2 className="mb-3 text-sm font-semibold">{t('events.orgsCrmTitle')}</h2>
          {orgs.length === 0 ? (
            <p className="text-sm text-brand-stone">{t('events.noOrgsYet')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                  <tr>
                    <th className="pb-2">{t('events.colOrganization')}</th>
                    <th className="pb-2">{t('events.colType')}</th>
                    <th className="pb-2">{t('events.colPrimaryContact')}</th>
                    <th className="pb-2 text-right">{t('common.action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-mist/30">
                  {orgs.map((o: { id: string; name: string; org_type: string; contact_person: string; phone: string }) => (
                    <tr key={o.id}>
                      <td className="py-2.5 font-medium">{o.name}</td>
                      <td className="py-2.5 text-xs text-brand-stone">{t(`events.orgTypes.${o.org_type}`, { defaultValue: o.org_type })}</td>
                      <td className="py-2.5 text-xs">{o.contact_person} · {o.phone}</td>
                      <td className="py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setOrgId(o.id)
                            setEventName(t('events.defaultRepeatEventName', { org: o.name }))
                            setShowEventDrawer(true)
                          }}
                        >
                          {t('events.createRepeatEventBtn')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Book Multi-Ground Event Drawer */}
      {showEventDrawer && createPortal(
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]"
          onClick={() => setShowEventDrawer(false)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-white text-brand-forest shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-brand-mist/40 px-6 py-4">
              <h3 className="text-base font-semibold">{t('events.drawerBookEventTitle')}</h3>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setShowEventDrawer(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-brand-mist/60 text-brand-forest transition-colors hover:bg-brand-mist/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => bookEvent.mutate(e)} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
                {error && <div className="rounded bg-red-50 p-2 text-xs text-red-700">{error}</div>}
                <FormField label={t('events.eventNameLabel')} required>
                  <input required placeholder={t('events.eventNamePlaceholder')} value={eventName} onChange={(e) => setEventName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('events.eventTypeLabel')} required>
                    <select value={eventType} onChange={(e) => setEventType(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-2 text-sm">
                      <option value="Corporate Tournament">{t('events.eventTypes.Corporate Tournament')}</option>
                      <option value="School Sports Event">{t('events.eventTypes.School Sports Event')}</option>
                      <option value="College Tournament">{t('events.eventTypes.College Tournament')}</option>
                      <option value="Cricket Tournament">{t('events.eventTypes.Cricket Tournament')}</option>
                      <option value="Football Tournament">{t('events.eventTypes.Football Tournament')}</option>
                      <option value="Full-Day Ground Rental">{t('events.eventTypes.Full-Day Ground Rental')}</option>
                    </select>
                  </FormField>
                  <FormField label={t('events.orgLabel')} optional>
                    <select value={orgId} onChange={(e) => setOrgId(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-2 text-sm">
                      <option value="">{t('common.direct')}</option>
                      {orgs.map((o: { id: string; name: string }) => (
                        <option key={o.id} value={o.id}>{o.name}</option>
                      ))}
                    </select>
                  </FormField>
                </div>
                <FormField label={t('events.selectGroundsLabel')} helperText={t('events.selectGroundsHelper')}>
                  <div className="space-y-1.5 rounded-md border border-brand-mist/40 p-2.5">
                    {grounds.map((g: { id: string; name: string }) => (
                      <label key={g.id} className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={selectedGroundIds.includes(g.id)}
                          onChange={(e) =>
                            setSelectedGroundIds((prev) =>
                              e.target.checked ? [...prev, g.id] : prev.filter((id) => id !== g.id)
                            )
                          }
                        />
                        <span>{g.name}</span>
                      </label>
                    ))}
                  </div>
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('events.startDateLabel')} required>
                    <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-2 text-sm" />
                  </FormField>
                  <FormField label={t('events.endDateLabel')} required>
                    <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-2 text-sm" />
                  </FormField>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('events.dailyStartLabel')} required>
                    <input type="time" value={dailyStart} onChange={(e) => setDailyStart(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-2 text-sm" />
                  </FormField>
                  <FormField label={t('events.dailyEndLabel')} required>
                    <input type="time" value={dailyEnd} onChange={(e) => setDailyEnd(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-2 text-sm" />
                  </FormField>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('events.quotedAmountLabel')} required>
                    <input type="number" min={0} value={quotedAmount} onChange={(e) => setQuotedAmount(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                  </FormField>
                  <FormField label={t('events.advanceCollectedLabel')} optional>
                    <input type="number" min={0} value={collectedAmount} onChange={(e) => setCollectedAmount(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                  </FormField>
                </div>
              </div>
              <div className="shrink-0 border-t border-brand-mist/40 px-6 py-4">
                <Button type="submit" className="w-full" disabled={bookEvent.isPending}>
                  {bookEvent.isPending ? t('events.checkingAvailability') : t('events.confirmEventBookingBtn')}
                </Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Add Organization Drawer */}
      {showOrgDrawer && createPortal(
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]"
          onClick={() => setShowOrgDrawer(false)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-white text-brand-forest shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-brand-mist/40 px-6 py-4">
              <h3 className="text-base font-semibold">{t('events.drawerAddOrgTitle')}</h3>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setShowOrgDrawer(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-brand-mist/60 text-brand-forest transition-colors hover:bg-brand-mist/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => createOrg.mutate(e)} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
                <FormField label={t('events.orgNameLabel')} required>
                  <input required placeholder={t('events.orgNamePlaceholder')} value={orgName} onChange={(e) => setOrgName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('events.orgTypeLabel')} required>
                  <select value={orgType} onChange={(e) => setOrgType(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm">
                    <option value="Corporate">{t('events.orgTypes.Corporate')}</option>
                    <option value="School">{t('events.orgTypes.School')}</option>
                    <option value="College">{t('events.orgTypes.College')}</option>
                    <option value="Sports Academy">{t('events.orgTypes.Sports Academy')}</option>
                    <option value="Housing Society">{t('events.orgTypes.Housing Society')}</option>
                  </select>
                </FormField>
                <FormField label={t('events.contactPersonLabel')} required>
                  <input required placeholder={t('events.contactPersonPlaceholder')} value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('events.contactMobileLabel')} required>
                  <input required placeholder={t('customers.mobilePlaceholder')} value={orgPhone} onChange={(e) => setOrgPhone(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('events.gstLabel')} optional>
                  <input placeholder={t('events.gstPlaceholder')} value={gstin} onChange={(e) => setGstin(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
              </div>
              <div className="shrink-0 border-t border-brand-mist/40 px-6 py-4">
                <Button type="submit" className="w-full" disabled={createOrg.isPending}>{t('events.saveOrgBtn')}</Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* New Enquiry Drawer */}
      {showEnquiryDrawer && createPortal(
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]"
          onClick={() => setShowEnquiryDrawer(false)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-white text-brand-forest shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-brand-mist/40 px-6 py-4">
              <h3 className="text-base font-semibold">{t('events.drawerNewEnquiryTitle')}</h3>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setShowEnquiryDrawer(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-brand-mist/60 text-brand-forest transition-colors hover:bg-brand-mist/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => createEnquiry.mutate(e)} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
                <FormField label={t('events.enquiryTitleLabel')} required>
                  <input required placeholder={t('events.enquiryTitlePlaceholder')} value={enqTitle} onChange={(e) => setEnqTitle(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('events.contactPersonLabel')} required>
                  <input required placeholder={t('events.contactNamePlaceholder')} value={enqContact} onChange={(e) => setEnqContact(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('events.contactMobileLabel')} required>
                  <input required placeholder={t('customers.mobilePlaceholder')} value={enqPhone} onChange={(e) => setEnqPhone(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('events.preferredDateLabel')} required>
                    <input type="date" value={enqDate} onChange={(e) => setEnqDate(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-2 text-sm" />
                  </FormField>
                  <FormField label={t('events.estimatedBudgetLabel')} optional>
                    <input type="number" min={0} value={enqBudget} onChange={(e) => setEnqBudget(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                  </FormField>
                </div>
              </div>
              <div className="shrink-0 border-t border-brand-mist/40 px-6 py-4">
                <Button type="submit" className="w-full" disabled={createEnquiry.isPending}>{t('events.saveEnquiryBtn')}</Button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
