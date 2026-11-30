import { useEffect } from 'react'
import { Clawd } from '../components/Clawd'
import { Solo } from '../components/Solo'
import { setTitle } from '../lib/title'

/** What the public sees on every page until launch. Landing.tsx is kept for when it opens. */
export function ComingSoon() {
  useEffect(() => setTitle('Coming soon'), [])
  return (
    <Solo>
      <Clawd sheet="captain" anim="wave" size={72} className="solo-clawd" />
      <h1 className="solo-title">Coming soon</h1>
      <p className="solo-body">Change any website by asking, in your own Chrome.</p>
    </Solo>
  )
}
