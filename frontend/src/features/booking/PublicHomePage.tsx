import { AlertCircle, ArrowRight, Building2, MapPin, Search } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

interface PublicTenantSummary {
  id: string
  name: string
  slug: string
  tagline: string
  city: string
  venue_count: number
  ground_count: number
  primary_brand_color: string
}

interface PublicSite {
  tenant: { slug: string }
}

export const PublicHomePage = () => {
  const { t } = useTranslation()
  const { data: site, isLoading, isError } = useQuery<PublicSite | null>({
    queryKey: ['public-host-site', window.location.host],
    queryFn: async () => {
      const response = await fetch(`${API_BASE}/public/site`, {
        headers: { 'X-Forwarded-Host': window.location.host },
      })
      if (response.status === 404) return null
      if (!response.ok) throw new Error('Could not resolve this turf site')
      return response.json()
    },
  })

  if (isLoading) {
    return <p className="p-6 text-center text-sm text-brand-stone">{t('directory.loading')}</p>
  }
  if (isError) {
    return (
      <div className="mx-auto max-w-xl p-6 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-red-700" />
        <p className="mt-3 text-sm text-red-700">{t('directory.loadError')}</p>
        <Link className="mt-4 inline-block text-sm underline" to="/directory">
          {t('directory.browse')}
        </Link>
      </div>
    )
  }
  if (site) return <Navigate to={`/book/${site.tenant.slug}`} replace />
  return <TurfDirectoryPage />
}

export const TurfDirectoryPage = () => {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const { data, isLoading, isError } = useQuery<{ tenants: PublicTenantSummary[] }>({
    queryKey: ['public-tenant-directory'],
    queryFn: async () => {
      const response = await fetch(`${API_BASE}/public/tenants`)
      if (!response.ok) throw new Error('Could not load turf directory')
      return response.json()
    },
  })
  const tenants = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return (data?.tenants ?? []).filter((tenant) =>
      [tenant.name, tenant.tagline, tenant.city].some((value) =>
        value.toLocaleLowerCase().includes(query),
      ),
    )
  }, [data?.tenants, search])

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-brand-forest">
      <header className="border-b border-brand-mist/50 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-brand-forest p-2 text-white">
              <Building2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-semibold">{t('directory.title')}</h1>
              <p className="text-xs text-brand-stone">{t('directory.subtitle')}</p>
            </div>
          </div>
          <LanguageSwitcher />
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <section className="rounded-xl bg-brand-forest px-5 py-8 text-white sm:px-8 sm:py-10">
          <p className="text-sm font-medium text-white/75">{t('directory.eyebrow')}</p>
          <h2 className="mt-2 max-w-2xl text-2xl font-bold sm:text-3xl">{t('directory.headline')}</h2>
          <p className="mt-3 max-w-2xl text-sm text-white/80">{t('directory.description')}</p>
          <label className="mt-6 flex max-w-xl items-center gap-3 rounded-lg bg-white px-3 text-brand-forest">
            <Search className="h-4 w-4 shrink-0 text-brand-stone" aria-hidden="true" />
            <span className="sr-only">{t('directory.searchLabel')}</span>
            <input
              className="h-11 min-w-0 flex-1 border-0 bg-transparent text-sm outline-none"
              placeholder={t('directory.searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </section>

        {isLoading ? (
          <p role="status" className="py-8 text-center text-sm text-brand-stone">
            {t('directory.loading')}
          </p>
        ) : isError ? (
          <Card className="py-8 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-red-700" aria-hidden="true" />
            <p className="mt-3 text-sm text-red-700">{t('directory.loadError')}</p>
          </Card>
        ) : tenants.length === 0 ? (
          <Card className="py-10 text-center">
            <Building2 className="mx-auto h-8 w-8 text-brand-stone" aria-hidden="true" />
            <h2 className="mt-3 font-semibold">{t('directory.emptyTitle')}</h2>
            <p className="mt-1 text-sm text-brand-stone">{t('directory.emptyDescription')}</p>
          </Card>
        ) : (
          <section aria-label={t('directory.resultsLabel')} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {tenants.map((tenant) => (
              <Card key={tenant.id} className="flex min-h-56 flex-col">
                <div className="mb-4 h-1.5 w-14 rounded-full" style={{ backgroundColor: tenant.primary_brand_color }} />
                <h2 className="text-lg font-semibold">{tenant.name}</h2>
                <p className="mt-1 min-h-10 text-sm text-brand-stone">
                  {tenant.tagline || t('directory.defaultTagline')}
                </p>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-brand-stone">
                  {tenant.city && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                      {tenant.city}
                    </span>
                  )}
                  <span>{t('directory.groundCount', { count: tenant.ground_count })}</span>
                </div>
                <Link to={`/book/${tenant.slug}`} className="mt-auto pt-5">
                  <Button className="w-full justify-between">
                    {t('directory.viewTurf')}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </Link>
              </Card>
            ))}
          </section>
        )}
      </main>
    </div>
  )
}
