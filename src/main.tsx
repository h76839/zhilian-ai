import { StrictMode, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from './AppLayout'
import { BankHome } from './pages/BankHome'
import { Settings } from './pages/Settings'
import 'katex/dist/katex.min.css'
import './styles.css'
import './appearance.css'
import { initAppearance } from './services/settings'
import { Capacitor } from '@capacitor/core'

const desktop = location.protocol === 'zhilian:' || location.protocol === 'file:'
const Router = desktop ? HashRouter : BrowserRouter
initAppearance()
if (import.meta.env.PROD && !desktop && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  void import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }))
}

const ImportPage = lazy(() => import('./pages/ImportPage'))
const PracticePage = lazy(() => import('./pages/PracticePage'))
const WrongBook = lazy(() => import('./pages/WrongBook'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<BankHome />} />
          <Route path="wrong" element={<WrongBook />} />
          <Route path="import" element={<ImportPage />} />
          <Route path="settings" element={<Settings />} />
          <Route path="practice/wrong" element={<PracticePage />} />
          <Route path="practice/:bankId" element={<PracticePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Router>
  </StrictMode>,
)
