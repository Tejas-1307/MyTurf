import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Card } from '@/components/ui/Card'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

export const SuperAdminDashboard = () => {
  const { t } = useTranslation()
  const token = localStorage.getItem('turfos_token')
  const { data, isLoading } = useQuery({
    queryKey: ['super-admin-dashboard'],
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/super-admin/dashboard`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!res.ok) throw new Error(t('validation.loadFailed'))
      return res.json()
    },
    retry: false,
  })

  if (isLoading) return <p className="text-sm text-brand-stone">{t('admin.loadingPlatform')}</p>

  const b = data?.businesses ?? { total: 0, active: 0, trial: 0, suspended: 0 }
  const infra = data?.infrastructure ?? { total_venues: 0, total_grounds: 0, total_users: 0 }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t('admin.platformOverview')}</h1>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs font-medium text-brand-stone">{t('admin.totalBusinesses')}</p>
          <p className="mt-2 text-3xl font-semibold">{b.total}</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-brand-stone">{t('admin.activeBusinesses')}</p>
          <p className="mt-2 text-3xl font-semibold text-brand-olive">{b.active}</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-brand-stone">{t('admin.trialBusinesses')}</p>
          <p className="mt-2 text-3xl font-semibold">{b.trial}</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-brand-stone">{t('admin.totalGrounds')}</p>
          <p className="mt-2 text-3xl font-semibold">{infra.total_grounds}</p>
        </Card>
      </div>
    </div>
  )
}
