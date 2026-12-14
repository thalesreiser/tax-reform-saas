import { browser } from "wxt/browser"
import { resolveApiUrls } from "./environments"
import type { KeyValueStore } from "./settings"

/** API origins baked into this build (see .env.example). */
export const apiUrls = resolveApiUrls(import.meta.env)

/**
 * The key lives in storage.local: it stays on this device and is never synced to the browser
 * account (storage.sync), and content scripts are not given access to it.
 */
export const localStore: KeyValueStore = {
  get: (keys) => browser.storage.local.get(keys),
  set: (items) => browser.storage.local.set(items),
  remove: (keys) => browser.storage.local.remove(keys),
}
