import { useMutation } from '@tanstack/react-query'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'

import { ApiError } from './api'

export interface Field {
  name: string
  label: string
  type: 'email' | 'password' | 'text'
  /** Tells password managers what the field is for. Off if left out. */
  autoComplete?: string
  hint?: string
  /** For a password field that holds something else. */
  showLabel?: string
}

interface Props {
  fields: Field[]
  submitLabel: string
  onSubmit: (values: Record<string, string>) => Promise<unknown>
  /** Runs after a successful submit, unless the user has already left the page. */
  onDone?: () => void
}

export function Form({ fields, submitLabel, onSubmit, onDone }: Props) {
  const form = useRef<HTMLFormElement>(null)
  // Forget what was typed as soon as the form is gone. It can be a password or an API key.
  const mutation = useMutation({ mutationFn: onSubmit, gcTime: 0 })
  const error = mutation.error
  const fieldErrors = error instanceof ApiError ? error.fields : {}
  const unknown = Object.keys(fieldErrors).some((name) => !fields.some((f) => f.name === name))
  const message =
    error instanceof ApiError && !unknown ? error.message : 'Something went wrong. Try again.'

  useEffect(() => {
    if (error) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [error])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mutation.isPending) return
    const data = new FormData(event.currentTarget)
    const values = fields.map(({ name }) => [name, data.get(name) as string])
    mutation.mutate(Object.fromEntries(values) as Record<string, string>, { onSuccess: onDone })
  }

  return (
    <form ref={form} onSubmit={submit}>
      {error && (
        <p className="alert" role="alert">
          {message}
        </p>
      )}
      {fields.map((field) => (
        <FormField key={field.name} field={field} error={fieldErrors[field.name]} />
      ))}
      {/* Not `disabled`, which would drop keyboard focus while waiting. */}
      <button type="submit" className="primary" aria-disabled={mutation.isPending}>
        {mutation.isPending ? 'One moment…' : submitLabel}
      </button>
    </form>
  )
}

function FormField({ field, error }: { field: Field; error?: string }) {
  const id = useId()
  const [shown, setShown] = useState(false)
  const isPassword = field.type === 'password'
  const description = error ?? field.hint

  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      <div className="control">
        <input
          id={id}
          name={field.name}
          type={shown ? 'text' : field.type}
          autoComplete={field.autoComplete ?? 'off'}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={description ? `${id}-note` : undefined}
        />
        {isPassword && (
          <button
            type="button"
            aria-label={field.showLabel ?? 'Show password'}
            aria-pressed={shown}
            onClick={() => setShown(!shown)}
          >
            Show
          </button>
        )}
      </div>
      {description && (
        <p id={`${id}-note`} className={error ? 'note bad' : 'note'}>
          {description}
        </p>
      )}
    </div>
  )
}
