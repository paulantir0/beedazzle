import catBee from '../assets/beedazzle/bee-cat.png'

export function Mark({ size = 24, className }: { size?: number; className?: string }) {
  return <img src={catBee} className={className} width={size} height={size} alt="" aria-hidden="true" />
}

/** Cat bee + "BeeDazzle" set in Fraunces. */
export function Wordmark({ className, size = 24 }: { className?: string; size?: number }) {
  return (
    <span className={`brand ${className ?? ''}`}>
      <Mark size={size} className="brand-mark" />
      <span className="brand-text">BeeDazzle</span>
    </span>
  )
}
