import { type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'

import { Icon } from './Icon'

/** Less of the panel than this in view counts as closed. */
const A_SLIVER = 0.01

/** Longer than sliding takes, in milliseconds. */
const A_WHILE = 1000

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/**
 * The menu button and the panel it slides in. The panel sits in a sideways scroller with two
 * stops, open and closed, so the browser itself handles swiping it away. As a modal dialog it
 * keeps focus inside, and gives it back to the button when it closes.
 */
export function Drawer({ children }: { children: ReactNode }) {
  const id = useId()
  const [isOpen, setIsOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const shouldOpen = useRef(false)

  // However it was moved, the dialog closes once the panel is out of sight.
  useEffect(() => {
    const panel = dialog.current!
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)!.intersectionRatio < A_SLIVER) panel.close()
      },
      { root: panel, threshold: A_SLIVER },
    )
    observer.observe(sheet.current!)
    return () => observer.disconnect()
  }, [])

  async function open() {
    menuButton.current?.focus() // Safari doesn't on a click, so it wouldn't get focus back
    dialog.current?.showModal()
    setIsOpen(true)
    shouldOpen.current = true
    closeButton.current?.focus({ preventScroll: true })
    // Start from the closed stop. The browser needs two frames to settle there, or the
    // second scroll would replace the first and the panel would appear without sliding.
    scroller.current?.scrollTo({ left: scroller.current.scrollWidth, behavior: 'instant' })
    await nextFrame()
    await nextFrame()
    if (!shouldOpen.current) return dialog.current?.close() // Escape came in between
    scroller.current?.scrollTo({ left: 0 }) // smooth, unless the student prefers less motion
  }

  async function slideOut() {
    shouldOpen.current = false
    scroller.current?.scrollTo({ left: scroller.current.scrollWidth })
    // The observer misses a panel that had barely moved, which would leave the page blocked
    // by a menu nobody can see. So watch it leave, and close it in any case after a while.
    const deadline = performance.now() + A_WHILE
    while (sheet.current && sheet.current.getBoundingClientRect().right > 1) {
      if (performance.now() > deadline) break
      await nextFrame()
    }
    if (!shouldOpen.current) dialog.current?.close()
  }

  function click({ target }: MouseEvent) {
    if (!sheet.current?.contains(target as Node)) void slideOut()
    // At once, because the next page can't take the focus while the dialog has it.
    else if ((target as Element).closest('a')) dialog.current?.close()
  }

  return (
    <>
      <button
        ref={menuButton}
        type="button"
        className="icon-button"
        aria-label="Menu"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => void open()}
      >
        <Icon name="menu" />
      </button>
      <dialog
        ref={dialog}
        id={id}
        className="drawer"
        aria-label="Menu"
        onClick={click}
        onClose={() => setIsOpen(false)}
        onKeyDown={(event) => {
          // These would scroll sideways, which closes the menu.
          if (['ArrowLeft', 'ArrowRight'].includes(event.key)) event.preventDefault()
        }}
        onCancel={(event) => {
          if (!event.cancelable) return // the browser insists, so it closes without sliding
          event.preventDefault()
          void slideOut()
        }}
      >
        <div ref={scroller} className="drawer-scroller">
          <div ref={sheet} className="drawer-sheet">
            <button
              ref={closeButton}
              type="button"
              className="icon-button"
              aria-label="Close menu"
              onClick={() => void slideOut()}
            >
              <Icon name="close" />
            </button>
            {children}
          </div>
        </div>
      </dialog>
    </>
  )
}
