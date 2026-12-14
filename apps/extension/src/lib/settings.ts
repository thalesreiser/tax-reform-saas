import { keyEnvironment, type Environment } from "./environments"

export interface Settings {
  environment: Environment
  apiKey: string
}

/** The slice of `storage.local` used here, so tests can pass an in-memory fake. */
export interface KeyValueStore {
  get(keys: string[]): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string[]): Promise<void>
}

const KEYS = ["environment", "apiKey"]

/** Reads the saved settings, or null when nothing valid is stored. */
export async function loadSettings(store: KeyValueStore): Promise<Settings | null> {
  const { environment, apiKey } = await store.get(KEYS)
  if (environment !== "test" && environment !== "live") return null
  if (typeof apiKey !== "string" || keyEnvironment(apiKey) !== environment) return null
  return { environment, apiKey }
}

export type SettingsError = "invalid-key" | "environment-mismatch"

/** Checks a pasted key against the chosen environment; null when it can be saved. */
export function validateSettings(settings: Settings): SettingsError | null {
  const marked = keyEnvironment(settings.apiKey)
  if (marked === undefined) return "invalid-key"
  if (marked !== settings.environment) return "environment-mismatch"
  return null
}

export async function saveSettings(store: KeyValueStore, settings: Settings): Promise<void> {
  const error = validateSettings(settings)
  if (error) throw new Error(error)
  await store.set({ environment: settings.environment, apiKey: settings.apiKey })
}

export async function clearSettings(store: KeyValueStore): Promise<void> {
  await store.remove(KEYS)
}
