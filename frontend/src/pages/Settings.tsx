import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react'

import {
  type AISettings,
  ApiError,
  chooseModel,
  deleteOpenAIKey,
  type OllamaModel,
  type OpenAIModel,
  type Provider,
  saveOpenAIKey,
} from '../api'
import { AI_SETTINGS, useAISettings } from '../ai'
import { type Field, Form } from '../Form'
import { Icon } from '../Icon'
import { InfoTip } from '../InfoTip'
import { LocalModelStatus } from '../LocalModelStatus'
import { MODELS } from '../models'
import { PageHeading } from '../PageHeading'
import { currentUserId, isCurrentUser } from '../session'

type ModelId = OpenAIModel | OllamaModel

const KEY_FIELD: Field = {
  name: 'key',
  label: 'API key',
  type: 'password',
  hint: 'Starts with sk-. It is checked with OpenAI, which is free, and stored encrypted.',
  showLabel: 'Show API key',
}

export function Settings() {
  const { data, error, refetch } = useAISettings()

  return (
    <>
      <PageHeading>Settings</PageHeading>
      {data ? (
        <>
          <Writer settings={data} />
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

/** Changes on their way, and whether another was at the same time. */
const running = new Set<{ overlaps: boolean }>()

/** Send a change, and show the settings it leads to. */
async function apply(client: QueryClient, change: (userId: number) => Promise<AISettings>) {
  const userId = currentUserId(client)
  // Someone may have signed out or in meanwhile, and their page must be left alone.
  const sameUser = () => isCurrentUser(client, userId)
  const reload = () => client.invalidateQueries({ queryKey: AI_SETTINGS })

  const self = { overlaps: running.size > 0 }
  for (const other of running) other.overlaps = true
  running.add(self)
  try {
    const settings = await change(userId)
    if (!sameUser()) return
    // Answers can arrive in another order than the server made the changes, so ask for the result.
    if (self.overlaps) {
      await reload()
      if (client.getQueryState(AI_SETTINGS)?.status !== 'error') return
    }
    // Settings asked for earlier may still be on their way.
    await client.cancelQueries({ queryKey: AI_SETTINGS })
    if (sameUser()) client.setQueryData(AI_SETTINGS, settings)
  } catch (error) {
    // They were changed somewhere else, such as in another tab.
    if (error instanceof ApiError && error.status === 409 && sameUser()) void reload()
    throw error
  } finally {
    running.delete(self)
  }
}

function Writer({ settings }: { settings: AISettings }) {
  const hasKey = settings.has_openai_key
  const saved = { openai: settings.openai_model, ollama: settings.ollama_model }
  /** What is picked but not saved yet: who runs the model, and a model for each. */
  const [picked, setPicked] = useState<{ provider?: Provider } & Partial<Record<Provider, ModelId>>>({})
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: (model: ModelId) => apply(client, (userId) => chooseModel(userId, model)),
  })
  const [hadKey, setHadKey] = useState(hasKey)
  if (hadKey !== hasKey) {
    setHadKey(hasKey)
    // GPT can't stay picked without a key, or return by itself with the next one.
    if (!hasKey && picked.provider === 'openai') setPicked({ ...picked, provider: undefined })
  }
  const provider = picked.provider ?? settings.provider
  const model = picked[provider] ?? saved[provider]
  const isSaved =
    save.isSuccess && save.variables === model && provider === settings.provider && model === saved[provider]

  function submit(event: FormEvent) {
    event.preventDefault()
    // One at a time, or an earlier choice could be saved last.
    if (save.isPending) return
    // Something else may be picked by the time this is saved.
    const onSuccess = () =>
      setPicked((now) => ({
        ...now,
        provider: now.provider === provider ? undefined : now.provider,
        [provider]: now[provider] === model ? undefined : now[provider],
      }))
    save.mutate(model, { onSuccess })
  }

  function pick(change: typeof picked) {
    setPicked((now) => ({ ...now, ...change }))
    if (!save.isPending) save.reset() // "Saved" would no longer be true
  }

  return (
    <section className="section">
      <h2>Lessons</h2>
      <p>New lessons use your choice. What is already written stays as it is.</p>
      <form onSubmit={submit}>
        <fieldset className="choices">
          <legend>What should write them?</legend>
          <Choice
            name="provider"
            title="A local model"
            note="Free, and your notes stay with study_padi."
            checked={provider === 'ollama'}
            onPick={() => pick({ provider: 'ollama' })}
          />
          <Choice
            name="provider"
            title="GPT"
            note={
              hasKey
                ? 'Parts of your notes are sent to OpenAI, which bills you for what you use.'
                : 'Add your OpenAI API key below to choose this.'
            }
            checked={provider === 'openai'}
            onPick={() => pick({ provider: 'openai' })}
            disabled={!hasKey}
          />
        </fieldset>
        <fieldset className="choices">
          <legend>{provider === 'openai' ? 'Which GPT model?' : 'Which local model?'}</legend>
          {MODELS[provider].map((option) => (
            <Choice
              key={option.id}
              name="model"
              title={option.name}
              note={option.summary}
              checked={model === option.id}
              onPick={() => pick({ [provider]: option.id })}
            >
              <InfoTip label={`About ${option.name}`}>
                <dl>
                  <dt>Needs</dt>
                  <dd>{option.needs}</dd>
                  <dt>Strengths</dt>
                  <dd>{option.strengths}</dd>
                  <dt>Weaknesses</dt>
                  <dd>{option.weaknesses}</dd>
                </dl>
              </InfoTip>
            </Choice>
          ))}
        </fieldset>
        {provider === 'ollama' && <LocalModelStatus model={model as OllamaModel} />}
        {save.error && (
          <p className="alert" role="alert">
            {save.error.message}
          </p>
        )}
        <button type="submit" className="primary" aria-disabled={save.isPending}>
          {save.isPending ? 'One moment…' : 'Save choice'}
        </button>
        <p role="status">{isSaved && 'Choice saved.'}</p>
      </form>
    </section>
  )
}

function Choice(props: {
  name: string
  title: string
  note: string
  checked: boolean
  onPick: () => void
  disabled?: boolean
  /** Shown beside the title. */
  children?: ReactNode
}) {
  const id = useId()
  return (
    <div className="choice">
      <input
        type="radio"
        id={id}
        name={props.name}
        checked={props.checked}
        onChange={props.onPick}
        disabled={props.disabled}
        aria-describedby={`${id}-note`}
      />
      <div className="title">
        <label htmlFor={id}>{props.title}</label>
        {props.children}
      </div>
      <span id={`${id}-note`} className="note">
        {props.note}
      </span>
    </div>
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
            const question = 'Remove your OpenAI API key? Lessons will use a local model.'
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
