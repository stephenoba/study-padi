import { type ReactNode, type SyntheticEvent, useId, useState } from 'react'

import { Icon } from './Icon'

// Safari and Firefox can't open things on hover by themselves yet.
if ('popover' in HTMLElement.prototype && !('interestForElement' in HTMLButtonElement.prototype)) {
  void import('interestfor')
}

/** Where "hint" is unknown it means "manual", which a click elsewhere wouldn't close. */
function closeOnClickElsewhere({ currentTarget: tip, nativeEvent }: SyntheticEvent<HTMLElement>) {
  if ((nativeEvent as ToggleEvent).newState === 'open' && tip.popover === 'manual') {
    tip.popover = 'auto' // before it opens, because changing it later would close it
  }
}

/** An "i" that explains something when it's hovered, focused, tapped or clicked. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="info"
        aria-label={label}
        aria-expanded={open}
        popoverTarget={id}
        popoverTargetAction="show" // hovering has often opened it already
        {...{ interestfor: id }} // React doesn't know this one yet
      >
        <Icon name="info" />
      </button>
      <div
        id={id}
        className="tip"
        role="tooltip"
        popover="hint"
        onBeforeToggle={closeOnClickElsewhere}
        onToggle={(event) => setOpen(event.newState === 'open')}
      >
        {children}
      </div>
    </>
  )
}
