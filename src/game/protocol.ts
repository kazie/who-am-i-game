import type { Member } from '@kazie/event-bridge-client'

/** `finished` ends a round; `over` ends the whole game, with a winner. */
export type Phase = 'lobby' | 'writing' | 'playing' | 'finished' | 'over'

export const LIMITS = {
  name: 30,
  theme: 80,
  label: 80,
  // Resolved thumbnail URLs repeat the percent-encoded file name, so leave plenty of room.
  url: 4000,
  pack: 40,
} as const

/** Trims and cuts user text to a limit. */
export const clip = (v: string, max: number) => v.trim().slice(0, max)

/** One identity written by a player, e.g. "Marie Curie" + a picture. */
export interface Entry {
  label: string
  /** Direct image URL, already resolved from whatever link the author pasted. */
  imageUrl?: string
  /** The link the author pasted (Wikipedia article, Commons page or image). */
  sourceUrl?: string
}

export interface Player {
  id: string
  name: string
  /** Their connection has been gone for a while. The relay keeps this, from the room's members. */
  away?: true
  /** Joined after the cards were dealt: watches until the next round. */
  spectator: boolean
  entry?: Entry
  solved: boolean
}

/** A guess being voted on: the guesser said it out loud, the others judge it. */
export interface Guess {
  playerId: string
  /** voterId -> "correct?" */
  votes: Record<string, boolean>
}

export interface GameState {
  code: string
  theme: string
  /**
   * The host: the player whose tab relays the room, so the only one that changes this state.
   * It starts as the room's creator and passes on when that tab leaves or is gone. Always
   * one of the players. Besides everyone's buttons, the host can move anyone's turn on and
   * remove anyone, for when someone forgets a button or drops out.
   */
  hostId: string
  phase: Phase
  players: Player[]
  /** Removed players; their hellos are ignored. "Join again" gets a new id. */
  kicked: string[]
  /** playerId -> id of the player whose entry they have to guess. */
  assignments: Record<string, string>
  /** Whose turn it is to ask yes/no questions (playing phase). */
  turn?: string
  guess?: Guess
  /** Players who voted to end the round early. */
  endVotes: string[]
  /** 1, 2, 3, … */
  round: number
  /** playerId -> points over all rounds. */
  scores: Record<string, number>
  /**
   * The round uses a ready-made pack (src/game/packs.ts): no writing, the relay deals its
   * cards. Only the id travels; the dealt cards are the players' entries, as usual.
   */
  pack?: string
  /** playerId -> points won this round: N-1 for the first correct guess, then N-2, … */
  roundScores: Record<string, number>
  /**
   * playerId -> turns finished this round. Optional: a snapshot from an older relay, or a
   * saved state from before it existed, simply has no counts.
   */
  turnsTaken?: Record<string, number>
  /**
   * authorId -> the card written by a player who was removed (or left) while the cards were
   * out, so whoever has to guess it keeps it. Cleared by the next round.
   */
  departed?: Record<string, { name: string; entry: Entry }>
  /** Players who voted, between rounds, to finish the whole game. */
  finishVotes: string[]
  /** The relay left with nobody around to take over: the room is gone for good. */
  closed?: true
  /** Incremented by the relay on every change, and when the relay changes. */
  version: number
}

/** What a player does. The relay runs it through the reducer; the others send it to the relay. */
export type ClientMessage =
  /** Not sent: the relay says it for every new member of the room who has a name (`helloFrom`). */
  | { type: 'hello'; from: string; name: string }
  | { type: 'leave'; from: string }
  | { type: 'startWriting'; from: string }
  | { type: 'submit'; from: string; entry: Entry }
  /** Shuffle and hand out the entries. */
  | { type: 'deal'; from: string }
  /** The player whose turn it is says their guess out loud and asks for a vote. */
  | { type: 'guess'; from: string }
  | { type: 'withdrawGuess'; from: string }
  | { type: 'vote'; from: string; correct: boolean }
  /**
   * End the current turn without guessing. Also skips an away player's turn, and lets the
   * host move anyone's turn on.
   */
  | { type: 'pass'; from: string }
  | { type: 'endVote'; from: string; end: boolean }
  | { type: 'finishVote'; from: string; finish: boolean }
  /** The host removes anyone; everyone else only spectators, or players away before the deal. */
  | { type: 'kick'; from: string; playerId: string }
  /** With a pack id, the next round uses that pack and skips writing. */
  | { type: 'newRound'; from: string; theme: string; pack?: string }

/**
 * What a member of the room tells the others (the bridge's `info`): their name, or `null` for
 * presentation screens and for those who haven't typed one yet.
 */
export type MemberInfo = { name: string } | null

/** The 2 is for bridge rooms: tabs from before them talk in another way, under the old topic. */
export const roomTopic = (code: string) => `who-am-i/2/${code}`

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/**
 * Ids key plain records (scores, votes, assignments). An id like "constructor" or
 * "__proto__" would read Object.prototype instead of data, so such ids are refused here,
 * where messages arrive, and every lookup inside the game can stay a plain `rec[id]`.
 */
export const isPlayerId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 64 && !(v in Object.prototype)
const isString = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

