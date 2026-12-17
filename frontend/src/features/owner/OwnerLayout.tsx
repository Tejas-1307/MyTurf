import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, Calendar, CreditCard, LayoutDashboard, LogOut, MapPin, Menu, Repeat, Settings, SlidersHorizontal, Trophy, Users, ClipboardList, X } from 'lucide-react'
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher'
import { OfflineBanner } from '@/components/layout/OfflineBanner'
import { ThemeToggle } from '@/components/layout/ThemeToggle'
import { apiFetch } from '@/lib/api'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'

export const OwnerLayout = () => {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [shutterOpen, setShutterOpen] = useState(false)
  const token = localStorage.getItem('turfos_token')

  const { data: branding } = useQuery({
    queryKey: ['owner-branding'],
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/owner/branding`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!res.ok) return null
      return res.json()
    },
    enabled: Boolean(token),
    retry: false,
  })

  const brandName = branding?.display_name || t('app.name')
  const brandLogo = branding?.logo_url || '/icons/icon.svg'

  const handleLogout = async () => {
    try {
      await apiFetch(`${API_BASE}/auth/logout`, { method: 'POST' })
    } catch (error) {
      console.error('Unable to revoke the current session', error)
    } finally {
      localStorage.removeItem('turfos_token')
      localStorage.removeItem('turfos_lang')
      navigate('/owner/login')
    }
  }

  if (!token) return <Navigate to="/owner/login" replace />

  const navItems = [
    { to: '/owner/dashboard', label: t('nav.overview'), icon: LayoutDashboard },
    { to: '/owner/calendar', label: t('nav.calendar'), icon: Calendar },
    { to: '/owner/bookings', label: t('nav.bookings'), icon: ClipboardList },
    { to: '/owner/venues', label: t('nav.venues'), icon: MapPin },
    { to: '/owner/customers', label: t('nav.customers'), icon: Users },
    { to: '/owner/memberships', label: t('nav.memberships'), icon: Repeat },
    { to: '/owner/events', label: t('nav.events'), icon: Trophy },
    { to: '/owner/finance', label: t('nav.payments'), icon: CreditCard },
    { to: '/owner/reports', label: t('nav.reports'), icon: BarChart3 },
    { to: '/owner/settings', label: t('nav.settings'), icon: Settings },
  ]

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-brand-forest">
      <OfflineBanner />
      {/* Awwwards-Style Animated Mobile Drawer */}
      <div
        className={`fixed inset-0 z-50 flex md:hidden ${
          mobileOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        aria-hidden={!mobileOpen}
      >
        <div
          onClick={() => setMobileOpen(false)}
          className={`fixed inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity duration-500 ease-[cubic-bezier(0.19,1,0.22,1)] ${
            mobileOpen ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <aside
          className={`relative z-10 flex w-72 max-w-[82vw] flex-col justify-between bg-white shadow-2xl transition-transform duration-500 ease-[cubic-bezier(0.19,1,0.22,1)] ${
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {/* Organic SVG wave edge */}
          <svg
            viewBox="0 0 24 800"
            preserveAspectRatio="none"
            className={`pointer-events-none absolute -right-5 top-0 h-full w-6 fill-white dark:fill-[#171E18] transition-all duration-700 ease-[cubic-bezier(0.19,1,0.22,1)] ${
              mobileOpen ? 'scale-x-0 opacity-0' : 'scale-x-100 opacity-100'
            }`}
          >
            <path d="M0,0 C18,200 24,400 0,800 L0,0 Z" />
          </svg>

          <div>
            <div className="flex items-center justify-between border-b border-brand-mist/40 px-5 py-4">
              <div
                className={`flex items-center gap-3 transition-all duration-500 ease-[cubic-bezier(0.19,1,0.22,1)] ${
                  mobileOpen ? 'translate-x-0 opacity-100 delay-75' : '-translate-x-3 opacity-0'
                }`}
              >
                <img src={brandLogo} alt={brandName} className="h-8 w-8 rounded-md object-contain" />
                <span className="text-sm font-semibold">{brandName}</span>
              </div>
              <button
                onClick={() => setMobileOpen(false)}
                aria-label={t('nav.closeMenu')}
                className="rounded-lg p-1.5 transition-transform duration-300 hover:bg-brand-mist/20 active:scale-90"
              >
                <X className={`h-5 w-5 transition-transform duration-500 ${mobileOpen ? 'rotate-0' : '-rotate-90'}`} />
              </button>
            </div>
            <nav className="space-y-1 p-3">
              {navItems.map((item, idx) => {
                const Icon = item.icon
                const active = location.pathname === item.to
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    style={{ transitionDelay: mobileOpen ? `${idx * 38 + 70}ms` : '0ms' }}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-500 ease-[cubic-bezier(0.19,1,0.22,1)] ${
                      mobileOpen ? 'translate-x-0 opacity-100' : '-translate-x-6 opacity-0'
                    } ${
                      active
                        ? 'bg-brand-forest text-white shadow-sm'
                        : 'text-brand-forest hover:translate-x-1 hover:bg-brand-mist/20'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                )
              })}
            </nav>
          </div>

          {/* Bottom Controls inside Menu Panel */}
          <div
            style={{ transitionDelay: mobileOpen ? '360ms' : '0ms' }}
            className={`space-y-3 border-t border-brand-mist/40 p-4 transition-all duration-500 ease-[cubic-bezier(0.19,1,0.22,1)] ${
              mobileOpen ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-brand-stone">{t('common.theme')}</span>
              <ThemeToggle />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-brand-stone">{t('common.language')}</span>
              <LanguageSwitcher />
            </div>
            <button
              onClick={() => { setMobileOpen(false); handleLogout() }}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-brand-mist text-xs font-medium text-brand-forest transition-transform active:scale-95 hover:bg-brand-mist/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{t('nav.logout')}</span>
            </button>
          </div>
        </aside>
      </div>

      <div className="flex">
        <aside className="hidden w-64 flex-col justify-between border-r border-brand-mist/50 bg-white md:flex md:min-h-screen">
          <div>
            <div className="flex items-center gap-3 border-b border-brand-mist/40 px-5 py-4">
              <img src={brandLogo} alt={brandName} className="h-8 w-8 rounded-md object-contain" />
              <div>
                <p className="text-sm font-semibold">{brandName}</p>
                <p className="text-xs text-brand-stone">{t('app.ownerWorkspace')}</p>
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
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </Link>
                )
              })}
            </nav>
          </div>

          <div className="p-3">
            <div className="overflow-hidden rounded-lg border border-brand-mist/40">
              <img
                src="/images/sidebar-turf.jpg"
                alt="Turf Arena"
                className="h-36 w-full object-cover"
              />
            </div>
          </div>
        </aside>

        <div className="flex-1">
          <header className="relative z-20 flex h-14 items-center justify-between gap-2 border-b border-brand-mist/50 bg-white px-3.5 sm:h-16 sm:px-6">
            <button
              onClick={() => setMobileOpen(true)}
              aria-label={t('nav.openMenu')}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-brand-mist text-brand-forest transition-transform active:scale-95 hover:bg-brand-mist/20 md:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <span className="min-w-0 flex-1 truncate text-center text-sm font-semibold text-brand-forest md:text-left md:font-medium md:text-brand-stone">
              {brandName}
            </span>

            {/* Mobile Shutter Toggle */}
            <button
              onClick={() => setShutterOpen((prev) => !prev)}
              aria-label={t('nav.quickControls')}
              aria-expanded={shutterOpen}
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-brand-mist transition-all duration-300 active:scale-95 md:hidden ${
                shutterOpen ? 'bg-brand-forest text-white shadow-sm' : 'text-brand-forest hover:bg-brand-mist/20'
              }`}
            >
              <SlidersHorizontal className={`h-4 w-4 transition-transform duration-300 ${shutterOpen ? 'rotate-90' : 'rotate-0'}`} />
            </button>

            {/* Desktop Controls */}
            <div className="hidden shrink-0 items-center gap-3 md:flex">
              <ThemeToggle />
              <LanguageSwitcher />
              <button
                onClick={handleLogout}
                title={t('nav.logout')}
                aria-label={t('nav.logout')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand-mist px-3 text-xs font-medium text-brand-forest hover:bg-brand-mist/20"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t('nav.logout')}</span>
              </button>
            </div>
          </header>

          {/* Animated Mobile Quick Controls Shutter */}
          <div
            className={`grid overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] md:hidden ${
              shutterOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
            }`}
          >
            <div className="min-h-0 overflow-hidden">
              <div
                className={`flex flex-wrap items-center justify-between gap-2 border-b border-brand-mist/50 bg-white px-3.5 py-2.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  shutterOpen ? 'translate-y-0' : '-translate-y-2'
                }`}
              >
                <ThemeToggle />
                <div className="flex items-center gap-2">
                  <LanguageSwitcher />
                  <button
                    onClick={handleLogout}
                    title={t('nav.logout')}
                    aria-label={t('nav.logout')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand-mist px-3 text-xs font-medium text-brand-forest hover:bg-brand-mist/20"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>{t('nav.logout')}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
          <main className="mx-auto max-w-6xl p-4 sm:p-6">
            <div key={location.pathname} className="turfos-page-enter">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </div>
  )
}
