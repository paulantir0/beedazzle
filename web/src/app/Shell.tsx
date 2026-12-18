import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { api, ApiError, SIGNED_OUT_EVENT, type Me } from '../api'
import { Wordmark } from '../components/Brand'
import { Icon, type IconName } from '../components/Icon'
import { BootLoader } from '../components/Loader'
import { TopProgress } from '../components/TopProgress'
import { analyticsAccount, analyticsSignedOut } from '../lib/analytics'
import { useBillingAvailable } from '../lib/billing'
import { nextQuery } from '../lib/next'
import { rememberSignedIn } from '../lib/session'
import { setTitle } from '../lib/title'
import { usePoll } from '../lib/usePoll'
import { ShellContext, type ShellCtx } from './context'
import { Count, RouteView, TNavLink, reducedMotion } from './motion'
import '../styles/app.css'

// private: only for accounts that can read site traffic. servers: only when agent servers are on (Me.servers).
// billing: only when paid plans are on (GET /api/billing/plans).
const NAV: { to: string; icon: IconName; label: string; private?: boolean; servers?: boolean; billing?: true; end?: boolean }[] = [
  { to: '/dashboard', icon: 'home', label: 'Home', end: true },
  { to: '/dashboard/setup', icon: 'listChecks', label: 'Setup' },
  { to: '/dashboard/sites', icon: 'globe', label: 'Sites' },
  { to: '/dashboard/servers', icon: 'server', label: 'Servers', servers: true },
  { to: '/dashboard/activity', icon: 'activity', label: 'Activity' },
  { to: '/dashboard/security', icon: 'shield', label: 'Security' },
  { to: '/dashboard/connect', icon: 'plug', label: 'Connect' },
  { to: '/dashboard/traffic', icon: 'chart', label: 'Site traffic', private: true },
  { to: '/dashboard/hub-reports', icon: 'flag', label: 'Mod reports', private: true },
  { to: '/dashboard/settings', icon: 'settings', label: 'Settings' },
  { to: '/dashboard/usage', icon: 'gauge', label: 'Usage' },
  { to: '/dashboard/plan', icon: 'card', label: 'Plan', billing: true },
]

export function Shell() {
  const navigate = useNavigate()
  const location = useLocation()
  const [me, setMe] = useState<Me | null>(null)
  const [meError, setMeError] = useState('')
  const [navOpen, setNavOpen] = useState(false)
  const here = location.pathname + location.search

  // A 401 both fires SIGNED_OUT_EVENT and rejects the call, so this runs more than once. After the
  // first run the address is already /signin; leave it, or `next` wraps the sign-in page in itself.
  const toSignIn = useCallback(() => {
    rememberSignedIn(false)
    if (window.location.pathname === '/signin') return
    navigate(`/signin${nextQuery(window.location.pathname + window.location.search)}`, { replace: true })
  }, [navigate])

  const loadMe = useCallback(async () => {
    setMeError('')
    try {
      setMe(await api.me())
      rememberSignedIn(true)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) toSignIn()
      else setMeError(e instanceof Error ? e.message : 'Could not reach BeeDazzle.')
    }
  }, [toSignIn])

  useEffect(() => {
    void loadMe()
    window.addEventListener(SIGNED_OUT_EVENT, toSignIn)
    return () => window.removeEventListener(SIGNED_OUT_EVENT, toSignIn)
  }, [loadMe, toSignIn])

  useEffect(() => setNavOpen(false), [here])

  // Identify the account for analytics, or stop it when the account turned it off (Settings).
  const shareAnalytics = me?.settings.share_analytics
  useEffect(() => {
    if (me) analyticsAccount(me)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.user.id, shareAnalytics])

  // Esc closes the drawer on small screens.
  useEffect(() => {
    if (!navOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setNavOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen])

  useEffect(() => {
    const item = NAV.find((n) => (n.end ? location.pathname.replace(/\/$/, '') === n.to : location.pathname.startsWith(n.to)))
    setTitle(item?.label ?? 'Dashboard')
  }, [location.pathname])

  const ips = usePoll(() => api.ips(), [], 60_000, Boolean(me))
  const unknownIps = ips.data?.filter((i) => !i.trusted).length ?? 0

  const signOut = useCallback(async () => {
    try {
      await api.signout()
    } catch {
      /* the cookie may already be gone; leave either way */
    }
    rememberSignedIn(false)
    analyticsSignedOut()
    navigate('/', { replace: true })
  }, [navigate])

  const ctx = useMemo<ShellCtx | null>(
    () =>
      me
        ? {
            me,
            unknownIps,
            refreshIps: ips.reload,
            setSettings: (settings) => setMe((m) => (m ? { ...m, settings } : m)),
            signOut,
            openNav: () => setNavOpen(true),
          }
        : null,
    [me, unknownIps, ips.reload, signOut],
  )

  if (meError && !me) {
    return (
      <div className="app-loading">
        <p className="muted">{meError}</p>
        <button className="btn btn-sm" onClick={() => void loadMe()}>
          Retry
        </button>
      </div>
    )
  }
  if (!ctx) return <BootLoader />

  return (
    <ShellContext.Provider value={ctx}>
      <TopProgress />
      <div className={`app ${navOpen ? 'nav-open' : ''}`}>
        <Sidebar ctx={ctx} open={navOpen} onClose={() => setNavOpen(false)} />
        <div className="nav-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
        <main className="app-main" id="main">
          <RouteView key={location.pathname}>
            {/* The views are lazy in App.tsx but share this chunk: a view's first render waits a
                tick for its module, and only the view area waits, not the whole page. */}
            <Suspense fallback={null}>
              <Outlet />
            </Suspense>
          </RouteView>
        </main>
      </div>
    </ShellContext.Provider>
  )
}

