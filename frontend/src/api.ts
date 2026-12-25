export interface User {
  id: number
  email: string
}

export interface Course {
  id: number
  code: string
  name: string
}

/** A course in the list, with how many of its files are in each state. */
export interface CourseSummary extends Course {
  files_ready: number
  files_processing: number
  files_failed: number
}

export interface Note {
  id: number
  name: string
  status: 'processing' | 'ready' | 'failed'
  /** How much of it is ready to search, in percent. */
  progress: number
  /** Why it failed, fit to show to the user. */
  error: string
}

export interface Passage {
  note_id: number
  note_name: string
  location: string
  text: string
}

export type Provider = 'ollama' | 'openai'
export type OpenAIModel = 'gpt-6-luna' | 'gpt-6.1-terra'
export type OllamaModel = 'gemma4:e4b' | 'gemma4:e2b'

export interface AISettings {
  /** What writes the lessons. */
  provider: Provider
  /** The model picked for each provider, whichever one is in use. */
  openai_model: OpenAIModel
  ollama_model: OllamaModel
  /** The key itself never comes back from the server. */
  has_openai_key: boolean
}

/** A model that runs in Ollama, and whether it's there yet. */
export interface LocalModel {
  model: OllamaModel
  status: 'ready' | 'missing' | 'downloading' | 'failed'
  /** Percent downloaded. */
  progress: number
  error: string
}

export interface LessonSummary {
  id: number
  topic: string
  status: 'writing' | 'ready' | 'not_covered' | 'failed'
}

export interface Lesson extends LessonSummary {
  /** Why it failed, or empty. */
  error: string
  /** The model that writes what's missing. */
  model: string
  /** None until the lesson is planned. */
  parts: LessonPart[]
}

/** In US dollars. */
export interface Cost {
  input_tokens: number
  output_tokens: number
  dollars: number
  max_dollars: number
}

export interface Estimate {
  model: string
  /** None if it's free. */
  cost: Cost | null
}

export interface LessonPart {
  kind: 'explanation' | 'example'
  heading: string
  /** The model that wrote it, or empty. */
  model: string
  written: boolean
  /** None until it's written. `sources` are numbers from the list below. */
  paragraphs: { text: string; sources: number[] }[]
  sources: { number: number; note_name: string; location: string; text: string }[]
  /** Some of the files it came from were deleted since. */
  deleted_sources: boolean
}

export interface Credentials {
  email: string
  password: string
}

/** A failed request. `message` is always fit to show to the user. */
export class ApiError extends Error {
  /** The HTTP status, or 0 if the server couldn't be reached. */
  readonly status: number
  /** Messages for single fields, by field name. */
  readonly fields: Record<string, string>

  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.fields = fields
  }
}

const CHECK_FIELDS = 'Check the highlighted fields and try again.'

/**
 * Says who the page was drawn for. The API refuses with a 401 if someone else has signed in
 * since, perhaps in another window, so nothing is saved to or shown from the wrong account.
 */
const drawnFor = (userId: number) => ({ 'X-User-Id': String(userId) })

async function send(path: string, init?: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, init)
  } catch {
    throw new ApiError(0, "Can't reach study_padi. Check your connection and try again.")
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) throw toError(response, body)
  return body
}

function toError({ status, headers }: Response, body: unknown): ApiError {
  const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : null
  if (status === 429) {
    const minutes = Math.ceil(Number(headers.get('Retry-After')) / 60)
    const wait = minutes > 1 ? `${minutes} minutes` : minutes === 1 ? 'a minute' : 'a few minutes'
    return new ApiError(status, `Too many attempts. Wait ${wait} and try again.`)
  }
  if (status === 403 || (status === 401 && detail === 'Unauthorized')) {
    return new ApiError(status, 'Your session has changed. Reload the page and try again.')
  }
  if ((status < 500 || status === 503) && typeof detail === 'string') return new ApiError(status, detail)
  if (status === 422 && Array.isArray(detail)) {
    // Ninja's shape: [{ loc: ["body", "data", "email"], msg: "Value error, ..." }]
    const fields: Record<string, string> = {}
    for (const { loc, msg } of detail as { loc: (string | number)[]; msg: string }[]) {
      fields[String(loc.at(-1))] = msg.replace(/^Value error, /, '')
    }
    return new ApiError(status, CHECK_FIELDS, fields)
  }
  return new ApiError(status, 'Something went wrong on our side. Try again in a moment.')
}

function csrfCookie(): string | undefined {
  return /(?:^|; )csrftoken=([^;]+)/.exec(document.cookie)?.[1]
}

async function change(
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  data: object = {},
  extraHeaders: Record<string, string> = {},
) {
  // Signing in replaces the token, so read the cookie each time and never keep it.
  if (!csrfCookie()) await send('/auth/csrf')
  const headers: Record<string, string> = { ...extraHeaders, 'X-CSRFToken': csrfCookie() ?? '' }
  // The browser sets the type itself for a file, because it includes a boundary.
  const isFile = data instanceof FormData
  if (!isFile) headers['Content-Type'] = 'application/json'
  return send(path, { method, headers, body: isFile ? data : JSON.stringify(data) })
}

const post = (path: string, data?: object) => change('POST', path, data)

