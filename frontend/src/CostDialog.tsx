import { useEffect, useId, useRef } from 'react'

import type { Cost } from './api'
import { cents, modelName } from './models'

const rounded = (tokens: number) => (Math.ceil(tokens / 100) * 100).toLocaleString('en')

/** Shows what GPT will cost. Nothing has been sent to OpenAI yet. */
export function CostDialog(props: {
  model: string
  cost: Cost
  topic: string
  /** What it is for, such as "Write this lesson". */
  action: string
  onAgree: () => void
  onClose: () => void
}) {
  const { model, cost } = props
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  const usual = cents(cost.dollars)

  return (
    <dialog
      ref={dialog}
      className="ask"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-about`}
      onClose={props.onClose}
    >
      <h1 id={`${id}-title`}>
        {props.action} with <span className="name">{modelName(model)}</span>?
      </h1>
      <p className="topic">{props.topic}</p>
      <p id={`${id}-about`}>
        We estimate {usual}. OpenAI bills this to your account. Nothing has been sent to it yet.
      </p>
      <dl>
        <div>
          <dt>Tokens to read</dt>
          <dd>About {rounded(cost.input_tokens)}</dd>
        </div>
        <div>
          <dt>Tokens to write</dt>
          <dd>About {rounded(cost.output_tokens)}</dd>
        </div>
        <div>
          <dt>Estimated cost</dt>
          <dd>{usual}</dd>
        </div>
        <div>
          <dt>If every answer is as long as it can be</dt>
          <dd>{cents(cost.max_dollars)}</dd>
        </div>
      </dl>
      <p className="note">
        A token is a short piece of a word. OpenAI counts the exact number, and it also charges for answers
        that we can't use and have to ask for again.
      </p>
      {/* Cancel comes first, so it has the focus and pressing Enter twice spends nothing. */}
      <div className="actions">
        <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            dialog.current?.close()
            props.onAgree()
          }}
        >
          Agree and {props.action.toLowerCase()}
        </button>
      </div>
    </dialog>
  )
}
