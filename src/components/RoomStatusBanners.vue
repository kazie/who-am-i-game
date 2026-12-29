<script setup lang="ts">
import type { ConnectionStatus } from '@kazie/event-bridge-client'
import AppIcon from './AppIcon.vue'

/** The one warning worth showing about the room's connection, if any. */
defineProps<{
  connection: ConnectionStatus
  hostAlive: boolean
  /** Whose tab keeps the room running. */
  relayName: string
  closed?: boolean
  /** The room just moved to another player's tab. */
  relayChanged?: boolean
}>()
</script>

<template>
  <!-- Always rendered, so screen readers hear a warning as soon as it shows up. -->
  <div role="status" class="status">
    <p v-if="closed" class="banner warn">
      This room was closed: {{ relayName }} left, and nobody else was around to keep it running.
    </p>
    <p v-else-if="connection !== 'open'" class="banner warn">
      Lost connection to the game server, reconnecting…
    </p>
    <p v-else-if="!hostAlive" class="banner warn">
      {{ relayName }} (the host) seems to be gone, and their tab keeps the room running. Another
      player takes over as host if it doesn't come back soon.
    </p>
    <p v-else-if="relayChanged" class="banner">
      <AppIcon name="relay" /> {{ relayName }} is the host now: their tab keeps the room running.
    </p>
  </div>
</template>

<style scoped>
/* Empty, it takes no space but stays in the accessibility tree (display: none wouldn't). */
.status:empty {
  position: absolute;
}
</style>
