import { computed, onScopeDispose, ref, shallowReactive, shallowRef, watch } from 'vue'
import type { Bridge, Room as BridgeRoom } from '@kazie/event-bridge-client'
import type { GameState, MemberInfo } from './protocol'
import { acceptSnapshot, roomTopic } from './protocol'

/**
 * How long a player's connection has to be gone before they count as away and, if they are
 * the host, before the next player takes over. Shorter: a crashed host is replaced sooner.
 * Longer: a host who locks their phone for a moment stays host. Keep it at 15 seconds or
 * more: when the bridge restarts, it takes up to 10 until everyone is back.
 */
export const AWAY_AFTER_MS = 60_000

export interface FollowHooks {
  /** The relay owns the state: the room's never replaces it with an older one. */
  isRelay?: () => boolean
  onMessage?: (data: unknown) => void
  /** The state, the members or who is `gone` changed. Only called while we know all three. */
  onChange?: () => void
}

/**
 * What every tab in a room shares, players, relay and presentation screens alike: the
 * room's latest state, the connection, and which players have been gone for too long.
 * Nothing happens on the network until `join()`.
 */
export function followRoom(
  code: string,
  bridge: Bridge,
  hooks: FollowHooks = {},
  initial: GameState | null = null,
) {
  let room: BridgeRoom | undefined
  /**
   * This tab's latest state. The relay's is ahead of the bridge's room until that has sent
   * it back, so everything here reads this one, never `room.state`.
   */
  const state = shallowRef(initial)
  /** Our newest state is still on its way, and will replace whatever arrives before it. */
  let onItsWay = false

  const connection = ref(bridge.status)
  onScopeDispose(bridge.onStatus((s) => (connection.value = s)))

  /** The players who have been missing from the room for AWAY_AFTER_MS. */
  const gone = shallowReactive(new Set<string>())
  /** One for every player who is missing, also after it went off. */
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  const isHere = (id: string) => room?.members.some((m) => m.id === id) ?? false

  /** Nobody is missing while the room isn't ready, so when it is again the wait starts over. */
  function trackMissing() {
    const players = (room?.ready && state.value?.players) || []
    const missing = new Set(players.map((p) => p.id).filter((id) => !isHere(id)))
    for (const [id, timer] of timers) {
      if (missing.has(id)) continue
      clearTimeout(timer)
      timers.delete(id)
      gone.delete(id)
    }
    for (const id of missing) {
      if (timers.has(id)) continue
      const timer = setTimeout(() => {
        gone.add(id)
        hooks.onChange?.()
      }, AWAY_AFTER_MS)
      timers.set(id, timer)
    }
  }

  /** The relay changes the state, for everyone. While disconnected, `update` does it later. */
  function setState(next: GameState) {
    state.value = next
    onItsWay = room?.ready ?? false
    if (onItsWay) room?.setState(next)
  }

  function update() {
    const ready = room?.ready ?? false
    if (!ready) onItsWay = false
    else {
      const next = acceptSnapshot(state.value, room?.state, code)
      if (next) {
        state.value = next
        onItsWay = false
      } else if (state.value && hooks.isRelay?.() && !onItsWay) {
        // The room is new, the bridge lost its state, or something older or broken took its place.
        setState(state.value)
      }
    }
    trackMissing()
    if (ready) hooks.onChange?.()
  }

  /** Joins the room, or leaves it and joins again as someone else. */
  function join(member: { id: string; info: MemberInfo }) {
    room?.leave()
    room = bridge.join(roomTopic(code), member)
    room.onChange(update)
    room.onMessage((data) => hooks.onMessage?.(data))
    update()
  }

  onScopeDispose(() => {
    room?.leave()
    timers.forEach(clearTimeout)
  })

  // The relay changed: a short notice to the players.
  const relayChanged = ref(false)
  watch(
    () => state.value?.hostId,
    (id, old, onCleanup) => {
      if (!id || !old) return
      relayChanged.value = true
      const timer = setTimeout(() => (relayChanged.value = false), AWAY_AFTER_MS)
      onCleanup(() => clearTimeout(timer))
    },
  )

  return {
    state,
    connection,
    gone,
    hostAlive: computed(() => state.value !== null && !gone.has(state.value.hostId)),
    relayChanged,
    /**
     * The last player closed the room, or all of them are gone: without players nobody relays
     * it. In the second case it opens again if one of them comes back.
     */
    closed: computed(
      () =>
        state.value !== null &&
        (state.value.closed === true || state.value.players.every((p) => gone.has(p.id))),
    ),
    isHere,
    members: () => room?.members ?? [],
    join,
    setState,
    setInfo: (info: MemberInfo) => room?.setInfo(info),
    /** To everyone else in the room; kept while disconnected. */
    send: (data: unknown) => room?.send(data, { echo: false }),
  }
}
