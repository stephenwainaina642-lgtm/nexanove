import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { PortalLayout } from '@/components/PortalLayout';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { Toaster } from '@/components/ui/Toast';
import { EmptyState } from '@/components/ui/Feedback';
import { ForbiddenPage, NotFoundPage } from '@/pages/ErrorPages';
import Landing from '@/pages/Landing';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyOtpPage } from '@/pages/auth/AuthPages';
import { CustomerDashboard } from '@/pages/customer/CustomerDashboard';
import { CustomerBookings } from '@/pages/customer/CustomerBookings';
import { CustomerBookingDetail } from '@/pages/customer/CustomerBookingDetail';
import { CustomerBookMovePage } from '@/pages/customer/CustomerBookMovePage';
import { CustomerSupport } from '@/pages/customer/CustomerSupport';
import { CustomerProfile } from '@/pages/customer/CustomerProfile';
import { DriverDashboard } from '@/pages/driver/DriverDashboard';
import { DriverTrips } from '@/pages/driver/DriverTrips';
import { DriverTripDetail } from '@/pages/driver/DriverTripDetail';
import { DriverEarnings } from '@/pages/driver/DriverEarnings';
import { DriverVehicles } from '@/pages/driver/DriverVehicles';
import { DriverProfile } from '@/pages/driver/DriverProfile';
import { DriverSupport } from '@/pages/driver/DriverSupport';
import { DriverOnboarding } from '@/pages/driver/DriverOnboarding';
import { CompanyRegisterPage } from '@/pages/company/CompanyRegisterPage';
import { CompanyOverview } from '@/pages/company/CompanyOverview';
import { CompanyBookings } from '@/pages/company/CompanyBookings';
import { CompanyFleet } from '@/pages/company/CompanyFleet';
import { CompanyEarnings } from '@/pages/company/CompanyEarnings';
import { CompanyReports } from '@/pages/company/CompanyReports';
import { CompanyDrivers } from '@/pages/company/CompanyDrivers';
import { CompanyVehicles } from '@/pages/company/CompanyVehicles';
import { CompanyStaff } from '@/pages/company/CompanyStaff';
import { CompanyProfile } from '@/pages/company/CompanyProfile';
import { CompanySupport } from '@/pages/company/CompanySupport';
import { useAuthStore, type Role } from '@/stores/auth';

const COMPANY: Role[] = ['COMPANY_OWNER', 'FLEET_MANAGER', 'DISPATCHER', 'ACCOUNTANT'];

export default function App() {
  // Re-check a saved session once on load.
  useEffect(() => {
    const { refreshMe, setBootstrapped } = useAuthStore.getState();
    void refreshMe().finally(() => setBootstrapped(true));
  }, []);

  return (
    <>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/verify-otp" element={<VerifyOtpPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        <Route path="/app" element={<ProtectedRoute allow={['CUSTOMER']}><PortalLayout portal="customer" /></ProtectedRoute>}>
          <Route index element={<CustomerDashboard />} />
          <Route path="book" element={<CustomerBookMovePage />} />
          <Route path="bookings" element={<CustomerBookings />} />
          <Route path="bookings/:id" element={<CustomerBookingDetail />} />
          <Route path="support" element={<CustomerSupport />} />
          <Route path="profile" element={<CustomerProfile />} />
        </Route>

        <Route path="/driver" element={<ProtectedRoute allow={['DRIVER']}><PortalLayout portal="driver" /></ProtectedRoute>}>
          <Route index element={<DriverDashboard />} />
          <Route path="bookings" element={<DriverTrips />} />
          <Route path="bookings/:id" element={<DriverTripDetail />} />
          <Route path="earnings" element={<DriverEarnings />} />
          <Route path="vehicles" element={<DriverVehicles />} />
          <Route path="profile" element={<DriverProfile />} />
          <Route path="support" element={<DriverSupport />} />
          <Route path="onboarding" element={<DriverOnboarding />} />
        </Route>

        <Route path="/company/register" element={<ProtectedRoute><CompanyRegisterPage /></ProtectedRoute>} />
        <Route path="/company" element={<ProtectedRoute allow={COMPANY}><PortalLayout portal="company" /></ProtectedRoute>}>
          <Route index element={<CompanyOverview />} />
          <Route path="bookings" element={<CompanyBookings />} />
          <Route path="bookings/:id" element={<Navigate to="/company/bookings" replace />} />
          <Route path="fleet" element={<CompanyFleet />} />
          <Route path="earnings" element={<CompanyEarnings />} />
          <Route path="reports" element={<CompanyReports />} />
          <Route path="drivers" element={<CompanyDrivers />} />
          <Route path="vehicles" element={<CompanyVehicles />} />
          <Route path="staff" element={<CompanyStaff />} />
          <Route path="profile" element={<CompanyProfile />} />
          <Route path="support" element={<CompanySupport />} />
        </Route>

        <Route path="/admin" element={<ProtectedRoute allow={['ADMIN', 'SUPER_ADMIN']}><PortalLayout portal="admin" /></ProtectedRoute>}>
          <Route path="*" element={<EmptyState title="Admin screens are not built yet" description="The admin API is in place, but this website has no admin pages." />} />
          <Route index element={<EmptyState title="Admin screens are not built yet" description="The admin API is in place, but this website has no admin pages." />} />
        </Route>

        <Route path="/403" element={<ForbiddenPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <Toaster />
    </>
  );
}
