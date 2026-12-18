import type { OpName, Ops, WorkerEvent } from "./protocol";

/** Typed RPC wrapper around the storage worker. */
export class Storage {
  private worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private seq = 0;
  private pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
  private listeners = new Set<(e: WorkerEvent) => void>();

  constructor() {
    this.worker.onmessage = (e) => {
      const d = e.data;
      if (d.event) {
        this.listeners.forEach((l) => l(d.event));
        return;
      }
      const p = this.pending.get(d.id);
      if (!p) return;
      this.pending.delete(d.id);
      d.ok ? p.res(d.result) : p.rej(new Error(d.error));
    };
  }

  call<K extends OpName>(op: K, ...args: Ops[K]["args"]): Promise<Ops[K]["result"]> {
    const id = ++this.seq;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.worker.postMessage({ id, op, args });
    });
  }

  attach(kind: "recorder" | "player", port: MessagePort) {
    this.worker.postMessage({ attach: kind }, [port]);
  }

  on(fn: (e: WorkerEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Reads a file written by the worker (after it released its handle). */
  async readFile(path: string): Promise<File> {
    await this.call("releaseFile", path);
    const parts = path.split("/");
    const name = parts.pop()!;
    let dir = await navigator.storage.getDirectory();
    for (const p of parts) dir = await dir.getDirectoryHandle(p);
    return (await dir.getFileHandle(name)).getFile();
  }
}
