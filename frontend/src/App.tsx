import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SuperAdminLayout } from '@/features/super-admin/SuperAdminLayout'
import { SuperAdminDashboard } from '@/features/super-admin/SuperAdminDashboard'
import { OwnerLayout } from '@/features/owner/OwnerLayout'
import { OwnerDashboard } from '@/features/owner/OwnerDashboard'
import { OwnerLoginPage } from '@/features/owner/OwnerLoginPage'
import { OwnerBookingsPage } from '@/features/owner/OwnerBookingsPage'
import { OwnerCalendarPage } from '@/features/owner/OwnerCalendarPage'
import { OwnerVenuesPage } from '@/features/owner/OwnerVenuesPage'
import { OwnerCustomersPage } from '@/features/owner/OwnerCustomersPage'
import { OwnerFinancePage } from '@/features/owner/OwnerFinancePage'
import { OwnerReportsPage } from '@/features/owner/OwnerReportsPage'
import { OwnerMembershipsPage } from '@/features/owner/OwnerMembershipsPage'
import { OwnerEventsPage } from '@/features/owner/OwnerEventsPage'
import { OwnerSettingsPage } from '@/features/owner/OwnerSettingsPage'
import { CustomerBookingPage } from '@/features/booking/CustomerBookingPage'
import { PublicHomePage, TurfDirectoryPage } from '@/features/booking/PublicHomePage'
import { Card } from '@/components/ui/Card'

const PlaceholderPage = ({ titleKey }: { titleKey: string }) => {
  const { t } = useTranslation()
  return (
    <Card>
      <h1 className="text-xl font-semibold">{t(titleKey)}</h1>
      <p className="mt-2 text-sm text-brand-stone">{t('admin.connectedDesc')}</p>
    </Card>
  )
}

export function App() {
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/super-admin" element={<SuperAdminLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<SuperAdminDashboard />} />
          <Route path="businesses" element={<PlaceholderPage titleKey="nav.businesses" />} />
          <Route path="plans" element={<PlaceholderPage titleKey="nav.plans" />} />
          <Route path="sports" element={<PlaceholderPage titleKey="nav.sports" />} />
          <Route path="audit-logs" element={<PlaceholderPage titleKey="nav.auditLogs" />} />
        </Route>

        <Route path="/owner/login" element={<OwnerLoginPage />} />
        <Route path="/owner" element={<OwnerLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<OwnerDashboard />} />
          <Route path="calendar" element={<OwnerCalendarPage />} />
          <Route path="bookings" element={<OwnerBookingsPage />} />
          <Route path="venues" element={<OwnerVenuesPage />} />
          <Route path="customers" element={<OwnerCustomersPage />} />
          <Route path="finance" element={<OwnerFinancePage />} />
          <Route path="reports" element={<OwnerReportsPage />} />
          <Route path="memberships" element={<OwnerMembershipsPage />} />
          <Route path="events" element={<OwnerEventsPage />} />
          <Route path="settings" element={<OwnerSettingsPage />} />
        </Route>

        <Route path="/" element={<PublicHomePage />} />
        <Route path="/directory" element={<TurfDirectoryPage />} />
        <Route path="/book/:slug" element={<CustomerBookingPage />} />
        <Route path="/q/:token" element={<CustomerBookingPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
