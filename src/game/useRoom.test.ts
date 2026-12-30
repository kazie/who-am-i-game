import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { MemoryHub } from '@kazie/event-bridge-client/memory'
import RoomScreen from '../components/RoomScreen.vue'
import { withRouter } from '../testRouter'
import { AWAY_AFTER_MS } from './followRoom'
import { roomTopic } from './protocol'
import type { GameState } from './protocol'
import { identityOf, isAway, winners } from './reducer'
import { memoryStorage, readJson } from './storage'
import {
  hostRoom,
  joinRoom,
  storageKeys,
  useRoom,
  type Identity,
  type Room,
  type RoomDeps,
} from './useRoom'
import { useScreen } from './useScreen'

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
  await nextTick()
}

describe('useRoom over the in-memory bridge', () => {
  let hub: MemoryHub
  const scopes: ReturnType<typeof effectScope>[] = []

  function openScreen() {
    const scope = effectScope()
    scopes.push(scope)
    return scope.run(() => useScreen('ABCDE', { bridge: hub.createClient() }))!
  }

  function open(
    code: string,
    storage = memoryStorage(),
    bridge = hub.createClient(),
    extra: Partial<RoomDeps> = {},
  ) {
    const scope = effectScope()
    scopes.push(scope)
    const room = scope.run(() => useRoom(code, { bridge, storage, ...extra }))!
    return { room, storage, bridge, scope }
  }

  /** Someone who writes to the room without playing by the rules. */
  async function stranger() {
    const room = hub.createClient().join(roomTopic('ABCDE'), { id: 'stranger' })
    await flush() // until then, its setState leaves alone what is there
    return room
  }

  /** A seat check that waits until the test answers it. */
  function deferredSeats() {
    let answer!: (mine: boolean) => void
    const seats = { claim: () => new Promise<boolean>((r) => (answer = r)), release() {} }
    return { seats, answer: (mine: boolean) => answer(mine) }
  }

  /** The player whose turn it is guesses; everyone else votes. Returns the guesser. */
  async function guessTurn(rooms: Room[], correct: boolean) {
    const guesser = rooms.find((r) => r.me.value?.id === rooms[0]!.state.value?.turn)!
    guesser.guess()
    await flush()
    for (const r of rooms) if (r !== guesser) r.vote(correct)
    await flush()
    return guesser
  }

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout'],
    })
    hub = new MemoryHub()
  })
  afterEach(() => {
    scopes.splice(0).forEach((s) => s.stop())
    vi.useRealTimers()
  })

  async function threePlayers() {
    const hostStorage = memoryStorage()
    hostRoom({ code: 'ABCDE', theme: 'Animals', name: 'Hana' }, { storage: hostStorage })
    const tabs = { host: open('ABCDE', hostStorage), bob: open('ABCDE'), chen: open('ABCDE') }
    const { host, bob, chen } = { host: tabs.host.room, bob: tabs.bob.room, chen: tabs.chen.room }
    bob.join('Bob')
    chen.join('Chen')
    await flush()
    return { host, bob, chen, hostStorage, tabs }
  }

  const names = (r: Room) => r.state.value?.players.map((p) => p.name)
  const awayNames = (r: Room) => r.state.value?.players.filter(isAway).map((p) => p.name)
  /** Long enough for whoever is missing now to count as away. */
  const wait = async (ms = AWAY_AFTER_MS) => {
    await vi.advanceTimersByTimeAsync(ms)
    await flush()
  }

  it('players join and everyone sees the same lobby', async () => {
    const { host, bob, chen } = await threePlayers()
    expect(names(host)).toEqual(['Hana', 'Bob', 'Chen'])
    expect(names(bob)).toEqual(['Hana', 'Bob', 'Chen'])
    expect(chen.me.value?.name).toBe('Chen')
    expect(bob.isRelay.value).toBe(false)
  })

  it('plays a full round where nobody sees their own card and the others vote', async () => {
    const { host, bob, chen } = await threePlayers()
    bob.startWriting() // any player can move the game on, not just the creator
    await flush()
    expect(chen.state.value?.phase).toBe('writing')

    host.submit({ label: 'Fox' })
    bob.submit({ label: 'Owl' })
    chen.submit({ label: 'Cat', imageUrl: 'https://example.com/cat.jpg' })
    bob.submit({ label: 'Second try' })
    await flush()
    expect(host.state.value?.players.map((p) => p.entry?.label)).toEqual(['Fox', 'Owl', 'Cat'])

    chen.deal()
    await flush()
    for (const r of [host, bob, chen]) {
      expect(r.state.value?.phase).toBe('playing')
      expect(identityOf(r.state.value!, r.me.value!.id)?.author.id).not.toBe(r.me.value?.id)
    }

    const rooms = [host, bob, chen]

    // A wrong guess passes the turn.
    const first = await guessTurn(rooms, false)
    expect(first.me.value?.solved).toBe(false)
    expect(host.state.value?.turn).not.toBe(first.me.value?.id)

    // Then everyone gets it right in turn.
    for (let i = 0; i < 3; i++) await guessTurn(rooms, true)
    expect(rooms.every((r) => r.me.value?.solved)).toBe(true)
    expect(bob.state.value?.phase).toBe('finished')
  })

  it('a refreshed player keeps their seat', async () => {
    const { host } = await threePlayers()
    const storage = memoryStorage()
    joinRoom('ABCDE', 'Dana', storage)
    const first = open('ABCDE', storage)
    await flush()
    first.scope.stop()
    const again = open('ABCDE', storage).room
    await flush()
    expect(names(host)).toEqual(['Hana', 'Bob', 'Chen', 'Dana'])
    expect(again.me.value?.name).toBe('Dana')
  })

  it('a refreshed host resumes the room from storage', async () => {
    const { bob, hostStorage } = await threePlayers()
    scopes[0]!.stop()
    const host = open('ABCDE', hostStorage).room
    expect(host.isRelay.value).toBe(true)
    expect(names(host)).toEqual(['Hana', 'Bob', 'Chen'])
    host.startWriting()
    await flush()
    expect(bob.state.value?.phase).toBe('writing')
  })

  it('a relay that lost its own copy of the state gets it from the bridge', async () => {
    const { bob, hostStorage } = await threePlayers()
    scopes[0]!.stop()
    hostStorage.removeItem(storageKeys.state('ABCDE'))
    const host = open('ABCDE', hostStorage).room
    expect(host.state.value).toBeNull()
    await flush()
    expect(host.isRelay.value).toBe(true)
    host.startWriting()
    await flush()
    expect(bob.state.value?.phase).toBe('writing')
  })

  it('a relay with its own copy restores a room that the bridge has lost', async () => {
    const { hostStorage, bob } = await threePlayers()
    scopes[0]!.stop()
    hub = new MemoryHub() // crashed, without its state file
    const host = open('ABCDE', hostStorage).room
    const screen = openScreen()
    await flush()
    expect(names(host)).toEqual(['Hana', 'Bob', 'Chen'])
    expect(screen.state.value).toEqual(bob.state.value)
  })

  it('a removed player stays out after a reload, until they join with a new seat', async () => {
    const { host } = await threePlayers()
    const storage = memoryStorage()
    const dana = joinRoom('ABCDE', 'Dana', storage)
    const first = open('ABCDE', storage)
    await flush()
    expect(names(host)).toContain('Dana')

    first.scope.stop() // Dana closes the tab and goes away…
    await wait()
    host.kick(dana.playerId) // …so anyone may remove them
    await flush()
    expect(host.state.value?.kicked).toContain(dana.playerId)

    // Dana comes back with the same stored seat.
    const reloaded = open('ABCDE', storage).room
    await flush()
    expect(names(host)).toEqual(['Hana', 'Bob', 'Chen'])
    expect(reloaded.state.value).not.toBeNull()
    expect(reloaded.me.value).toBeUndefined()
    expect(reloaded.kicked.value).toBe(true)

    reloaded.leave() // "Join again"
    reloaded.join('Dana')
    await flush()
    expect(names(host)).toEqual(['Hana', 'Bob', 'Chen', 'Dana'])
  })

  it('a newcomer who joins while the relay is away gets in once it is back', async () => {
    const { bob, hostStorage } = await threePlayers()
    scopes[0]!.stop()
    const dana = open('ABCDE').room
    dana.join('Dana')
    await flush()
    expect(names(dana)).toEqual(['Hana', 'Bob', 'Chen']) // sees the room, isn't in it yet
    expect(dana.me.value).toBeUndefined()
    open('ABCDE', hostStorage)
    await flush()
    expect(dana.me.value?.name).toBe('Dana')
    expect(names(bob)).toEqual(['Hana', 'Bob', 'Chen', 'Dana'])
  })

  it('a newcomer who joins while the relay is away is let in by the next one', async () => {
    const { bob } = await threePlayers()
    scopes[0]!.stop()
    const dana = open('ABCDE').room
    dana.join('Dana')
    await wait()
    expect(bob.isRelay.value).toBe(true)
    expect(dana.me.value?.name).toBe('Dana')
  })

  it('someone without a name is not a player, and becomes one under the same id', async () => {
    const { host } = await threePlayers()
    const others = await stranger()
    const { room: dana, storage } = open('ABCDE')
    await flush()
    expect(names(dana)).toEqual(['Hana', 'Bob', 'Chen']) // follows the room already
    const { id } = others.members.at(-1)!
    dana.join('Dana')
    await flush()
    expect(dana.me.value?.id).toBe(id)
    expect(readJson<Identity>(storage, storageKeys.identity('ABCDE'))?.playerId).toBe(id)
    expect(names(host)).toContain('Dana')
  })

  it('a player who leaves is not taken for a new one', async () => {
    const { host, bob } = await threePlayers()
    bob.leave()
    await flush()
    expect(names(host)).toEqual(['Hana', 'Chen'])
    bob.join('Bob') // as someone new
    await flush()
    expect(names(host)).toEqual(['Hana', 'Chen', 'Bob'])
  })

  it('two quick messages both count', async () => {
    const { host, bob, chen } = await threePlayers()
    host.startWriting()
    await flush()
    // All before the bridge has sent any of the relay's states back.
    bob.submit({ label: 'Owl' })
    chen.submit({ label: 'Cat' })
    host.submit({ label: 'Fox' })
    host.deal() // refused if one of the entries was lost
    await flush()
    expect(host.state.value?.players.map((p) => p.entry?.label)).toEqual(['Fox', 'Owl', 'Cat'])
    host.deal()
    host.pass()
    await flush()
    for (const r of [host, bob, chen]) expect(r.state.value).toEqual(host.state.value)
    expect(chen.state.value?.phase).toBe('playing')
  })

  it('the relay sets its state once per change, also when several are on their way', async () => {
    const { host } = await threePlayers()
    const room = await stranger()
    const versions: number[] = []
    room.onChange(() => versions.push((room.state as GameState).version))
    const { version } = host.state.value!
    host.startWriting()
    host.submit({ label: 'Fox' })
    await flush()
    await flush()
    expect(versions).toEqual([version + 1, version + 2])
  })

  it('the relay leaving hands the room to the next player', async () => {
    const { host, bob, chen, hostStorage, tabs } = await threePlayers()
    const bobStorage = tabs.bob.storage
    host.leave()
    await flush()
    expect(bob.isRelay.value).toBe(true)
    expect(chen.state.value?.hostId).toBe(bob.me.value?.id)
    expect(names(chen)).toEqual(['Bob', 'Chen'])
    expect(hostStorage.getItem(storageKeys.state('ABCDE'))).toBeNull()
    expect(bobStorage.getItem(storageKeys.state('ABCDE'))).not.toBeNull()
    expect(host.identity.value).toBeNull()
    // The game goes on under Bob.
    chen.startWriting()
    await flush()
    expect(bob.state.value?.phase).toBe('writing')
    expect(chen.state.value?.phase).toBe('writing')
    expect(chen.relayChanged.value).toBe(true)
  })

  it('the relay leaving with nobody else around closes the room', async () => {
    const hostStorage = memoryStorage()
    hostRoom({ code: 'ABCDE', theme: 'Animals', name: 'Hana' }, { storage: hostStorage })
    const host = open('ABCDE', hostStorage).room
    const screen = openScreen()
    await flush()
    host.leave()
    await flush()
    expect(screen.state.value?.closed).toBe(true)
  })

  it('a room without any of its players is closed, until one comes back', async () => {
    const { tabs, hostStorage } = await threePlayers()
    const screen = openScreen()
    const storage = memoryStorage()
    joinRoom('ABCDE', 'Late', storage)
    await flush()
    for (const tab of Object.values(tabs)) tab.scope.stop() // nobody pressed "Leave room"
    const late = open('ABCDE', storage).room
    await wait(AWAY_AFTER_MS - 1)
    expect([screen.closed.value, late.closed.value]).toEqual([false, false])
    await wait(1)
    expect([screen.closed.value, late.closed.value]).toEqual([true, true])
    const wrapper = mount(RoomScreen, { ...withRouter(), props: { room: late } })
    expect(wrapper.text()).toContain('This room was closed')

    open('ABCDE', hostStorage)
    await flush()
    expect(screen.closed.value).toBe(false)
    expect(late.me.value?.name).toBe('Late')
  })

  it('a room whose last player left while offline ends up closed too', async () => {
    const hostStorage = memoryStorage()
    hostRoom({ code: 'ABCDE', theme: 'Animals', name: 'Hana' }, { storage: hostStorage })
    const host = open('ABCDE', hostStorage).room
    const screen = openScreen()
    await flush()
    hub.stop()
    host.leave()
    hub.start()
    await flush()
    expect(screen.state.value?.closed).toBeUndefined() // the bridge never heard of it
    await wait()
    expect(screen.closed.value).toBe(true)
  })

  it('a duplicated creator tab gives up the copied seat instead of becoming a second relay', async () => {
    const { host, hostStorage } = await threePlayers()
    // Duplicating a tab copies sessionStorage.
    const copy = memoryStorage()
    for (const key of [storageKeys.identity('ABCDE'), storageKeys.state('ABCDE')])
      copy.setItem(key, hostStorage.getItem(key)!)
    const { seats, answer } = deferredSeats()
    const bridge = hub.createClient()
    const join = vi.spyOn(bridge, 'join')
    const dup = open('ABCDE', copy, bridge, { seats }).room
    await flush()
    expect(join).not.toHaveBeenCalled() // stays offline until the check answers
    answer(false)
    await flush()
    expect(dup.isRelay.value).toBe(false)
    expect(dup.identity.value).toBeNull()
    expect(copy.getItem(storageKeys.state('ABCDE'))).toBeNull()
    expect(names(host)).toEqual(['Hana', 'Bob', 'Chen'])
  })

  it('a presentation screen follows the room without becoming a player', async () => {
    const { host, bob } = await threePlayers()
    const screen = openScreen()
    await flush()
    expect(screen.state.value?.players.map((p) => p.name)).toEqual(['Hana', 'Bob', 'Chen'])
    expect(names(host)).toEqual(['Hana', 'Bob', 'Chen'])
    bob.startWriting()
    await flush()
    expect(screen.state.value?.phase).toBe('writing')
    // Not after a takeover or a restart of the bridge either.
    scopes[0]!.stop()
    await wait()
    hub.stop()
    hub.start()
    await wait()
    expect(names(bob)).toEqual(['Hana', 'Bob', 'Chen'])
  })

  it('plays two rounds with points and finishes with a winner', async () => {
    const { host, bob, chen } = await threePlayers()
    const rooms = [host, bob, chen]
    async function playRound() {
      if (host.state.value!.phase === 'lobby') bob.startWriting()
      await flush()
      rooms.forEach((r, i) => r.submit({ label: `Entry ${i}` }))
      await flush()
      chen.deal()
      await flush()
      while (host.state.value?.phase === 'playing') await guessTurn(rooms, true)
    }
    await playRound()
    const firstSolver = Object.entries(host.state.value!.roundScores).find(([, p]) => p === 2)!
    expect(Object.values(host.state.value!.roundScores).sort()).toEqual([0, 1, 2])
    bob.newRound('Birds')
    await flush()
    expect(chen.state.value).toMatchObject({ round: 2, theme: 'Birds', phase: 'writing' })
    await playRound()
    const totals = Object.values(host.state.value!.scores).reduce((a, b) => a + b, 0)
    expect(totals).toBe(6) // 2 + 1 + 0, twice
    expect(host.state.value!.scores[firstSolver[0]]).toBeGreaterThanOrEqual(2)

    bob.voteToFinish(true)
    chen.voteToFinish(true)
    await flush()
    expect(host.state.value?.phase).toBe('over')
    expect(winners(bob.state.value!).length).toBeGreaterThan(0)
  })

  it('someone opening a finished game is told so, with the final standings', async () => {
    const { host } = await threePlayers()
    ;(await stranger()).setState({ ...host.state.value!, phase: 'over', version: 99 })
    await flush()
    const storage = memoryStorage()
    joinRoom('ABCDE', 'Late', storage)
    const late = open('ABCDE', storage).room
    await flush()
    const wrapper = mount(RoomScreen, { ...withRouter(), props: { room: late } })
    expect(wrapper.text()).toContain('This game is over')
    expect(wrapper.text()).toContain('Hana')
  })

  it('a finished game keeps its standings after everyone has left', async () => {
    const { host, tabs } = await threePlayers()
    ;(await stranger()).setState({ ...host.state.value!, phase: 'over', version: 99 })
    const screen = openScreen()
    await flush()
    for (const tab of Object.values(tabs)) tab.scope.stop()
    await wait()
    expect(screen.state.value?.phase).toBe('over')
    expect(screen.closed.value).toBe(false)
    expect(screen.hostAlive.value).toBe(true) // nobody has to take over any more
  })

  it('picks up a connection that opened during the seat check', async () => {
    hub.stop()
    const { seats, answer } = deferredSeats()
    const storage = memoryStorage()
    joinRoom('ABCDE', 'Dana', storage)
    const room = open('ABCDE', storage, hub.createClient(), { seats }).room
    expect(room.connection.value).toBe('connecting')
    hub.start()
    answer(true)
    await flush()
    expect(room.connection.value).toBe('open')
  })

  it('a player who is back in time never counts as away', async () => {
    const { host, tabs } = await threePlayers()
    tabs.chen.scope.stop()
    await wait(AWAY_AFTER_MS - 1)
    const again = open('ABCDE', tabs.chen.storage)
    await wait()
    expect(awayNames(host)).toEqual([])
    again.scope.stop()
    await wait()
    expect(awayNames(host)).toEqual(['Chen'])
    open('ABCDE', tabs.chen.storage)
    await flush()
    expect(awayNames(host)).toEqual([])
  })

  it('a missing voter decides the vote once they count as away', async () => {
    const { host, bob, chen, tabs } = await threePlayers()
    const rooms = [host, bob, chen]
    host.startWriting()
    await flush()
    rooms.forEach((r) => r.submit({ label: 'x' }))
    await flush()
    host.deal()
    await flush()
    const guesser = rooms.find((r) => r.me.value?.id === host.state.value!.turn)!
    const [voter, missing] = rooms.filter((r) => r !== guesser).reverse() as [Room, Room]
    // The relay has to stay: let someone else be the one who is missing.
    const [stays, goes] = missing === host ? [missing, voter] : [voter, missing]
    guesser.guess()
    await flush()
    stays.vote(true)
    Object.values(tabs)
      .find((t) => t.room === goes)!
      .scope.stop()
    await flush()
    expect(host.state.value?.guess).toBeDefined()
    await wait()
    for (const r of [guesser, stays]) {
      expect(r.state.value?.guess).toBeUndefined()
      expect(r.state.value?.roundScores[guesser.me.value!.id]).toBe(2)
    }
  })

  it('rejects states carrying unsafe links', async () => {
    const dana = open('ABCDE').room
    const forged = hostRoom(
      { code: 'ABCDE', theme: 'x', name: 'Mallory' },
      { storage: memoryStorage() },
    )
    forged.players[0]!.entry = { label: 'Click me', sourceUrl: 'javascript:alert(1)' }
    ;(await stranger()).setState(forged)
    await flush()
    expect(dana.state.value).toBeNull()
  })

  it.each<[string, (s: GameState) => unknown]>([
    ['one with a stranger as relay', (s) => ({ ...s, hostId: 'evil', version: 999 })],
    ['a broken one', (s) => ({ ...s, players: 'none', version: 999 })],
    ['an older one', (s) => ({ ...s, hostId: s.players[2]!.id, version: s.version - 1 })],
    ['none at all', () => null],
  ])('nobody follows a state that is wrong, and the relay replaces it: %s', async (_, forge) => {
    const { host, bob } = await threePlayers()
    const room = await stranger()
    room.setState(forge(host.state.value!))
    await flush()
    expect(bob.state.value).toEqual(host.state.value)
    expect(room.state).toEqual(host.state.value)
    // Not only the first time.
    room.setState(forge(host.state.value!))
    await flush()
    expect(room.state).toEqual(host.state.value)
  })

  describe('when a tab wakes up', () => {
    it('it first hears who came back meanwhile', async () => {
      const { bob, tabs } = await threePlayers()
      tabs.host.scope.stop()
      await wait(1000)
      hub.sleep(tabs.bob.bridge)
      await wait() // its timers run before anything arrives
      expect(bob.isRelay.value).toBe(false)
      open('ABCDE', tabs.host.storage)
      await flush()
      hub.wake(tabs.bob.bridge)
      await wait()
      expect(bob.isRelay.value).toBe(false)
      expect(awayNames(bob)).toEqual([])
    })

    it('it still takes over from a host who stays away', async () => {
      const { bob, tabs } = await threePlayers()
      tabs.host.scope.stop()
      await wait(1000)
      hub.sleep(tabs.bob.bridge)
      await wait()
      hub.wake(tabs.bob.bridge)
      expect(bob.isRelay.value).toBe(false)
      await wait()
      expect(bob.isRelay.value).toBe(true)
    })
  })

  it('a state that the bridge refused arrives with the next change', async () => {
    const { host, bob } = await threePlayers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    hub.isFull = true
    host.startWriting()
    await flush()
    expect(bob.state.value?.phase).toBe('lobby')
    expect(warn).toHaveBeenCalledTimes(1) // it doesn't keep trying
    warn.mockRestore()
    hub.isFull = false
    open('ABCDE').room.join('Dana')
    await flush()
    expect(bob.state.value?.phase).toBe('writing')
    expect(names(bob)).toEqual(['Hana', 'Bob', 'Chen', 'Dana'])
  })

  describe('when the bridge restarts', () => {
    it('nobody becomes host or counts as away because the others come back later', async () => {
      const { host, bob, tabs } = await threePlayers()
      const screen = openScreen()
      await flush()
      const before = host.state.value
      // Bob is back at once; the others are still reconnecting, to what is the same room.
      hub.stop()
      tabs.host.scope.stop()
      tabs.chen.scope.stop()
      await wait(2 * AWAY_AFTER_MS) // however long it took, it doesn't count
      expect(bob.connection.value).toBe('connecting')
      hub.start()
      await wait(10_000)
      expect(bob.isRelay.value).toBe(false)
      expect([bob.hostAlive.value, screen.hostAlive.value]).toEqual([true, true])
      const hostAgain = open('ABCDE', tabs.host.storage).room
      const chenAgain = open('ABCDE', tabs.chen.storage).room
      await wait(2 * AWAY_AFTER_MS)
      for (const r of [hostAgain, bob, chenAgain]) expect(r.state.value).toEqual(before)
    })

    it('the wait for someone who was missing starts over', async () => {
      const { bob, tabs } = await threePlayers()
      tabs.host.scope.stop()
      await wait(AWAY_AFTER_MS - 1)
      hub.stop()
      hub.start()
      await wait(AWAY_AFTER_MS - 1)
      expect(bob.isRelay.value).toBe(false)
      await wait(1)
      expect(bob.isRelay.value).toBe(true)
    })

    it('who was away stays away', async () => {
      const { host, tabs } = await threePlayers()
      tabs.chen.scope.stop()
      await wait()
      expect(awayNames(host)).toEqual(['Chen'])
      hub.stop()
      hub.start()
      await flush()
      expect(awayNames(host)).toEqual(['Chen'])
    })

    it('what the relay did meanwhile reaches the others', async () => {
      const { host, bob } = await threePlayers()
      hub.stop()
      host.startWriting()
      host.submit({ label: 'Fox' })
      await flush()
      expect(bob.state.value?.phase).toBe('lobby')
      hub.start()
      await flush()
      expect(bob.state.value).toEqual(host.state.value)
      expect(bob.state.value?.players[0]!.entry?.label).toBe('Fox')
    })
  })

  describe('when the relay is gone', () => {
    const relays = (rooms: Room[]) => rooms.filter((r) => r.isRelay.value)

    it('the next player takes over, and everyone follows', async () => {
      const { bob, chen, tabs } = await threePlayers()
      const screen = openScreen()
      await flush()
      tabs.host.scope.stop() // the creator's laptop dies
      await wait(AWAY_AFTER_MS - 1)
      expect(relays([bob, chen])).toEqual([])
      await wait(1)
      expect(relays([bob, chen])).toEqual([bob])
      for (const s of [bob, chen, screen]) expect(s.state.value?.hostId).toBe(bob.me.value!.id)
      expect(chen.hostAlive.value).toBe(true)
      expect(screen.relayChanged.value).toBe(true)
      // The old relay counts as away, so it can be skipped or removed by the usual rules.
      expect(awayNames(chen)).toEqual(['Hana'])
      expect(tabs.bob.storage.getItem(storageKeys.state('ABCDE'))).not.toBeNull()

      chen.startWriting()
      await flush()
      expect(screen.state.value?.phase).toBe('writing')
      await wait()
      expect(screen.relayChanged.value).toBe(false)
    })

    it('the first in seat order who is there takes over, without waiting for the others', async () => {
      const { chen, tabs } = await threePlayers()
      expect(names(chen)).toEqual(['Hana', 'Bob', 'Chen'])
      tabs.host.scope.stop()
      await wait(AWAY_AFTER_MS / 2)
      tabs.bob.scope.stop() // Bob's tab is gone too, but not long enough to be away
      await wait(AWAY_AFTER_MS / 2)
      expect(chen.isRelay.value).toBe(true)
      expect(awayNames(chen)).toEqual(['Hana'])
    })

    it('two relays at the same version settle on one', async () => {
      const { bob, chen, tabs } = await threePlayers()
      const [bobId, chenId] = [bob.me.value!.id, chen.me.value!.id]
      tabs.host.scope.stop()
      await wait()
      // Chen's tab took over as well, at the same moment.
      ;(await stranger()).setState({ ...bob.state.value!, hostId: chenId })
      await flush()
      const winner = [bobId, chenId].sort()[0]
      expect(relays([bob, chen])).toHaveLength(1)
      for (const r of [bob, chen]) expect(r.state.value?.hostId).toBe(winner)
    })

    it('a relay that comes back steps down instead of rolling the room back', async () => {
      const { bob, chen, tabs, hostStorage } = await threePlayers()
      tabs.host.scope.stop()
      await wait()
      chen.startWriting()
      await flush()
      expect(bob.state.value?.phase).toBe('writing')

      const hana = open('ABCDE', hostStorage).room // reloads with the old state
      expect(hana.isRelay.value).toBe(true)
      await flush()
      expect(hana.isRelay.value).toBe(false)
      expect(hana.state.value?.phase).toBe('writing')
      expect(hostStorage.getItem(storageKeys.state('ABCDE'))).toBeNull()
      expect(chen.state.value).toMatchObject({ phase: 'writing', hostId: bob.me.value!.id })
      expect(hana.me.value?.name).toBe('Hana') // still seated
      expect(awayNames(bob)).toEqual([])
    })

    it('spectators never take over', async () => {
      const { host, bob, chen, tabs } = await threePlayers()
      bob.startWriting()
      await flush()
      for (const r of [host, bob, chen]) r.submit({ label: 'x' })
      await flush()
      bob.deal()
      await flush()
      const zed = open('ABCDE').room
      zed.join('Zed')
      await flush()
      expect(zed.me.value?.spectator).toBe(true)
      for (const tab of Object.values(tabs)) tab.scope.stop()
      await wait(5 * AWAY_AFTER_MS)
      expect(zed.isRelay.value).toBe(false)
      expect(zed.hostAlive.value).toBe(false)
    })
  })
})
