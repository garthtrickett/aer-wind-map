<script>
  import { onMount } from "svelte";
  import { mountAer } from "./controller.ts";

  let host;
  let plugin;
  let location;

  export const onopen = (params) => {
    location = params;
    plugin?.open(location);
  };

  onMount(() => {
    plugin = mountAer(host);
    plugin.open(location);
    return () => plugin.destroy();
  });
</script>

<div class="plugin__mobile-header">AER Surf</div>
<section class="plugin__content" bind:this={host}></section>
