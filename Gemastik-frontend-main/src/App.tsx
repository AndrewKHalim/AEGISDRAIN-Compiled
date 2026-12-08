import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, homeFor, useAuth } from './auth/AuthContext'
import { LoginPage } from './auth/LoginPage'
import type { Role } from './api/types'
import { LoadingBlock } from './components/Feedback'
import { ConfirmProvider } from './components/ConfirmDialog'
import { ToastProvider } from './components/Toasts'
// Pemuatan per bagian: aplikasi petugas di ponsel tidak ikut mengunduh kode dashboard.
const named = <T extends Record<string, unknown>>(loader: () => Promise<T>, key: keyof T) =>
  lazy(() => loader().then((m) => ({ default: m[key] as ComponentType })))

const AnalyticsPage = named(() => import('./dinas/AnalyticsPage'), 'AnalyticsPage')
const DeviceDetailPage = named(() => import('./dinas/DeviceDetailPage'), 'DeviceDetailPage')
const DevicesPage = named(() => import('./dinas/DevicesPage'), 'DevicesPage')
const MapFullPage = named(() => import('./dinas/DevicesPage'), 'MapFullPage')
const DinasLayout = named(() => import('./dinas/DinasLayout'), 'DinasLayout')
const OverviewPage = named(() => import('./dinas/OverviewPage'), 'OverviewPage')
const ReportsPage = named(() => import('./dinas/ReportsPage'), 'ReportsPage')
const RiskPage = named(() => import('./dinas/RiskPage'), 'RiskPage')
const TasksBoardPage = named(() => import('./dinas/TasksBoardPage'), 'TasksBoardPage')
const UsersPage = named(() => import('./dinas/UsersPage'), 'UsersPage')
const EvaluationPage = named(() => import('./petugas/EvaluationPage'), 'EvaluationPage')
const HomePage = named(() => import('./petugas/HomePage'), 'HomePage')
const MapPage = named(() => import('./petugas/MapPage'), 'MapPage')
const PetugasLayout = named(() => import('./petugas/PetugasLayout'), 'PetugasLayout')
const ProfilePage = named(() => import('./petugas/ProfilePage'), 'ProfilePage')
const TasksPage = named(() => import('./petugas/TasksPage'), 'TasksPage')
const PublicLayout = named(() => import('./publik/PublicPages'), 'PublicLayout')
const PublicHomePage = named(() => import('./publik/PublicPages'), 'PublicHomePage')
const ReportFormPage = named(() => import('./publik/PublicPages'), 'ReportFormPage')
const CheckReportPage = named(() => import('./publik/PublicPages'), 'CheckReportPage')

const pageFallback = (
  <div style={{ padding: 24 }}>
    <LoadingBlock rows={3} label="Memuat halaman…" />
  </div>
)

function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, ready } = useAuth()
  if (!user && !ready) {
    return (
      <div style={{ padding: 24 }}>
        <LoadingBlock rows={3} label="Memeriksa sesi…" />
      </div>
    )
  }
  if (!user) return <Navigate to="/masuk" replace />
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user)} replace />
  return <>{children}</>
}

function RootRedirect() {
  const { user, ready } = useAuth()
  if (!ready && !user) return null
  return <Navigate to={user ? homeFor(user) : '/warga'} replace />
}

export function AppRoutes() {
  return (
    <Suspense fallback={pageFallback}>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/masuk" element={<LoginPage />} />

        <Route path="/warga" element={<PublicLayout />}>
          <Route index element={<PublicHomePage />} />
          <Route path="lapor" element={<ReportFormPage />} />
          <Route path="cek" element={<CheckReportPage />} />
        </Route>

        <Route
          path="/petugas"
          element={
            <RequireRole roles={['petugas', 'dinas', 'admin']}>
              <PetugasLayout />
            </RequireRole>
          }
        >
          <Route index element={<HomePage />} />
          <Route path="tugas" element={<TasksPage />} />
          <Route path="peta" element={<MapPage />} />
          <Route path="evaluasi" element={<EvaluationPage />} />
          <Route path="profil" element={<ProfilePage />} />
        </Route>

        <Route
          path="/dinas"
          element={
            <RequireRole roles={['dinas', 'admin', 'rtrw']}>
              <DinasLayout />
            </RequireRole>
          }
        >
          <Route index element={<OverviewPage />} />
          <Route path="peta" element={<MapFullPage />} />
          <Route path="perangkat" element={<DevicesPage />} />
          <Route path="perangkat/:id" element={<DeviceDetailPage />} />
          <Route path="tugas" element={<TasksBoardPage />} />
          <Route path="risiko" element={<RiskPage />} />
          <Route path="laporan" element={<ReportsPage />} />
          <Route path="analitik" element={<AnalyticsPage />} />
          <Route path="pengguna" element={<UsersPage />} />
        </Route>

        <Route path="*" element={<RootRedirect />} />
      </Routes>
    </Suspense>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <ConfirmProvider>
          <AuthProvider>
            <AppRoutes />
          </AuthProvider>
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  )
}
