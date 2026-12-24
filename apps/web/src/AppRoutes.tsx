import { RouteObject } from 'react-router-dom';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { PortalLayout } from '@/components/PortalLayout';
import { ForbiddenPage } from '@/pages/ErrorPages';
import { NotFoundPage } from '@/pages/ErrorPages';
import Landing from '@/pages/Landing';
import AuthPages from '@/pages/auth/AuthPages';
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

const routes: RouteObject[] = [
  // Public routes
  { path: '/', element: <Landing /> },
  { path: '/login', element: <AuthPages /> },
  { path: '/register', element: <AuthPages /> },
  { path: '/verify-otp', element: <AuthPages /> },
  { path: '/forgot-password', element: <AuthPages /> },
  { path: '/reset-password', element: <AuthPages /> },

  // Root redirect
  { path: '/app', element: <ProtectedRoute allow={['CUSTOMER']}><PortalLayout portal="customer" /></ProtectedRoute> },
  { path: '/driver', element: <ProtectedRoute allow={['DRIVER']}><PortalLayout portal="driver" /></ProtectedRoute> },
  { path: '/company', element: <ProtectedRoute allow={['COMPANY_OWNER', 'FLEET_MANAGER', 'DISPATCHER', 'ACCOUNTANT']}><PortalLayout portal="company" /></ProtectedRoute> },
  { path: '/admin', element: <ProtectedRoute allow={['ADMIN', 'SUPER_ADMIN']}><PortalLayout portal="admin" /></ProtectedRoute> },

  // 403 Forbidden
  { path: '/403', element: <ForbiddenPage /> },

  // Catch-all 404
  { path: '*', element: <NotFoundPage /> },
];

export default routes;