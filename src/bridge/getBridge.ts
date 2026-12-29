import { BridgeClient } from '@kazie/event-bridge-client'

export const DEFAULT_BRIDGE_URL = 'ws://localhost:8080/ws'

let shared: BridgeClient | undefined

/** One connection per tab, to VITE_BRIDGE_URL. */
export function getBridge() {
  shared ??= new BridgeClient(import.meta.env.VITE_BRIDGE_URL || DEFAULT_BRIDGE_URL)
  return shared
}
