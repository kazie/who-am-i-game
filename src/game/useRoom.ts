import { computed, onScopeDispose, ref, watch } from 'vue'
import type { Bridge } from '@kazie/event-bridge-client'
import { followRoom } from './followRoom'
import { randomId } from './ids'
import type { ClientMessage, Entry, GameState } from './protocol'
import { helloFrom, isClientMessage } from './protocol'
import {
  activePlayers,
  createRoom,
  isAway,
  markAway,
  playerById,
  reduce,
  takeOver,
} from './reducer'
import type { SeatGuard } from './seats'
import { readJson, writeJson, type KeyValueStorage } from './storage'

/** This tab's seat. Whether it relays the room is in the state (`hostId`), not here. */
export interface Identity {
  playerId: string
  name: string
}

export interface RoomDeps {
  bridge: Bridge
  storage: KeyValueStorage
  rng?: () => number
  /** Detects duplicated tabs; without it every tab is trusted with its stored seat. */
  seats?: SeatGuard
}

/** The 2 is for bridge rooms, as in `roomTopic`: seats from before them stay behind. */
export const storageKeys = {
  identity: (code: string) => `who-am-i/2:${code}:me`,
  state: (code: string) => `who-am-i/2:${code}:state`,
}

/** Creates a room in this tab, which starts as its relay. */
export function hostRoom(
  opts: { code: string; theme: string; name: string; pack?: string },
  deps: Pick<RoomDeps, 'storage'>,
) {
  const playerId = randomId()
  const state = createRoom({
    code: opts.code,
    theme: opts.theme,
    hostId: playerId,
    hostName: opts.name,
    pack: opts.pack,
  })
  const identity: Identity = { playerId, name: opts.name.trim() }
  writeJson(deps.storage, storageKeys.identity(opts.code), identity)
  writeJson(deps.storage, storageKeys.state(opts.code), state)
  return state
}

/** Remembers a name for a room this tab is about to open as a player. */
export function joinRoom(code: string, name: string, storage: KeyValueStorage) {
  const existing = readJson<Identity>(storage, storageKeys.identity(code))
  if (existing) return existing
  const identity: Identity = { playerId: randomId(), name: name.trim() }
  writeJson(storage, storageKeys.identity(code), identity)
  return identity
}

/**
 * One player's view of a room. One player's tab is also the relay (the creator's, until it
 * leaves or is gone): it runs every message (its own included) through the reducer and sets
 * the room's state, which the bridge keeps for everyone.
 */
