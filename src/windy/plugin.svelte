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

<div bind:this={host}></div>
