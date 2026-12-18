// Ampy player: plays mixed blocks streamed from the storage worker and reports the timeline position.
class AmpyPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.worker = null;
    this.reset(0);
    this.port.onmessage = (e) => {
      if (e.data.cmd === "worker") {
        this.worker = e.data.port;
        this.worker.onmessage = (m) => this.onWorker(m.data);
      }
    };
  }

  reset(gen) {
    this.gen = gen;
    this.queue = [];
    this.cur = null;
    this.off = 0;
    this.ended = false;
    this.endReported = false;
    this.frame = -1;
    this.sinceReport = 0;
  }

  onWorker(d) {
    if (d.type === "reset") return this.reset(d.gen);
    if (d.gen !== this.gen) return;
    if (d.type === "block") this.queue.push(d);
    else if (d.type === "end") this.ended = true;
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const L = out[0];
    const R = out[1] || null;
    const n = L.length;
    let i = 0;
    while (i < n) {
      if (!this.cur) {
        this.cur = this.queue.shift() || null;
        this.off = 0;
        if (!this.cur) break;
      }
      const take = Math.min(n - i, this.cur.L.length - this.off);
      L.set(this.cur.L.subarray(this.off, this.off + take), i);
      if (R) R.set(this.cur.R.subarray(this.off, this.off + take), i);
      this.off += take;
      i += take;
      this.frame = this.cur.start + this.off;
      if (this.off >= this.cur.L.length) {
        this.worker && this.worker.postMessage({ type: "consumed", gen: this.gen });
        this.cur = null;
      }
    }
    if (this.frame >= 0) {
      this.sinceReport += n;
      if (this.sinceReport >= sampleRate / 30) {
        this.sinceReport = 0;
        this.port.postMessage({ type: "pos", gen: this.gen, frame: this.frame });
      }
      if (i < n && this.ended && !this.cur && this.queue.length === 0 && !this.endReported) {
        this.endReported = true;
        this.port.postMessage({ type: "ended", gen: this.gen, frame: this.frame });
      }
    }
    return true;
  }
}
registerProcessor("ampy-player", AmpyPlayer);
