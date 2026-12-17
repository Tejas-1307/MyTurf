import React, { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { formatCurrency, formatDateTime } from '@/lib/formatters'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

type FinanceTab = 'pending' | 'transactions' | 'expenses' | 'closing'

export const OwnerFinancePage = () => {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage || i18n.language
  const qc = useQueryClient()
  const token = localStorage.getItem('turfos_token')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const [tab, setTab] = useState<FinanceTab>('pending')
  const [showExpenseDrawer, setShowExpenseDrawer] = useState(false)
  const [collectTarget, setCollectTarget] = useState<{ id: string; balance_due: number } | null>(null)
  const [collectAmount, setCollectAmount] = useState(0)
  const [collectMethod, setCollectMethod] = useState('UPI')
  const [collectRef, setCollectRef] = useState('')

  // Expense form
  const [expTitle, setExpTitle] = useState('')
  const [expCategory, setExpCategory] = useState('Electricity')
  const [expAmount, setExpAmount] = useState(0)
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [expMethod, setExpMethod] = useState('UPI')

  // Cash closing form
  const [openingCash, setOpeningCash] = useState(0)
  const [actualClosing, setActualClosing] = useState(0)
  const [closingExplanation, setClosingExplanation] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['finance-overview'],
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/owner/finance/overview`, { headers })
      if (!res.ok) throw new Error('Failed to load finance overview')
      return res.json()
    },
  })

  const collectPayment = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      if (!collectTarget) return
      await apiFetch(`${API_BASE}/owner/payments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          booking_id: collectTarget.id,
          amount: Number(collectAmount),
          method: collectMethod,
          reference: collectRef || null,
        }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['finance-overview'] })
      qc.invalidateQueries({ queryKey: ['owner-bookings'] })
      qc.invalidateQueries({ queryKey: ['owner-dashboard'] })
      setCollectTarget(null)
      setCollectRef('')
    },
  })

  const addExpense = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      await apiFetch(`${API_BASE}/owner/finance/expenses`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: expTitle,
          category: expCategory,
          amount: Number(expAmount),
          expense_date: expDate,
          payment_method: expMethod,
        }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['finance-overview'] })
      setShowExpenseDrawer(false)
      setExpTitle('')
      setExpAmount(0)
    },
  })

  const saveClosing = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault()
      await apiFetch(`${API_BASE}/owner/finance/cash-closing`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          closing_date: new Date().toISOString().slice(0, 10),
          opening_cash: Number(openingCash),
          actual_closing: Number(actualClosing),
          explanation: closingExplanation || null,
        }),
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['finance-overview'] })
      setClosingExplanation('')
    },
  })

  const s = data?.summary ?? {
    today_booking_value: 0,
    today_collections: 0,
    pending_collections: 0,
    monthly_collections: 0,
    monthly_expenses: 0,
    operating_surplus: 0,
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('finance.title')}</h1>
          <p className="text-xs text-brand-stone">{t('finance.subtitle')}</p>
        </div>
        <Button size="sm" onClick={() => setShowExpenseDrawer(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> {t('finance.addExpenseBtn')}
        </Button>
      </div>

      {/* 6 Financial Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('finance.todaysBookingValue')}</p>
          <p className="mt-1 text-xl font-semibold">{formatCurrency(s.today_booking_value, lang)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('finance.todaysCollections')}</p>
          <p className="mt-1 text-xl font-semibold text-brand-olive">{formatCurrency(s.today_collections, lang)}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setTab('pending')}>
          <p className="text-xs text-brand-stone">{t('finance.pendingCollections')}</p>
          <p className="mt-1 text-xl font-semibold text-amber-700">{formatCurrency(s.pending_collections, lang)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('finance.monthlyCollections')}</p>
          <p className="mt-1 text-xl font-semibold">{formatCurrency(s.monthly_collections, lang)}</p>
        </Card>
        <Card className="cursor-pointer p-4" onClick={() => setTab('expenses')}>
          <p className="text-xs text-brand-stone">{t('finance.monthlyExpenses')}</p>
          <p className="mt-1 text-xl font-semibold">{formatCurrency(s.monthly_expenses, lang)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-brand-stone">{t('finance.operatingSurplus')}</p>
          <p className="mt-1 text-xl font-semibold text-brand-forest">{formatCurrency(s.operating_surplus, lang)}</p>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 rounded-md border border-brand-mist/60 bg-white p-1 w-fit">
        {(['pending', 'transactions', 'expenses', 'closing'] as FinanceTab[]).map((key) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              tab === key ? 'bg-brand-forest text-white' : 'text-brand-forest hover:bg-brand-mist/20'
            }`}
          >
            {t(`finance.tabs.${key}`)}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Card><p className="text-sm text-brand-stone">{t('finance.loadingFinance')}</p></Card>
      ) : tab === 'pending' ? (
        <Card>
          <h2 className="text-sm font-semibold">{t('finance.pendingPaymentsTitle')}</h2>
          {!data?.pending_bookings?.length ? (
            <p className="mt-3 text-sm text-brand-stone">{t('finance.allPaidMsg')}</p>
          ) : (
            <div className="mt-4 space-y-2">
              {data.pending_bookings.map((b: { id: string; start_time: string; final_amount: number; amount_paid: number; balance_due: number; payment_status: string }) => (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-brand-mist/40 px-4 py-2.5 text-sm">
                  <div>
                    <p className="font-medium">
                      {t('finance.balanceDueLabel')} {formatCurrency(b.balance_due, lang)}{' '}
                      <span className="text-xs text-brand-stone">{t('common.ofAmount', { amount: formatCurrency(b.final_amount, lang) })}</span>
                    </p>
                    <p className="text-xs text-brand-stone">
                      {formatDateTime(b.start_time, lang)} · {t(`statuses.${b.payment_status}`, { defaultValue: b.payment_status })}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => {
                      setCollectTarget({ id: b.id, balance_due: b.balance_due })
                      setCollectAmount(b.balance_due)
                    }}
                  >
                    {t('finance.collectPaymentBtn')}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : tab === 'transactions' ? (
        <Card>
          <h2 className="text-sm font-semibold">{t('finance.txHistoryTitle')}</h2>
          {!data?.transactions?.length ? (
            <p className="mt-3 text-sm text-brand-stone">{t('finance.noPaymentsMsg')}</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                  <tr>
                    <th className="pb-2">{t('finance.colDate')}</th>
                    <th className="pb-2">{t('finance.colMethod')}</th>
                    <th className="pb-2">{t('finance.colReference')}</th>
                    <th className="pb-2 text-right">{t('finance.colAmount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-mist/30">
                  {data.transactions.map((tx: { id: string; created_at: string; method: string; reference: string | null; amount: number }) => (
                    <tr key={tx.id}>
                      <td className="py-2 text-xs text-brand-stone">{formatDateTime(tx.created_at, lang)}</td>
                      <td className="py-2 font-medium">{t(`paymentMethods.${tx.method}`, { defaultValue: tx.method })}</td>
                      <td className="py-2 text-xs text-brand-stone">{tx.reference || '—'}</td>
                      <td className="py-2 text-right font-medium text-brand-olive">{formatCurrency(tx.amount, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : tab === 'expenses' ? (
        <Card>
          <h2 className="text-sm font-semibold">{t('finance.recordedExpensesTitle')}</h2>
          {!data?.expenses?.length ? (
            <p className="mt-3 text-sm text-brand-stone">{t('finance.noExpensesMsg')}</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-brand-mist/40 text-xs text-brand-stone">
                  <tr>
                    <th className="pb-2">{t('finance.colTitle')}</th>
                    <th className="pb-2">{t('finance.colCategory')}</th>
                    <th className="pb-2">{t('finance.colDate')}</th>
                    <th className="pb-2 text-right">{t('finance.colAmount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-mist/30">
                  {data.expenses.map((e: { id: string; title: string; category: string; expense_date: string; amount: number }) => (
                    <tr key={e.id}>
                      <td className="py-2 font-medium">{e.title}</td>
                      <td className="py-2 text-xs text-brand-stone">{t(`finance.expenseCategories.${e.category}`, { defaultValue: e.category })}</td>
                      <td className="py-2 text-xs text-brand-stone">{e.expense_date}</td>
                      <td className="py-2 text-right font-medium">{formatCurrency(e.amount, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card className="max-w-lg">
          <h2 className="text-sm font-semibold">{t('finance.dailyCashClosingTitle')}</h2>
          <form onSubmit={(e) => saveClosing.mutate(e)} className="mt-4 space-y-3">
            <FormField label={t('finance.openingCashLabel')} required>
              <input type="number" min={0} value={openingCash} onChange={(e) => setOpeningCash(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
            </FormField>
            <FormField label={t('finance.actualClosingLabel')} required>
              <input type="number" min={0} value={actualClosing} onChange={(e) => setActualClosing(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
            </FormField>
            <FormField label={t('finance.explanationLabel')} optional>
              <input placeholder={t('finance.explanationPlaceholder')} value={closingExplanation} onChange={(e) => setClosingExplanation(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
            </FormField>
            <Button type="submit" disabled={saveClosing.isPending}>{t('finance.recordCashClosingBtn')}</Button>
          </form>
        </Card>
      )}

      {/* Collect Payment Modal */}
      {collectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <Card className="w-full max-w-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">{t('finance.collectModalTitle')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setCollectTarget(null)}><X className="h-4 w-4" /></button>
            </div>
            <form onSubmit={(e) => collectPayment.mutate(e)} className="space-y-3">
              <FormField label={t('finance.amountReceivedLabel')} required>
                <input type="number" min={1} max={collectTarget.balance_due} value={collectAmount} onChange={(e) => setCollectAmount(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('finance.paymentMethodLabel')} required>
                <select value={collectMethod} onChange={(e) => setCollectMethod(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm">
                  <option value="UPI">{t('paymentMethods.UPI')}</option>
                  <option value="CASH">{t('paymentMethods.CASH')}</option>
                  <option value="BANK_TRANSFER">{t('paymentMethods.BANK_TRANSFER')}</option>
                  <option value="ONLINE">{t('paymentMethods.ONLINE')}</option>
                </select>
              </FormField>
              <FormField label={t('finance.upiRefLabel')} optional>
                <input placeholder={t('finance.upiRefPlaceholder')} value={collectRef} onChange={(e) => setCollectRef(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <Button type="submit" className="w-full" disabled={collectPayment.isPending}>{t('finance.confirmCollectionBtn')}</Button>
            </form>
          </Card>
        </div>
      )}

      {/* Add Expense Drawer */}
      {showExpenseDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-brand-mist/40 pb-3">
              <h3 className="text-base font-semibold">{t('finance.expenseDrawerTitle')}</h3>
              <button type="button" aria-label={t('common.close')} onClick={() => setShowExpenseDrawer(false)}><X className="h-4 w-4" /></button>
            </div>
            <form onSubmit={(e) => addExpense.mutate(e)} className="mt-4 space-y-4">
              <FormField label={t('finance.expenseTitleLabel')} required>
                <input required placeholder={t('finance.expenseTitlePlaceholder')} value={expTitle} onChange={(e) => setExpTitle(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
              </FormField>
              <FormField label={t('finance.expenseCategoryLabel')} required>
                <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm">
                  {['Electricity', 'Water', 'Staff Salaries', 'Ground Maintenance', 'Cleaning', 'Equipment', 'Other'].map((cat) => (
                    <option key={cat} value={cat}>{t(`finance.expenseCategories.${cat}`)}</option>
                  ))}
                </select>
              </FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label={t('finance.colAmount')} required>
                  <input type="number" min={1} required value={expAmount} onChange={(e) => setExpAmount(Number(e.target.value))} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
                <FormField label={t('finance.expenseDateLabel')} required>
                  <input type="date" required value={expDate} onChange={(e) => setExpDate(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm" />
                </FormField>
              </div>
              <FormField label={t('finance.paymentMethodLabel')} required>
                <select value={expMethod} onChange={(e) => setExpMethod(e.target.value)} className="h-9 w-full rounded-md border border-brand-mist px-3 text-sm">
                  <option value="UPI">{t('paymentMethods.UPI')}</option>
                  <option value="CASH">{t('paymentMethods.CASH')}</option>
                  <option value="BANK_TRANSFER">{t('paymentMethods.BANK_TRANSFER')}</option>
                </select>
              </FormField>
              <Button type="submit" className="w-full" disabled={addExpense.isPending}>{t('finance.saveExpenseBtn')}</Button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
