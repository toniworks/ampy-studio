<script lang="ts">
  import type { Check } from "../lib/caps";
  let { checks }: { checks: Check[] } = $props();
  const icon = { ok: "✓", warn: "!", fail: "✕", info: "i" } as const;
</script>

<ul class="checks">
  {#each checks as c (c.label)}
    <li class={c.status}>
      <span class="dot" aria-hidden="true">{icon[c.status]}</span>
      <span class="label">{c.label}</span>
      <span class="value">{c.value}</span>
      {#if c.hint}<span class="hint">{c.hint}</span>{/if}
    </li>
  {/each}
</ul>

<style>
  .checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.35rem; }
  li { display: grid; grid-template-columns: 1.6rem minmax(9rem, 14rem) 1fr; gap: 0.25rem 0.6rem; align-items: baseline; }
  .dot { display: inline-grid; place-items: center; width: 1.3rem; height: 1.3rem; border-radius: 50%; font-size: 0.75rem; font-weight: 700; color: var(--cream); }
  .ok .dot { background: var(--green); }
  .warn .dot { background: var(--amber); }
  .fail .dot { background: var(--red); }
  .info .dot { background: var(--muted); }
  .label { font-weight: 600; }
  .value { word-break: break-word; font-family: var(--mono); font-size: 0.85rem; }
  .hint { grid-column: 2 / -1; font-size: 0.82rem; color: var(--muted); }
  @media (max-width: 560px) {
    li { grid-template-columns: 1.6rem 1fr; }
    .value, .hint { grid-column: 2; }
  }
</style>
