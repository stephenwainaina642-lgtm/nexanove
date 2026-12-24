# API Reference

## Base URL
Development: `http://localhost:4000`
Production: Set via `VITE_DEV_API_TARGET` environment variable

## Authentication Endpoints
- `POST /api/v1/auth/login` - User login
- `POST /api/v1/auth/register` - User registration
- `POST /api/v1/auth/verify-otp` - Phone verification
- `POST /api/v1/auth/forgot-password` - Send reset code
- `POST /api/v1/auth/reset-password` - Reset password
- `POST /api/v1/auth/logout` - User logout

## Company Endpoints
- `GET /api/v1/companies/mine` - Get current company
- `GET /api/v1/companies/{id}/bookings` - Get company bookings

## Query Client
All queries use `@tanstack/react-query` with:
- `staleTime: 20000` (20 seconds)
- `refetchOnWindowFocus: false`
- `retry: 1` on error

## Error Handling
- ApiError instances with error codes
- toast.success/toast.error for user feedback
- Session expiry handling with re-sign in