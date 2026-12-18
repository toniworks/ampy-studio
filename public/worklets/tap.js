// Ampy tap: measures every incoming channel and, while recording, forwards raw PCM to the main thread.
// channelCountMode "max" on the node means inputs[0].length is the real channel count of the source.
class AmpyTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.chunkFrames = 8192;
    this.chunk = null;
    this.pos = 0;
    this.resetMeter();
    // PCM goes to `sink` (the storage worker) when connected, else to the node's own port.
    this.sink = null;
    this.port.onmessage = (e) => {
      if (e.data.cmd === "sink") this.sink = e.data.port;
      if (e.data.cmd === "rec") {
        if (!e.data.on && this.recording) this.flush(true);
        this.recording = e.data.on;
        this.chunk = null;
        this.pos = 0;
      }
    };
  }

  resetMeter() {
    this.frames = 0;
    this.peak = [];
    this.sumSq = [];
    this.absL = 0;
    this.absDiff = 0;
  }

  flush(final) {
    if (this.chunk && this.pos > 0) {
      const out = this.chunk.map((c) => c.slice(0, this.pos));
      (this.sink || this.port).postMessage({ type: "pcm", channels: out }, out.map((c) => c.buffer));
    }
    this.chunk = null;
    this.pos = 0;
    if (final) (this.sink || this.port).postMessage({ type: "recdone" });
  }

  process(inputs) {
    const input = inputs[0];
    const n = input.length;
    if (n === 0) return true;
    const len = input[0].length;

    for (let c = 0; c < n; c++) {
      const d = input[c];
      let pk = this.peak[c] || 0;
      let sq = this.sumSq[c] || 0;
      for (let i = 0; i < len; i++) {
        const v = d[i];
        const a = v < 0 ? -v : v;
        if (a > pk) pk = a;
        sq += v * v;
      }
      this.peak[c] = pk;
      this.sumSq[c] = sq;
    }
    if (n >= 2) {
      const l = input[0], r = input[1];
      for (let i = 0; i < len; i++) {
        const a = l[i] < 0 ? -l[i] : l[i];
        const d = l[i] - r[i];
        this.absL += a;
        this.absDiff += d < 0 ? -d : d;
      }
    }
    this.frames += len;
    if (this.frames >= sampleRate / 30) {
      this.port.postMessage({
        type: "meter",
        channels: n,
        peak: this.peak.slice(0, n),
        rms: this.sumSq.slice(0, n).map((s) => Math.sqrt(s / this.frames)),
        diffRatio: n >= 2 ? this.absDiff / (this.absL + 1e-12) : null,
      });
      this.resetMeter();
    }

    if (this.recording) {
      let off = 0;
      while (off < len) {
        if (!this.chunk) {
          this.chunk = Array.from({ length: n }, () => new Float32Array(this.chunkFrames));
          this.pos = 0;
        }
        const take = Math.min(len - off, this.chunkFrames - this.pos);
        for (let c = 0; c < n; c++) this.chunk[c].set(input[c].subarray(off, off + take), this.pos);
        this.pos += take;
        off += take;
        if (this.pos === this.chunkFrames) this.flush(false);
      }
    }
    return true;
  }
}
registerProcessor("ampy-tap", AmpyTap);
