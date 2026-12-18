<script lang="ts">
  import { go, storage } from "../lib/app";
  import { fmtDate } from "../lib/format";
  import { newProject, type ProjectSummary } from "../lib/project/types";

  let projects = $state<ProjectSummary[]>([]);
  let loading = $state(true);
  let error = $state("");
  let newName = $state("");
  let renaming = $state<string | null>(null);
  let renameValue = $state("");

  const supported = typeof navigator.storage?.getDirectory === "function";

  async function load() {
    loading = true;
    try {
      projects = await storage.call("listProjects");
    } catch (e) {
      error = `Projekte konnten nicht geladen werden: ${(e as Error).message}`;
    } finally {
      loading = false;
    }
  }
  if (supported) load();

  const defaultName = () => `Folge vom ${new Date().toLocaleDateString("de-DE")}`;

  async function create(e: Event) {
    e.preventDefault();
    const p = newProject(newName.trim() || defaultName(), 48000);
    await storage.call("saveProject", p);
    go(`#/p/${p.id}`);
  }

  async function rename(id: string) {
    const name = renameValue.trim();
    renaming = null;
    if (!name) return;
    const { project } = await storage.call("loadProject", id);
    await storage.call("saveProject", { ...project, name, modified: new Date().toISOString() });
    load();
  }

  async function remove(p: ProjectSummary) {
    if (!confirm(`„${p.name}“ mit allen Aufnahmen endgültig löschen?`)) return;
    await storage.call("deleteProject", p.id);
    load();
  }

  const dur = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
</script>

<header>
  <img src="./icons/icon.svg" alt="" width="56" height="56" />
  <div>
    <h1>Ampy Studio</h1>
    <p class="sub">Deine Podcast-Projekte</p>
  </div>
</header>

<main>
  {#if !supported}
    <p class="error">Dieser Browser kann keine Dateien lokal speichern (OPFS fehlt). Bitte Safari, Chrome oder Edge in aktueller Version nutzen.</p>
  {:else}
    <form class="new" onsubmit={create}>
      <input bind:value={newName} placeholder={defaultName()} aria-label="Name des neuen Projekts" />
      <button class="primary" type="submit">+ Neues Projekt</button>
    </form>

    {#if error}<p class="error">{error}</p>{/if}

    {#if loading}
      <p class="muted">Lade …</p>
    {:else if projects.length === 0}
      <p class="empty">Noch keine Projekte. Leg oben dein erstes an!</p>
    {:else}
      <ul class="list">
        {#each projects as p (p.id)}
          <li>
            {#if renaming === p.id}
              <form class="rename" onsubmit={(e) => { e.preventDefault(); rename(p.id); }}>
                <!-- svelte-ignore a11y_autofocus -->
                <input bind:value={renameValue} autofocus aria-label="Neuer Name" />
                <button class="primary" type="submit">OK</button>
                <button type="button" onclick={() => (renaming = null)}>Abbrechen</button>
              </form>
            {:else}
              <a class="open" href="#/p/{p.id}">
                <span class="name">{p.name}</span>
                <span class="meta">{dur(p.durationSec)} · {fmtDate(p.modified)}</span>
              </a>
              <div class="actions">
                <button onclick={() => { renaming = p.id; renameValue = p.name; }}>Umbenennen</button>
                <button class="danger" onclick={() => remove(p)}>Löschen</button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
  <p class="foot"><a href="#/check">Geräte-Check</a> · Ampy Studio · Open Source (GPLv3)</p>
</main>

<style>
  header { display: flex; gap: 0.9rem; align-items: center; padding: 1.2rem 1rem 0.6rem; max-width: 52rem; margin: 0 auto; }
  h1 { font-family: var(--display); font-size: 2.2rem; margin: 0; color: var(--orange); text-shadow: 2px 2px 0 var(--brown); }
  .sub { margin: 0; color: var(--muted); font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; font-size: 0.8rem; }
  main { max-width: 52rem; margin: 0 auto; padding: 0 1rem 2rem; display: grid; gap: 1rem; }
  .new, .rename { display: flex; gap: 0.6rem; flex-wrap: wrap; }
  input { flex: 1; min-width: 12rem; font: inherit; padding: 0.55rem 0.8rem; border: 2px solid var(--brown); border-radius: 0.7rem; background: var(--panel); min-height: 2.75rem; box-sizing: border-box; }
  .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.7rem; }
  li { background: var(--panel); border: 2px solid var(--brown); border-radius: 1rem; box-shadow: 4px 4px 0 var(--brown); padding: 0.8rem 1rem; display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; justify-content: space-between; }
  .open { display: grid; text-decoration: none; color: inherit; flex: 1; min-width: 12rem; padding: 0.3rem 0; }
  .name { font-weight: 700; font-size: 1.15rem; color: var(--ink); }
  .meta { color: var(--muted); font-size: 0.9rem; }
  .actions { display: flex; gap: 0.5rem; }
  .danger { color: var(--red); }
  .empty, .muted { color: var(--muted); text-align: center; padding: 2rem 0; margin: 0; }
  .error { margin: 0; padding: 0.6rem 0.9rem; border-radius: 0.6rem; background: var(--red); color: var(--cream); }
  .foot { text-align: center; color: var(--muted); font-size: 0.85rem; }
</style>
