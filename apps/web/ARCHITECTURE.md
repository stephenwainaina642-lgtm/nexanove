# Architecture

## Monorepo Structure
- `apps/web` - React frontend Vite
- `apps/api` - Node.js/Express backend with Prisma ORM

## Frontend Tech Stack
- React 18 with TypeScript
- Vite build tool
- React Router DOM for routing
- TanStack React Query for data fetching and caching
- Zod for form validation (if applicable)
- Lucide React for icons
- Recharts for data visualization
- Leaflet for maps

## Key Directories
- `src/app.tsx` - Root component with QueryClientProvider
- `src/AppRoutes.tsx` - Route definitions
- `src/pages/` - Page components (customer/, driver/, company/ subfolders)
- `src/components/ui/` - UI component library (Avatar, Button, Card, etc.)
- `src/components/portal/` - Portal-specific components
- `src/lib/` - Utilities (api, cn, format, hooks)
- `src/stores/` - Zustand state management (auth, company, toast)

## Path Aliases
- `@/` alias resolves to `src/` (configured in tsconfig.json and vite.config.ts)

## State Management
- **Auth**: Zustand store at `src/stores/auth.ts` with persistence
- **Company**: Zustand store at `src/stores/company.ts`
- **Toast**: Custom toast store

## API Integration
- Base API: `apiGet`, `apiPost`, `apiPatch`, `apiDelete` from ` '@/lib/api'`
- Token management via Axios interceptors
- Socket.io for real-time updates

## Routing Structure
- Public routes: `/`, `/login`, `/register`
- Auth routes: `/verify-otp`, `/forgot-password`, `/reset-password`
- Protected routes with role-based access control
- Portal layouts per user type (customer, driver, company, admin)