/** One sliding highlight for the active row and a softer one that follows the pointer. */
function useGlide(ref: RefObject<HTMLElement | null>, deps: unknown[]) {
  const [on, setOn] = useState(false)

  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const active = root.querySelector<HTMLElement>('.sb-glide-active')
    const ghost = root.querySelector<HTMLElement>('.sb-glide-hover')
    if (!active || !ghost) return

    const place = (el: HTMLElement, target: HTMLElement | null, animate: boolean) => {
      if (!target || target.offsetParent === null) {
        el.style.opacity = '0'
        return
      }
      const r = root.getBoundingClientRect()
      const t = target.getBoundingClientRect()
      const x = t.left - r.left + root.scrollLeft
      const y = t.top - r.top + root.scrollTop
      const wasHidden = el.style.opacity !== '1'
      el.style.transition = animate && !wasHidden && !reducedMotion() ? '' : 'none'
      el.style.transform = `translate(${x}px, ${y}px)`
      el.style.width = `${t.width}px`
      el.style.height = `${t.height}px`
      el.style.opacity = '1'
      if (el.style.transition === 'none') {
        void el.offsetWidth // commit the jump before re-enabling transitions
        el.style.transition = ''
      }
    }

    const placeActive = (animate: boolean) => place(active, root.querySelector<HTMLElement>('.sb-link.active'), animate)
    placeActive(true)
    setOn(true)

    const onOver = (e: PointerEvent) => {
      const link = (e.target as HTMLElement).closest<HTMLElement>('.sb-link')
      if (link && root.contains(link)) place(ghost, link, true)
      else ghost.style.opacity = '0'
    }
    const onLeave = () => {
      ghost.style.opacity = '0'
    }
    const ro = new ResizeObserver(() => placeActive(false))
    ro.observe(root)
    root.addEventListener('pointerover', onOver)
    root.addEventListener('pointerleave', onLeave)
    return () => {
      ro.disconnect()
      root.removeEventListener('pointerover', onOver)
      root.removeEventListener('pointerleave', onLeave)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return on
}

function Sidebar({ ctx, open, onClose }: { ctx: ShellCtx; open: boolean; onClose: () => void }) {
  const { me, unknownIps, signOut } = ctx
  const location = useLocation()
  const sideRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  // Plan shows once paid plans are on sale.
  const billing = useBillingAvailable()
  const glide = useGlide(sideRef, [location.pathname, billing])

  // Opened as a drawer (small screens): keyboard focus moves into it.
  useEffect(() => {
    if (open) closeRef.current?.focus()
  }, [open])

  return (
    <aside className={`sidebar ${glide ? 'glide' : ''}`} aria-label="Navigation" ref={sideRef}>
      <span className="sb-glide-active" aria-hidden="true" />
      <span className="sb-glide-hover" aria-hidden="true" />
      <div className="sb-top">
        <Link className="sb-brand" to="/" aria-label="BeeDazzle home">
          <Wordmark />
        </Link>
        <button ref={closeRef} className="btn btn-ghost btn-sm btn-icon nav-close" onClick={onClose} aria-label="Close menu">
          <Icon name="x" />
        </button>
      </div>

      <nav className="sb-nav" aria-label="Dashboard">
        {NAV.filter((n) => (!n.private || me.can_read_traffic) && (!n.servers || me.servers) && (!n.billing || billing)).map((n) => (
          <SideLink
            key={n.to}
            {...n}
            count={n.to === '/dashboard/security' && unknownIps ? unknownIps : undefined}
            countLabel={unknownIps === 1 ? '1 unknown IP address' : `${unknownIps} unknown IP addresses`}
            highlight
          />
        ))}
      </nav>

      <div className="sb-bottom">
        <div className="sb-me">
          <span className="sb-avatar" aria-hidden="true">
            {me.user.email.slice(0, 1).toUpperCase()}
          </span>
          <span className="sb-email" title={me.user.email}>
            {me.user.email}
          </span>
          <button className="btn btn-ghost btn-sm btn-icon" onClick={() => void signOut()} aria-label="Sign out" title="Sign out">
            <Icon name="logOut" />
          </button>
        </div>
      </div>
    </aside>
  )
}

function SideLink({ to, icon, label, end, count, countLabel, highlight }: { to: string; icon: IconName; label: string; end?: boolean; count?: number; countLabel?: string; highlight?: boolean }) {
  return (
    <TNavLink to={to} end={end} className={({ isActive }) => `sb-link ${isActive ? 'active' : ''}`}>
      <Icon name={icon} />
      <span className="sb-link-label">{label}</span>
      {count ? (
        <>
          <Count value={count} className={`sb-count ${highlight ? 'hl' : ''}`} hidden />
          <span className="visually-hidden">, {countLabel}</span>
        </>
      ) : null}
    </TNavLink>
  )
}