export function useRoom(code: string, deps: RoomDeps) {
  const { bridge, storage, rng } = deps
  const identityKey = storageKeys.identity(code)
  const stateKey = storageKeys.state(code)

  const identity = ref<Identity | null>(readJson<Identity>(storage, identityKey))
  const myId = () => identity.value?.playerId

  // The relay's own copy, for when the bridge has lost the state. If the relay moved on
  // meanwhile, the bridge's state wins (higher version) and this tab follows.
  const stored = readJson<GameState>(storage, stateKey)
  const saved = stored && stored.hostId === myId() ? stored : null

  const room = followRoom(
    code,
    bridge,
    {
      isRelay: () => isRelay.value,
      onMessage: (data) => isClientMessage(data) && data.from !== myId() && dispatch(data),
      onChange: tend,
    },
    saved,
  )
  const { state } = room

  const isRelay = computed(() => state.value !== null && state.value.hostId === myId())
  const me = computed(() => (state.value ? playerById(state.value, myId()) : undefined))
  const kicked = computed(() => {
    const id = myId()
    return id !== undefined && (state.value?.kicked.includes(id) ?? false)
  })

  watch(
    state,
    (s) => (isRelay.value ? writeJson(storage, stateKey, s) : storage.removeItem(stateKey)),
    { flush: 'sync' },
  )

  // ---- relay (one player's tab) ----

  function commit(next: GameState) {
    if (next !== state.value) room.setState(next)
  }

  function dispatch(msg: ClientMessage) {
    if (state.value && isRelay.value) commit(reduce(state.value, msg, { rng }))
  }

  /**
   * Keeps the players in step with the room's members: new ones with a name become players,
   * and those who have been gone too long are away. If that is the relay itself, the first
   * active player in seat order who is there takes over.
   */
  function tend() {
    let next = state.value
    if (!next) return
    if (!isRelay.value) {
      const first = activePlayers(next).find((p) => room.isHere(p.id))
      if (next.closed || !room.gone.has(next.hostId) || !first || first.id !== myId()) return
      next = takeOver(next, first.id)
    }
    for (const member of room.members()) {
      const hello = helloFrom(member)
      if (hello) next = reduce(next, hello)
    }
    // Who was away stays so until they are back, also when the wait starts over.
    commit(markAway(next, (p) => !room.isHere(p.id) && (isAway(p) || room.gone.has(p.id))))
  }

  // ---- every player ----

  function send(msg: ClientMessage) {
    if (isRelay.value) dispatch(msg)
    else room.send(msg)
  }

  /** This tab in the bridge's room: our seat or, without a name yet, the one we would get. */
  let memberId: string
  function enter() {
    memberId = myId() ?? randomId()
    room.join({ id: memberId, info: identity.value && { name: identity.value.name } })
  }

  let disposed = false
  onScopeDispose(() => {
    disposed = true
    const id = myId()
    if (id) deps.seats?.release(id)
  })

  const storedSeat = myId()
  if (deps.seats && storedSeat) {
    void deps.seats.claim(storedSeat).then((mine) => {
      if (disposed) return
      if (!mine) {
        // A duplicated tab: the copied seat belongs to the original. Start over instead.
        storage.removeItem(identityKey)
        identity.value = null
        state.value = null
      }
      enter()
    })
  } else {
    enter()
  }

  /** Sends a message from this player; does nothing before joining. */
  function act<T extends ClientMessage['type']>(
    type: T,
    extra: Omit<Extract<ClientMessage, { type: T }>, 'type' | 'from'>,
  ) {
    const id = myId()
    if (id) send({ type, from: id, ...extra } as ClientMessage)
  }

  return {
    code,
    state,
    identity,
    me,
    kicked,
    /** This tab relays the room right now. */
    isRelay,
    hostAlive: room.hostAlive,
    /** The relay changed a moment ago (handoff or takeover). */
    relayChanged: room.relayChanged,
    /** Closed by the last player, or none of them is there any more. */
    closed: room.closed,
    connection: room.connection,

    join(name: string) {
      if (identity.value) return
      identity.value = { playerId: memberId, name: name.trim() }
      writeJson(storage, identityKey, identity.value)
      void deps.seats?.claim(memberId)
      room.setInfo({ name: identity.value.name })
    },
    /** The relay hands the room on, or closes it if nobody is around (the reducer's 'leave'). */
    leave() {
      // Without a name first, or the relay would take us for a new player until we are gone.
      room.setInfo(null)
      act('leave', {})
      const id = myId()
      if (id) deps.seats?.release(id)
      storage.removeItem(identityKey)
      storage.removeItem(stateKey)
      identity.value = null
      enter()
    },

    // Every player has the same controls; the reducer decides what is allowed.
    startWriting: () => act('startWriting', {}),
    submit: (entry: Entry) => act('submit', { entry }),
    deal: () => act('deal', {}),
    guess: () => act('guess', {}),
    withdrawGuess: () => act('withdrawGuess', {}),
    vote: (correct: boolean) => act('vote', { correct }),
    pass: () => act('pass', {}),
    voteToEnd: (end: boolean) => act('endVote', { end }),
    voteToFinish: (finish: boolean) => act('finishVote', { finish }),
    kick: (playerId: string) => act('kick', { playerId }),
    newRound: (theme: string, pack?: string) =>
      act('newRound', { theme, ...(pack ? { pack } : {}) }),
  }
}

export type Room = ReturnType<typeof useRoom>
