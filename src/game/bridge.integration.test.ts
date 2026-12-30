// @vitest-environment node
/**
 * Plays over a real event-bridge.
 * Skipped unless BRIDGE_URL is set, e.g.
 *   BRIDGE_URL=ws://localhost:8080/ws pnpm test bridge.integration
 */
import { afterAll, describe, expect, it } from 'vitest'
import { effectScope } from 'vue'
import { BridgeClient } from '@kazie/event-bridge-client'
import { randomRoomCode } from './ids'
import { identityOf } from './reducer'
import { useScreen } from './useScreen'
import { memoryStorage, type KeyValueStorage } from './storage'
import { hostRoom, useRoom, type Room } from './useRoom'

const url = process.env.BRIDGE_URL

async function until(what: string, check: () => boolean, ms = 4000) {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

describe.skipIf(!url)('real event-bridge', () => {
  const closers: (() => void)[] = []
  afterAll(() => closers.forEach((close) => close()))

  /** Something in a tab of its own, with its own connection. */
  function tab<T>(run: (bridge: BridgeClient) => T) {
    const bridge = new BridgeClient(url!)
    const scope = effectScope()
    const close = () => {
      scope.stop()
      bridge.close()
    }
    closers.push(close)
    return { room: scope.run(() => run(bridge))!, close }
  }
  const openRoom = (code: string, storage = memoryStorage()) =>
    tab((bridge) => useRoom(code, { bridge, storage }))
  const seat = (code: string, storage?: KeyValueStorage): Room => openRoom(code, storage).room
  const openScreen = (code: string) => tab((bridge) => useScreen(code, { bridge })).room

  it('plays a round, followed by a presentation screen', async () => {
    const code = randomRoomCode()
    const hostStorage = memoryStorage()
    hostRoom({ code, theme: 'Animals', name: 'Hana' }, { storage: hostStorage })
    const host = seat(code, hostStorage)
    const bob = seat(code)
    const chen = seat(code)
    bob.join('Bob')
    chen.join('Chen')
    const screen = openScreen(code)

    await until(
      'everyone in the lobby',
      () => host.state.value?.players.length === 3 && chen.state.value?.players.length === 3,
    )
    host.startWriting()
    await until(
      'writing phase',
      () => bob.state.value?.phase === 'writing' && chen.state.value?.phase === 'writing',
    )
    host.submit({ label: 'Fox' })
    bob.submit({ label: 'Owl' })
    chen.submit({ label: 'Cat' })
    await until('all entries', () => host.state.value!.players.every((p) => p.entry))
    bob.deal()
    await until('playing phase', () => [bob, chen].every((r) => r.state.value?.phase === 'playing'))
    const rooms = [host, bob, chen]
    for (const r of rooms)
      expect(identityOf(r.state.value!, r.me.value!.id)?.author.id).not.toBe(r.me.value?.id)
    for (let i = 0; i < 3; i++) {
      const turn = host.state.value!.turn
      await until('everyone to see the turn', () =>
        rooms.every((r) => r.state.value?.turn === turn),
      )
      const guesser = rooms.find((r) => r.me.value?.id === turn)!
      guesser.guess()
      await until('the guess', () => rooms.every((r) => r.state.value?.guess?.playerId === turn))
      for (const r of rooms) if (r !== guesser) r.vote(true)
      await until('the vote', () => guesser.me.value?.solved === true)
    }
    await until('finished phase', () =>
      [host, bob, chen].every((r) => r.state.value?.phase === 'finished'),
    )
    expect(Object.values(host.state.value!.roundScores).sort()).toEqual([0, 1, 2])

    bob.voteToFinish(true)
    chen.voteToFinish(true)
    await until('the screen to show the end', () => screen.state.value?.phase === 'over')
    expect(screen.state.value!.players).toHaveLength(3) // the screen never joined
  })

  it('the relay leaving hands the room to the next player', async () => {
    const code = randomRoomCode()
    const hostStorage = memoryStorage()
    hostRoom({ code, theme: 'Animals', name: 'Hana' }, { storage: hostStorage })
    const host = seat(code, hostStorage)
    const bob = seat(code)
    const chen = seat(code)
    bob.join('Bob')
    chen.join('Chen')
    const screen = openScreen(code)
    await until('everyone in the lobby', () =>
      [host, bob, chen].every((r) => r.state.value?.players.length === 3),
    )

    // Seats follow the order in which they joined, which the bridge decides.
    const nextId = host.state.value!.players[1]!.id
    const next = [bob, chen].find((r) => r.me.value?.id === nextId)!
    const other = next === bob ? chen : bob

    host.leave()
    await until('the next player to relay', () => next.isRelay.value)
    await until('the screen to follow', () => screen.state.value?.hostId === nextId)
    other.startWriting()
    await until('writing under the new relay', () =>
      [bob, chen].every((r) => r.state.value?.phase === 'writing'),
    )
    expect(screen.relayChanged.value).toBe(true)
  })

  it('a newcomer who joins while the relay is reloading gets in, a screen does not', async () => {
    const code = randomRoomCode()
    const hostStorage = memoryStorage()
    hostRoom({ code, theme: 'Animals', name: 'Hana' }, { storage: hostStorage })
    const host = openRoom(code, hostStorage)
    const bob = seat(code)
    bob.join('Bob')
    await until('Bob', () => bob.me.value !== undefined)

    host.close()
    const screen = openScreen(code)
    const chen = seat(code)
    chen.join('Chen')
    await until('the state without a relay', () => chen.state.value !== null)
    expect(chen.me.value).toBeUndefined()

    const again = seat(code, hostStorage)
    await until('Chen', () => chen.me.value !== undefined && screen.state.value !== null)
    await until('everyone to agree', () =>
      [again, bob, chen, screen].every((r) => r.state.value?.version === chen.state.value!.version),
    )
    expect(screen.state.value!.players.map((p) => p.name)).toEqual(['Hana', 'Bob', 'Chen'])
    expect(again.isRelay.value).toBe(true)
  })

  it('quick messages all count', async () => {
    const code = randomRoomCode()
    const hostStorage = memoryStorage()
    hostRoom({ code, theme: 'Animals', name: 'Hana' }, { storage: hostStorage })
    const host = seat(code, hostStorage)
    const bob = seat(code)
    bob.join('Bob')
    await until('Bob', () => bob.me.value !== undefined)
    host.startWriting()
    host.submit({ label: 'Fox' }) // the bridge hasn't sent the writing phase back yet
    await until('writing phase', () => bob.state.value?.phase === 'writing')
    bob.submit({ label: 'Owl' })
    bob.deal()
    bob.voteToEnd(true)
    await until('the deal', () => host.state.value?.phase === 'playing')
    host.voteToEnd(true)
    await until('the end of the round', () => bob.state.value?.phase === 'finished')
    expect(bob.state.value).toEqual(host.state.value)
    expect(bob.state.value!.players.map((p) => p.entry?.label)).toEqual(['Fox', 'Owl'])
  })
})
