<!-- PROTOTYPE (#108). Narration text with its rule links and record links. -->
<script lang="ts">
  import RuleText from '../RuleText.svelte'
  import { linkSegments } from '../ruleLinks'
  import { game } from '../socket.svelte'

  let { text }: { text: string } = $props()
</script>

<RuleText segments={linkSegments(text, game.rules, game.records)} />