export function isHttpUrl(v: unknown): v is string {
  if (!isString(v, LIMITS.url)) return false
  try {
    const { protocol } = new URL(v)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}
const isOptHttpUrl = (v: unknown) => v === undefined || isHttpUrl(v)

export function isEntry(v: unknown): v is Entry {
  return (
    isObject(v) &&
    isString(v.label, LIMITS.label) &&
    v.label.trim().length > 0 &&
    // Rendered as <img src> and <a href> for everyone: never allow javascript: and friends.
    isOptHttpUrl(v.imageUrl) &&
    isOptHttpUrl(v.sourceUrl)
  )
}

export function isClientMessage(v: unknown): v is ClientMessage {
  if (!isObject(v) || !isPlayerId(v.from)) return false
  switch (v.type) {
    case 'hello':
      return isString(v.name, LIMITS.name) && v.name.trim().length > 0
    case 'submit':
      return isEntry(v.entry)
    case 'vote':
      return typeof v.correct === 'boolean'
    case 'endVote':
      return typeof v.end === 'boolean'
    case 'finishVote':
      return typeof v.finish === 'boolean'
    case 'kick':
      return isPlayerId(v.playerId)
    case 'newRound':
      return (
        isString(v.theme, LIMITS.theme) && (v.pack === undefined || isString(v.pack, LIMITS.pack))
      )
    case 'leave':
    case 'startWriting':
    case 'deal':
    case 'guess':
    case 'withdrawGuess':
    case 'pass':
      return true
    default:
      return false
  }
}

/** The hello of a member with a valid name, or undefined: anyone can join with any info. */
export function helloFrom({ id, info }: Member): ClientMessage | undefined {
  const hello = { type: 'hello', from: id, name: isObject(info) ? info.name : undefined }
  return isClientMessage(hello) ? hello : undefined
}

const PHASES: readonly Phase[] = ['lobby', 'writing', 'playing', 'finished', 'over']

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string')

const isRecordOf = (v: unknown, valid: (x: unknown) => boolean) =>
  isObject(v) && Object.values(v).every(valid)

const isPlayer = (v: unknown) =>
  isObject(v) &&
  isPlayerId(v.id) &&
  typeof v.name === 'string' &&
  (v.away === undefined || v.away === true) &&
  typeof v.spectator === 'boolean' &&
  typeof v.solved === 'boolean' &&
  (v.entry === undefined || isEntry(v.entry))

const isDeparted = (v: unknown) => isObject(v) && typeof v.name === 'string' && isEntry(v.entry)

const isGuess = (v: unknown) =>
  isObject(v) && isPlayerId(v.playerId) && isRecordOf(v.votes, (x) => typeof x === 'boolean')

/**
 * Anyone can set a room's state, so it is checked as strictly as a submission:
 * everything the UI renders or counts must have the right shape, and every
 * entry's links must be http(s). That keeps a bad state from breaking the page or
 * planting a dangerous link. It does NOT prove who sent it: the bridge has no
 * authentication, so see "Trust" in the README.
 */
export function isGameState(s: unknown): s is GameState {
  return (
    isObject(s) &&
    typeof s.code === 'string' &&
    typeof s.theme === 'string' &&
    typeof s.hostId === 'string' &&
    PHASES.includes(s.phase as Phase) &&
    typeof s.version === 'number' &&
    Array.isArray(s.players) &&
    s.players.every(isPlayer) &&
    isStringArray(s.kicked) &&
    isStringArray(s.endVotes) &&
    isStringArray(s.finishVotes) &&
    typeof s.round === 'number' &&
    isRecordOf(s.scores, (x) => typeof x === 'number') &&
    isRecordOf(s.roundScores, (x) => typeof x === 'number') &&
    (s.pack === undefined || isString(s.pack, LIMITS.pack)) &&
    (s.turnsTaken === undefined || isRecordOf(s.turnsTaken, (x) => typeof x === 'number')) &&
    (s.departed === undefined || isRecordOf(s.departed, isDeparted)) &&
    isRecordOf(s.assignments, (x) => typeof x === 'string') &&
    (s.turn === undefined || typeof s.turn === 'string') &&
    (s.guess === undefined || isGuess(s.guess)) &&
    (s.closed === undefined || s.closed === true)
  )
}

/**
 * The state a tab should switch to, or undefined to ignore what the room has. Every tab uses
 * the same rule, the relay's included, so they all agree on one room even when two tabs relay
 * at once for a moment (after a takeover): the higher version wins, then the lower relay id.
 * A relay that accepts another relay's state steps down.
 *
 * The relay changes (handoff, takeover) always bump the version, so a stale relay that
 * comes back is behind and gets ignored. This keeps out stale and mismatched states,
 * not a deliberate impostor: see "Trust" in the README.
 */
export function acceptSnapshot(
  current: GameState | null,
  data: unknown,
  code: string,
): GameState | undefined {
  if (!isGameState(data) || data.code !== code) return undefined
  const next = data
  // A relay is always one of the players.
  if (!next.players.some((p) => p.id === next.hostId)) return undefined
  if (!current || next.version > current.version) return next
  if (next.version < current.version) return undefined
  if (next.hostId === current.hostId) return next
  return next.hostId < current.hostId ? next : undefined
}
