import React, { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { MessageCircle, Plus, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { FilterSelect, SearchFilter } from '@/components/filters/GlobalFilters'
import { AppLanguage, formatCurrency, formatDateTime, normalizeLanguage } from '@/lib/formatters'
import { buildCustomerMessage } from '@/lib/communications'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

interface CustomerRow {
  id: string
  name: string
  phone: string
  email: string | null
  total_bookings: number
  completed_bookings: number
  total_booking_value: number
  amount_paid: number
  outstanding_balance: number
  last_booking_date: string | null
  customer_type: string
}

export const OwnerCustomersPage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const qc = useQueryClient()
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const [search, setSearch] = useState('')
  const [segment, setSegment] = useState('')
  const [commLang, setCommLang] = useState<AppLanguage>(() => normalizeLanguage(lang))
  const [showAddDrawer, setShowAddDrawer] = useState(false)
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['customers-intelligence', search, segment],
    queryFn: async () => {
      const params = new URLSearchParams()
      if (search) params.set('search', search)
      if (segment) params.set('segment', segment)
      const res = await apiFetch(`${API_BASE}/owner/customers/intelligence?${params}`, { headers })
      if (!res.ok) throw new Error('Failed to load customers')
      return res.json()
    },
  })

  const { data: profileData } = useQuery({
    queryKey: ['customer-profile', selectedCustomerId],
    enabled: Boolean(selectedCustomerId),
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/owner/customers/${selectedCustomerId}/profile`, { headers })
      if (!res.ok) throw new Error('Failed to load profile')
      return res.json()
    },
  })

  const addCustomer = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      await apiFetch(`${API_BASE}/owner/customers`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: name || 'Guest', phone, notes }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers-intelligence'] })
      setShowAddDrawer(false)
      setName('')
      setPhone('')
      setNotes('')
    },
  })

  const s = data?.summary ?? { total_customers: 0, repeat_customers: 0, new_this_month: 0, outstanding_dues: 0 }
  const customers: CustomerRow[] = data?.customers ?? []

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('customers.title')}</h1>
          <p className="text-xs text-brand-stone">{t('customers.subtitle')}</p>
        </div>
        <Button size="sm" onClick={() => setShowAddDrawer(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> {t('customers.addCustomerBtn')}
        </Button>
      </div>

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="cursor-pointer p-4" onClick={() => setSegment('')}>
          <p className="text-xs text-brand-stone">{t('customers.totalCustomers')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.total_customers}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setSegment('repeat')}>
          <p className="text-xs text-brand-stone">{t('customers.repeatCustomers')}</p>
          <p className="mt-1 text-2xl font-semibold text-brand-olive">{s.repeat_customers}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('customers.newThisMonth')}</p>
          <p className="mt-1 text-2xl font-semibold">{s.new_this_month}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setSegment('dues')}>
          <p className="text-xs text-brand-stone">{t('customers.outstandingDues')}</p>
          <p className="mt-1 text-2xl font-semibold text-amber-700">{formatCurrency(s.outstanding_dues, lang)}</p>
        </Card>
      </div>

      {/* Search & Segment Filter */}
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <SearchFilter
            value={search}
            onChange={setSearch}
            placeholder={t('customers.searchPlaceholder')}
            className="flex-1"
          />
          <FilterSelect placeholderOption={t('customers.allCustomersOption')} value={segment} onChange={(e) => setSegment(e.target.value)}>
            <option value="repeat">{t('customers.segmentRepeat')}</option>
            <option value="regular">{t('customers.segmentRegular')}</option>
            <option value="inactive">{t('customers.segmentInactive')}</option>
            <option value="dues">{t('customers.segmentDues')}</option>
          </FilterSelect>
          <FilterSelect
            aria-label={t('comms.messageLanguage')}
            value={commLang}
            onChange={(e) => setCommLang(normalizeLanguage(e.target.value))}
          >
            <option value="en">{t('comms.messageLanguage')}: English</option>
            <option value="mr">{t('comms.messageLanguage')}: मराठी</option>
            <option value="hi">{t('comms.messageLanguage')}: हिन्दी</option>
          </FilterSelect>
        </div>

        {isLoading ? (
          <p className="mt-4 text-sm text-brand-stone">{t('customers.loadingCustomers')}</p>
        ) : customers.length === 0 ? (
          <p className="mt-6 text-center text-sm text-brand-stone">
            {t('customers.emptyCustomers')}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                <tr>
                  <th className="pb-2">{t('customers.colCustomer')}</th>
                  <th className="pb-2">{t('customers.colType')}</th>
                  <th className="pb-2">{t('customers.colBookings')}</th>
                  <th className="pb-2">{t('customers.colTotalValue')}</th>
                  <th className="pb-2">{t('customers.colOutstanding')}</th>
                  <th className="pb-2 text-right">{t('customers.colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-mist/30">
                {customers.map((c) => {
                  const rawMessage = c.outstanding_balance > 0
                    ? buildCustomerMessage('paymentReminder', commLang, {
                        customerName: c.name,
                        amount: c.outstanding_balance,
                        reference: c.phone,
                      })
                    : buildCustomerMessage('bookingConfirmation', commLang, {
                        customerName: c.name,
                        amount: c.total_booking_value,
                        reference: c.phone,
                      })
                  const waText = encodeURIComponent(rawMessage)
                  return (
                    <tr key={c.id} className="hover:bg-brand-mist/10">
                      <td className="py-2.5">
                        <p className="font-medium">{c.name}</p>
                        <p className="text-xs text-brand-stone">{c.phone}</p>
                      </td>
                      <td className="py-2.5">
                        <span className="rounded-full bg-brand-sage/20 px-2 py-0.5 text-[11px] font-medium text-brand-forest">
                          {t(`statuses.${c.customer_type}`, { defaultValue: c.customer_type })}
                        </span>
                      </td>
                      <td className="py-2.5">{c.total_bookings}</td>
                      <td className="py-2.5">{formatCurrency(c.total_booking_value, lang)}</td>
                      <td className="py-2.5 text-amber-700">{formatCurrency(c.outstanding_balance, lang)}</td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <a
                            href={`https://wa.me/91${c.phone.replace(/\D/g, '')}?text=${waText}`}
                            target="_blank"
                            rel="noreferrer"
                            title={t('comms.sendWhatsApp')}
                            className="rounded p-1.5 text-brand-olive hover:bg-brand-mist/20"
                          >
                            <MessageCircle className="h-4 w-4" />
                          </a>
                          <Button size="sm" variant="ghost" onClick={() => setSelectedCustomerId(c.id)}>
                            {t('customers.profileBtn')}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Quick Add Customer Drawer */}
      {showAddDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="h-full w-full max-w-md bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-brand-mist/40 pb-3">
              <h3 className="text-base font-semibold">{t('customers.drawerAddTitle')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setShowAddDrawer(false)}><X className="h-4 w-4" /></button>
            </div>
            <form onSubmit={(e) => addCustomer.mutate(e)} className="mt-4 space-y-4">
              <FormField label={t('customers.fullNameLabel')} optional>
                <input placeholder={t('customers.fullNamePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('customers.mobileLabel')} required helperText={t('customers.mobileHelper')}>
                <input required placeholder={t('customers.mobilePlaceholder')} value={phone} onChange={(e) => setPhone(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('customers.notesLabel')} optional>
                <input placeholder={t('customers.notesPlaceholder')} value={notes} onChange={(e) => setNotes(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <Button type="submit" className="w-full" disabled={addCustomer.isPending}>{t('customers.saveCustomer')}</Button>
            </form>
          </div>
        </div>
      )}

      {/* Customer Profile Drawer */}
      {selectedCustomerId && profileData && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-brand-mist/40 pb-3">
              <div>
                <h3 className="text-base font-semibold">{profileData.customer.name}</h3>
                <p className="text-xs text-brand-stone">{profileData.customer.phone}</p>
              </div>
              <button type="button" aria-label={t('common.close')} onClick={() => setSelectedCustomerId(null)}><X className="h-4 w-4" /></button>
            </div>
            <h4 className="text-xs font-semibold uppercase text-brand-stone">{t('customers.bookingHistory')}</h4>
            {profileData.bookings.length === 0 ? (
              <p className="text-xs text-brand-stone">{t('customers.noBookingHistory')}</p>
            ) : (
              <div className="space-y-2">
                {profileData.bookings.map((b: { id: string; booking_type: string; start_time: string; final_amount: number; payment_status: string; status: string }) => (
                  <div key={b.id} className="rounded-md border border-brand-mist/40 p-2.5 text-xs">
                    <div className="flex justify-between font-medium">
                      <span>{t(`bookingTypes.${b.booking_type}`, { defaultValue: b.booking_type })}</span>
                      <span>{formatCurrency(b.final_amount, lang)} · {t(`statuses.${b.payment_status}`, { defaultValue: b.payment_status })}</span>
                    </div>
                    <p className="mt-0.5 text-brand-stone">{formatDateTime(b.start_time, lang)} · {t(`statuses.${b.status}`, { defaultValue: b.status })}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
