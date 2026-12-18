// A modal sheet on the native <dialog>: showModal() makes the rest of the page inert, so focus stays
// inside; Esc and a click on the dimmed page close it; focus goes back to what opened it. On opening,
// focus goes to the sheet itself (or to an element marked data-autofocus), never straight to a button
// that would act on Enter.

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'

export function Dialog({
  title,
  onClose,
  children,
  footer,
  wide,
  className = '',
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!dialog.open) dialog.showModal()
    ;(dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog).focus()
    document.documentElement.classList.add('rp-modal-open')
    return () => {
      if (dialog.open) dialog.close()
      document.documentElement.classList.remove('rp-modal-open')
      opener?.focus()
    }
  }, [])

  // A press that starts and ends on the dimmed page closes it (not a text selection that ends there).
  const downOnBackdrop = useRef(false)

  return (
    <dialog
      ref={ref}
      className={`rp-dialog ${wide ? 'rp-dialog-wide' : ''} ${className}`}
      aria-labelledby={titleId}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault()
        close.current()
      }}
      onMouseDown={(e) => {
        downOnBackdrop.current = e.target === ref.current
      }}
      onClick={(e) => {
        if (downOnBackdrop.current && e.target === ref.current) close.current()
        downOnBackdrop.current = false
      }}
    >
      <div className="rp-dialog-in">
        <header className="rp-dialog-head">
          <h2 id={titleId} className="rp-dialog-title">
            {title}
          </h2>
          <button type="button" className="btn btn-sm btn-ghost btn-icon" aria-label="Close" onClick={() => close.current()}>
            <Icon name="x" />
          </button>
        </header>
        <div className="rp-dialog-body">{children}</div>
        {footer ? <footer className="rp-dialog-foot">{footer}</footer> : null}
      </div>
    </dialog>
  )
}
