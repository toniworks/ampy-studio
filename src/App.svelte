<script lang="ts">
  import ProjectList from "./routes/ProjectList.svelte";
  import Editor from "./routes/Editor.svelte";
  import DeviceCheck from "./routes/DeviceCheck.svelte";

  let hash = $state(location.hash);
  $effect(() => {
    const on = () => (hash = location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  });
  const route = $derived.by(() => {
    const m = hash.match(/^#\/p\/([\w-]+)/);
    if (m) return { name: "editor" as const, id: m[1] };
    if (hash.startsWith("#/check")) return { name: "check" as const };
    return { name: "list" as const };
  });
</script>

{#if route.name === "editor"}
  {#key route.id}<Editor id={route.id} />{/key}
{:else if route.name === "check"}
  <DeviceCheck />
{:else}
  <ProjectList />
{/if}
