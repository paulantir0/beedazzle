import { BrowserRouter, Route, Routes } from 'react-router'
import { ActivityView } from './app/ActivityView'
import { ConnectView } from './app/ConnectView'
import { IpsView } from './app/IpsView'
import { SecurityView } from './app/SecurityView'
import { SettingsView } from './app/SettingsView'
import { SetupView } from './app/SetupView'
import { DashboardHome } from './app/DashboardHome'
import { Shell } from './app/Shell'
import { SitesView } from './app/SitesView'
import { DashboardNotFound } from './app/DashboardNotFound'
import { Consent } from './pages/Consent'
import { Docs } from './pages/Docs'
import { ExamplesLab } from './pages/ExamplesLab'
import { Landing } from './pages/Landing'
import { More } from './pages/More'
import { LinkBrowser } from './pages/LinkBrowser'
import { NotFound } from './pages/NotFound'
import { Privacy } from './pages/Privacy'
import { SignIn } from './pages/SignIn'

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/more" element={<More />} />
        {__TA_MOCK__ ? <Route path="/lab/examples" element={<ExamplesLab />} /> : null}
        <Route path="/signin" element={<SignIn />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/link" element={<LinkBrowser />} />
        <Route path="/oauth/consent" element={<Consent />} />
        <Route path="/dashboard" element={<Shell />}>
          <Route index element={<DashboardHome />} />
          <Route path="setup" element={<SetupView />} />
          <Route path="sites" element={<SitesView />} />
          <Route path="activity" element={<ActivityView />} />
          <Route path="ips" element={<IpsView />} />
          <Route path="security" element={<SecurityView />} />
          <Route path="connect" element={<ConnectView />} />
          <Route path="settings" element={<SettingsView />} />
          <Route path="*" element={<DashboardNotFound />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  )
}
