import type { OllamaModel, OpenAIModel, Provider } from './api'

export interface ModelInfo {
  id: OpenAIModel | OllamaModel
  name: string
  /** One line to tell it from the others. */
  summary: string
  needs: string
  strengths: string
  weaknesses: string
  /** To download, for a local model. */
  size?: string
}

/**
 * What students can choose from, best to start with first. The API accepts the ids in
 * backend/ai/models.py.
 *
 * Checked on 24 December 2026:
 * - Prices: developers.openai.com/api/docs/pricing
 * - The $5, because neither GPT model has a free tier: .../api/docs/guides/rate-limits
 * - Download sizes: ollama.com/library/gemma4. Memory is our suggestion.
 *
 * The cost of a lesson is an estimate: six requests, each with 4,000 tokens in and 2,000 out.
 * backend/lessons/cost.py makes a closer one for each lesson, which students agree to first.
 * backend/evals/test_lessons.py measures it, and how well each model writes.
 */
export const MODELS: Record<Provider, ModelInfo[]> = {
  openai: [
    {
      id: 'gpt-6-luna',
      name: 'GPT-6 Luna',
      summary: 'The cheapest. We estimate 1 US cent a lesson.',
      needs: 'Internet, and an OpenAI account with paid credit, which starts at $5.',
      strengths: 'Costs about a tenth of GPT-6.1 Terra. Runs at OpenAI, so any computer will do.',
      weaknesses:
        "More likely than Terra to make something up when it doesn't know. Check what matters against your notes.",
    },
    {
      id: 'gpt-6.1-terra',
      name: 'GPT-6.1 Terra',
      summary: 'More careful. We estimate 8 US cents a lesson.',
      needs: 'Internet, and an OpenAI account with paid credit, which starts at $5.',
      strengths:
        "More accurate than Luna, and more likely to say when it doesn't know. Runs at OpenAI, so any computer will do.",
      weaknesses: 'Costs about 10 times as much as Luna. It can still be wrong.',
    },
  ],
  ollama: [
    {
      id: 'gemma4:e4b',
      size: '6.6 GB',
      name: 'Gemma 4 E4B',
      summary: 'The stronger one. We suggest 16 GB of memory.',
      needs: 'About 16 GB of memory, and 6.6 GB of disk space, or a USB stick.',
      strengths: 'Free, private, and works offline once downloaded. Handles harder notes than E2B.',
      weaknesses:
        'Slow without a graphics chip, and takes much of the memory while it writes. Less capable than GPT.',
    },
    {
      id: 'gemma4:e2b',
      size: '4.6 GB',
      name: 'Gemma 4 E2B',
      summary: 'The smaller one. We suggest at least 8 GB of memory.',
      needs: 'About 8 GB of memory with little else open, and 4.6 GB of disk space, or a USB stick.',
      strengths: 'Free, private, and works offline once downloaded. Faster and lighter than E4B.',
      weaknesses: 'The least capable here. Expect simpler explanations and more mistakes on hard topics.',
    },
  ],
}

/** Dollars in words, never less than it is. */
export function cents(dollars: number) {
  const amount = Math.ceil(Number((dollars * 100).toFixed(3)))
  if (dollars < 0.01) return 'less than 1 US cent'
  return amount === 1 ? '1 US cent' : `${amount} US cents`
}

/** What a model is called, even if it's no longer offered. */
export const modelName = (id: string) =>
  [...MODELS.openai, ...MODELS.ollama].find((model) => model.id === id)?.name ?? id