/** Returns the signed-in user, or null for a visitor. */
export async function getUser(signal?: AbortSignal): Promise<User | null> {
  try {
    return (await send('/auth/me', { signal })) as User
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export const signUp = async (data: Credentials) => (await post('/auth/signup', data)) as User
export const signIn = async (data: Credentials) => (await post('/auth/login', data)) as User

export async function signOut() {
  try {
    await post('/auth/logout')
  } catch (error) {
    // The session already ended, which is what was asked for.
    if (!(error instanceof ApiError && error.status === 401)) throw error
  }
}

export const requestPasswordReset = (email: string) => post('/auth/password-reset', { email })

export async function confirmPasswordReset(data: { uid: string; token: string; password: string }) {
  try {
    await post('/auth/password-reset/confirm', data)
  } catch (error) {
    if (error instanceof ApiError && (error.fields.uid || error.fields.token)) {
      throw new ApiError(error.status, 'This reset link is invalid or has expired.')
    }
    throw error
  }
}

export const getCourses = async (userId: number) =>
  (await send('/courses', { headers: drawnFor(userId) })) as CourseSummary[]

export async function createCourse(userId: number, data: { code: string; name: string }) {
  try {
    return (await change('POST', '/courses', data, drawnFor(userId))) as Course
  } catch (error) {
    // The student already has this code, so point at that field.
    if (error instanceof ApiError && error.status === 409) {
      throw new ApiError(409, CHECK_FIELDS, { code: error.message })
    }
    throw error
  }
}

export const getCourse = async (id: string) => (await send(`/courses/${id}`)) as Course

export const getNotes = async (courseId: number) =>
  (await send(`/courses/${courseId}/notes`)) as Note[]

const MAX_MEGABYTES = 50 // the API's MAX_UPLOAD_MEGABYTES

export async function uploadNote(userId: number, courseId: number, file: File) {
  // Checked here too, so nobody waits for an upload that will be refused.
  if (file.size > MAX_MEGABYTES * 1024 * 1024) {
    throw new ApiError(413, `This file is too large. The limit is ${MAX_MEGABYTES} MB.`)
  }
  try {
    await file.slice(0, 1).arrayBuffer()
  } catch {
    throw new ApiError(400, "This can't be opened. If it's a folder, add the files inside it.")
  }
  const data = new FormData()
  data.append('file', file)
  return (await change('POST', `/courses/${courseId}/notes`, data, drawnFor(userId))) as Note
}

export async function deleteNote(userId: number, courseId: number, noteId: number) {
  try {
    await change('DELETE', `/courses/${courseId}/notes/${noteId}`, {}, drawnFor(userId))
  } catch (error) {
    // Already deleted, perhaps in another tab.
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}

export const searchNotes = async (courseId: number, question: string) =>
  (await send(
    `/courses/${courseId}/notes/search?${new URLSearchParams({ q: question }).toString()}`,
  )) as Passage[]

export const getAISettings = async (userId: number) =>
  (await send('/ai-settings', { headers: drawnFor(userId) })) as AISettings

export const chooseModel = async (userId: number, model: OpenAIModel | OllamaModel) =>
  (await change('PUT', '/ai-settings/model', { model }, drawnFor(userId))) as AISettings

export async function saveOpenAIKey(userId: number, key: string) {
  try {
    const headers = drawnFor(userId)
    return (await change('PUT', '/ai-settings/openai-key', { key }, headers)) as AISettings
  } catch (error) {
    // OpenAI refused it, so point at the field.
    if (error instanceof ApiError && error.status === 400) {
      throw new ApiError(400, CHECK_FIELDS, { key: error.message })
    }
    throw error
  }
}

export const deleteOpenAIKey = async (userId: number) =>
  (await change('DELETE', '/ai-settings/openai-key', {}, drawnFor(userId))) as AISettings

export const getLocalModels = async () => (await send('/ai-settings/local-models')) as LocalModel[]

export const downloadModel = (model: OllamaModel) =>
  change('POST', '/ai-settings/local-models/download', { model })

export const getLessons = async (courseId: number) =>
  (await send(`/courses/${courseId}/lessons`)) as LessonSummary[]

export const getLesson = async (courseId: number, lessonId: number) =>
  (await send(`/courses/${courseId}/lessons/${lessonId}`)) as Lesson

/** Nothing is sent to OpenAI for this. */
export const estimateLesson = async (userId: number, courseId: number, topic: string) =>
  (await change('POST', `/courses/${courseId}/lessons/estimate`, { topic }, drawnFor(userId))) as Estimate

/** What is left of a lesson that stopped. */
export const estimateRest = async (courseId: number, lessonId: number) =>
  (await send(`/courses/${courseId}/lessons/${lessonId}/estimate`)) as Estimate

/** `agreedModel` is the one whose cost the student agreed to, or a free one. */
export const createLesson = async (userId: number, courseId: number, topic: string, agreedModel: string) =>
  (await change(
    'POST',
    `/courses/${courseId}/lessons`,
    { topic, agreed_model: agreedModel },
    drawnFor(userId),
  )) as LessonSummary

export const retryLesson = (userId: number, courseId: number, lessonId: number, agreedModel: string) =>
  change(
    'POST',
    `/courses/${courseId}/lessons/${lessonId}/retry`,
    { agreed_model: agreedModel },
    drawnFor(userId),
  )

export async function deleteLesson(userId: number, courseId: number, lessonId: number) {
  try {
    await change('DELETE', `/courses/${courseId}/lessons/${lessonId}`, {}, drawnFor(userId))
  } catch (error) {
    // Already deleted, perhaps in another tab.
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
}
