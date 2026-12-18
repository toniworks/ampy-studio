<script lang="ts">
  let { label, peak = 0, rms = 0 }: { label: string; peak?: number; rms?: number } = $props();
  const db = (v: number) => (v > 1e-6 ? 20 * Math.log10(v) : -120);
  // -60 dB .. 0 dB mapped to 0..100 %
  const pct = (v: number) => Math.max(0, Math.min(100, ((db(v) + 60) / 60) * 100));
  let peakHold = $state(0);
  let holdTimer = 0;
  $effect(() => {
    if (peak >= peakHold) {
      peakHold = peak;
      clearTimeout(holdTimer);
      holdTimer = window.setTimeout(() => (peakHold = 0), 1500);
    }
  });
</script>

<div class="meter">
  <span class="name">{label}</span>
  <div class="track" role="meter" aria-label={label} aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.round(db(rms))}>
    <div class="rms" style:width="{pct(rms)}%"></div>
    <div class="peak" style:left="{pct(peakHold)}%"></div>
  </div>
  <span class="db" class:clip={peakHold >= 0.99}>{db(peakHold) <= -120 ? "–∞" : db(peakHold).toFixed(1)} dB</span>
</div>

<style>
  .meter { display: grid; grid-template-columns: 4.5rem 1fr 5.2rem; align-items: center; gap: 0.6rem; }
  .name { font-weight: 700; letter-spacing: 0.04em; }
  .track { position: relative; height: 1.1rem; border-radius: 0.6rem; overflow: hidden;
    background: repeating-linear-gradient(90deg, #3a2a1f 0 6px, #2c1f17 6px 8px); box-shadow: inset 0 2px 4px #0008; }
  .rms { height: 100%; transition: width 60ms linear;
    background: linear-gradient(90deg, var(--green) 0 70%, var(--amber) 85%, var(--red) 100%); background-size: 100cqw 100%; }
  .track { container-type: inline-size; }
  .peak { position: absolute; top: 0; bottom: 0; width: 3px; background: var(--cream); }
  .db { font-family: var(--mono); font-size: 0.85rem; text-align: right; }
  .clip { color: var(--red); font-weight: 700; }
</style>
