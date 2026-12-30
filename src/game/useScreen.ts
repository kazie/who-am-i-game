import type { Bridge } from '@kazie/event-bridge-client'
import { followRoom } from './followRoom'
import { randomId } from './ids'

/**
 * A presentation screen (TV, shared window): follows a room's state without ever playing.
 * It is a member of the bridge's room without a name, so it never becomes a player.
 */
export function useScreen(code: string, { bridge }: { bridge: Bridge }) {
  const { join, state, connection, hostAlive, relayChanged, closed } = followRoom(code, bridge)
  join({ id: `screen-${randomId()}`, info: null })
  return { code, state, connection, hostAlive, relayChanged, closed }
}

export type Screen = ReturnType<typeof useScreen>
