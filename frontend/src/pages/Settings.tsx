import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react'

import {
  type AISettings,
  chooseProvider,
  deleteOpenAIKey,
  getAISettings,
  type Provider,
  saveOpenAIKey,
} from '../api'
import { type Field, Form } from '../Form'
import { Icon } from '../Icon'
import { PageHeading } from '../PageHeading'
import { currentUserId } from '../session'

const KEY = ['ai-settings']

const KEY_FIELD: Field = {
  name: 'key',
  label: 'API key',
  type: 'password',
  hint: 'Starts with sk-. It is checked with OpenAI, which is free, and stored encrypted.',
  showLabel: 'Show API key',
}

export function Settings() {
  const { data, error, refetch } = useQuery({
    queryKey: KEY,
    queryFn: ({ client }) => getAISettings(currentUserId(client)),
  })

  return (
    <>
      <PageHeading>Settings</PageHeading>
      {data ? (
        <>
          {/* Starts over when a key comes or goes, so an old unsaved pick can't return. */}
          <Writer key={String(data.has_openai_key)} settings={data} />
          <OpenAIKey hasKey={data.has_openai_key} />
        </>
      ) : error ? (
        <div className="problem">
          <p className="alert" role="alert">
            {error.message}
          </p>
          <button type="button" className="primary" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <p role="status">Loading…</p>
      )}
    </>
  )
}

/** Send a change, and show the settings it answers with. */
async function apply(client: QueryClient, change: (userId: number) => Promise<AISettings>) {
  const userId = currentUserId(client)
  const settings = await change(userId)
  // Someone else may have signed in meanwhile, and their page must be left alone.
  const sameUser = () => currentUserId(client) === userId
  if (!sameUser()) return
  // Settings asked for earlier may still be on their way.
  await client.cancelQueries({ queryKey: KEY })
  if (sameUser()) client.setQueryData(KEY, settings)
}

function Writer({ settings }: { settings: AISettings }) {
  const { provider, has_openai_key: hasKey } = settings
  /** What is picked but not saved yet. */
  const [picked, setPicked] = useState<Provider>()
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: (value: Provider) => apply(client, (userId) => chooseProvider(userId, value)),
  })
  const choice = picked ?? provider

  function submit(event: FormEvent) {
    event.preventDefault()
    // One at a time, or an earlier choice could be saved last.
    if (save.isPending) return
    // Something else may be picked by the time this is saved.
    const onSuccess = () => setPicked((now) => (now === choice ? undefined : now))
    save.mutate(choice, { onSuccess })
  }

  function pick(value: Provider) {
    setPicked(value)
    if (!save.isPending) save.reset() // "Saved" would no longer be true
  }

  return (
    <section className="section">
      <h2>Lessons</h2>
      <p>Lessons aren&apos;t ready yet. Your choice will be used once they are.</p>
      <form onSubmit={submit}>
        <fieldset className="choices">
          <legend>What should write them?</legend>
          <Choice
            value="ollama"
            title="The built-in model"
            choice={choice}
            onPick={pick}
          >
            Free, and your notes stay with study_padi.
          </Choice>
          <Choice value="openai" title="GPT" choice={choice} onPick={pick} disabled={!hasKey}>
            {hasKey
              ? 'Parts of your notes are sent to OpenAI, which bills you for what you use.'
              : 'Add your OpenAI API key below to choose this.'}
          </Choice>
        </fieldset>
        {save.error && (
          <p className="alert" role="alert">
            {save.error.message}
          </p>
        )}
        <button type="submit" className="primary" aria-disabled={save.isPending}>
          {save.isPending ? 'One moment…' : 'Save choice'}
        </button>
        <p role="status">{save.isSuccess && choice === provider && 'Choice saved.'}</p>
      </form>
    </section>
  )
}

function Choice(props: {
  value: Provider
  title: string
  choice: Provider
  onPick: (value: Provider) => void
  disabled?: boolean
  children: ReactNode
}) {
  const id = useId()
  return (
    <label className="choice">
      <input
        type="radio"
        name="provider"
        value={props.value}
        checked={props.choice === props.value}
        onChange={() => props.onPick(props.value)}
        disabled={props.disabled}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-note`}
      />
      <strong id={`${id}-title`}>{props.title}</strong>
      <span id={`${id}-note`} className="note">
        {props.children}
      </span>
    </label>
  )
}

function OpenAIKey({ hasKey }: { hasKey: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [saved, setSaved] = useState(0)
  const [message, setMessage] = useState('')
  const client = useQueryClient()
  const remove = useMutation({ mutationFn: () => apply(client, deleteOpenAIKey) })

  function done(text: string) {
    setMessage(text)
    heading.current?.focus() // what had the focus is gone
  }

  return (
    <section className="section">
      <h2 ref={heading} tabIndex={-1}>
        OpenAI API key
      </h2>
      <p>
        {hasKey ? 'A key is saved. It can be replaced, but not shown again.' : 'Only needed for GPT.'}{' '}
        <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">
          Manage your keys at{' '}
          <span className="new-tab">
            OpenAI
            <Icon name="newTab" />
          </span>{' '}
          <span className="visually-hidden">(opens a new tab)</span>
        </a>
      </p>
      <p role="status">{message}</p>
      {/* A new form after each save, so the key doesn't stay on the page. */}
      <Form
        key={saved}
        fields={[{ ...KEY_FIELD, label: hasKey ? 'New API key' : 'API key' }]}
        submitLabel={hasKey ? 'Replace key' : 'Save key'}
        onSubmit={({ key = '' }) => {
          setMessage('')
          remove.reset() // or an old problem would stay next to the good news
          return apply(client, (userId) => saveOpenAIKey(userId, key))
        }}
        onDone={() => {
          setSaved(saved + 1)
          done(hasKey ? 'Key replaced.' : 'Key saved. You can choose GPT now.')
        }}
      />
      {remove.error && (
        <p className="alert" role="alert">
          {remove.error.message}
        </p>
      )}
      {hasKey && (
        <button
          type="button"
          className="secondary remove"
          aria-disabled={remove.isPending}
          onClick={() => {
            const question = 'Remove your OpenAI API key? Lessons will use the built-in model.'
            if (remove.isPending || !window.confirm(question)) return
            setMessage('')
            remove.mutate(undefined, { onSuccess: () => done('Key removed.') })
          }}
        >
          Remove key
        </button>
      )}
    </section>
  )
}
