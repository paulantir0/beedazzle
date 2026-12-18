import { lazy, Suspense, type ComponentType } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router'
import { Docs } from './pages/Docs'
import { More } from './pages/More'
import { Privacy } from './pages/Privacy'

// The landing, /docs and /privacy share their content, so they are in the main chunk. Everything
// else loads when it is first opened: the dashboard as one chunk, and each small page on its own.
function page<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  return lazy(() => load().then((m) => ({ default: m[name] as ComponentType })))
}
const dashboard = () => import('./app/dashboard')
const Shell = page(dashboard, 'Shell')
const DashboardHome = page(dashboard, 'DashboardHome')
const SetupView = page(dashboard, 'SetupView')
const TrafficView = page(() => import('./app/TrafficView'), 'TrafficView')
const SitesView = page(dashboard, 'SitesView')
const ServersView = page(dashboard, 'ServersView')
const ActivityView = page(dashboard, 'ActivityView')
const IpsView = page(dashboard, 'IpsView')
const SecurityView = page(dashboard, 'SecurityView')
const ConnectView = page(dashboard, 'ConnectView')
const SettingsView = page(dashboard, 'SettingsView')
const UsageView = page(dashboard, 'UsageView')
const UsageChatView = page(dashboard, 'UsageChatView')
const PlanView = page(dashboard, 'PlanView')
const DashboardNotFound = page(dashboard, 'DashboardNotFound')
const SignIn = page(() => import('./pages/SignIn'), 'SignIn')
const Pricing = page(() => import('./pages/Pricing'), 'Pricing')
const Terms = page(() => import('./pages/Terms'), 'Terms')
const LinkBrowser = page(() => import('./pages/LinkBrowser'), 'LinkBrowser')
const Consent = page(() => import('./pages/Consent'), 'Consent')
const ExamplesLab = page(() => import('./pages/ExamplesLab'), 'ExamplesLab')
const NotFound = page(() => import('./pages/NotFound'), 'NotFound')
const HubPage = page(() => import('./hub/HubPage'), 'HubPage')
const RepoPage = page(() => import('./hub/repo/RepoPage'), 'RepoPage')
const ProfilePage = page(() => import('./hub/ProfilePage'), 'ProfilePage')
const PublishPage = page(() => import('./hub/PublishPage'), 'PublishPage')
const ReportsView = page(() => import('./hub/ReportsView'), 'ReportsView')

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<More />} />
          <Route path="/more" element={<More />} />
          {__TA_MOCK__ ? <Route path="/lab/examples" element={<ExamplesLab />} /> : null}
          <Route path="/signin" element={<SignIn />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/pricing" element={<Pricing />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/mods" element={<HubPage />} />
          <Route path="/mods/new" element={<PublishPage />} />
          <Route path="/mods/:handle/:slug/*" element={<RepoPage />} />
          <Route path="/u/:handle" element={<ProfilePage />} />
          <Route path="/link" element={<LinkBrowser />} />
          <Route path="/oauth/consent" element={<Consent />} />
          <Route path="/dashboard" element={<Shell />}>
            <Route index element={<DashboardHome />} />
            <Route path="setup" element={<SetupView />} />
            <Route path="traffic" element={<TrafficView />} />
            <Route path="hub-reports" element={<ReportsView />} />
            <Route path="sites" element={<SitesView />} />
            <Route path="servers" element={<ServersView />} />
            <Route path="activity" element={<ActivityView />} />
            <Route path="ips" element={<IpsView />} />
            <Route path="security" element={<SecurityView />} />
            <Route path="connect" element={<ConnectView />} />
            <Route path="settings" element={<SettingsView />} />
            <Route path="usage" element={<UsageView />} />
            <Route path="usage/chats/:id" element={<UsageChatView />} />
            <Route path="plan" element={<PlanView />} />
            <Route path="*" element={<DashboardNotFound />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
