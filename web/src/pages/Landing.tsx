import { useEffect } from 'react'
import { Link, useLocation } from 'react-router'
import { Examples } from '../components/Examples'
import { Installation } from '../components/Installation'
import '../styles/beedazzle.css'

export function Landing() {
  const { hash } = useLocation()
  useEffect(() => { document.title = 'BeeDazzle — Make it yours' }, [])
  useEffect(() => {
    if (!hash) return
    let id: string
    try { id = decodeURIComponent(hash.slice(1)) } catch { return }
    const frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [hash])
  return <div className="beedazzle simple-home">
    <a className="skip-link" href="#install">Skip to installation</a>
    <header className="simple-header"><Link className="simple-brand" to="/" aria-label="BeeDazzle home">BeeDazzle</Link><Link className="more-tab" to="/more">More <span aria-hidden="true">＋</span></Link></header>
    <main>
      <section className="use-cases" id="use-cases" aria-labelledby="examples-title"><h1 className="section-wrap carousel-heading" id="examples-title">What do you want to change?</h1><Examples /></section>
      <div className="section-wrap" id="install"><Installation /></div>
    </main>
  </div>
}
