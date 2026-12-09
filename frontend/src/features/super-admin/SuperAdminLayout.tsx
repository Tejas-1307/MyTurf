import { Building2, CreditCard, LayoutDashboard, ShieldCheck, Trophy } from 'lucide-react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher'
import { OfflineBanner } from '@/components/layout/OfflineBanner'
import { ThemeToggle } from '@/components/layout/ThemeToggle'

export const SuperAdminLayout = () => {
  const { t } = useTranslation()
  const location = useLocation()

  const navItems = [
    { to: '/super-admin/dashboard', label: t('nav.overview'), icon: LayoutDashboard },
    { to: '/super-admin/businesses', label: t('nav.businesses'), icon: Building2 },
    { to: '/super-admin/plans', label: t('nav.plans'), icon: CreditCard },
    { to: '/super-admin/sports', label: t('nav.sports'), icon: Trophy },
    { to: '/super-admin/audit-logs', label: t('nav.auditLogs'), icon: ShieldCheck },
  ]

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-brand-forest">
      <OfflineBanner />
      <div className="flex">
        <aside className="hidden w-64 border-r border-brand-mist/50 bg-white md:block md:min-h-screen">
          <div className="flex items-center gap-3 border-b border-brand-mist/40 px-5 py-4">
            <img src="/icons/icon.svg" alt={t('app.name')} className="h-8 w-8 rounded-md" />
            <div>
              <p className="text-sm font-semibold">{t('app.name')}</p>
              <p className="text-xs text-brand-stone">{t('app.superAdmin')}</p>
            </div>
          </div>
          <nav className="space-y-1 p-3">
            {navItems.map((item) => {
              const Icon = item.icon
              const active = location.pathname === item.to
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                    active ? 'bg-brand-forest text-white' : 'text-brand-forest hover:bg-brand-mist/20'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              )
            })}
          </nav>
        </aside>

        <div className="flex-1">
          <header className="flex items-center justify-between border-b border-brand-mist/50 bg-white px-6 py-3">
            <span className="text-sm font-medium text-brand-stone">{t('app.controlCenter')}</span>
            <div className="flex items-center gap-3">
              <ThemeToggle />
              <LanguageSwitcher />
            </div>
          </header>
          <main className="mx-auto max-w-6xl p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  )
}
