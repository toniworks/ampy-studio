// Tests the Origin Private File System with a sync access handle (the path a recorder will use).
self.onmessage = async (e: MessageEvent<{ mb: number }>) => {
  const name = "ampy-check.bin";
  try {
    const root = await navigator.storage.getDirectory();
    const fh = await root.getFileHandle(name, { create: true });
    const h = await (fh as any).createSyncAccessHandle();
    const chunk = new Uint8Array(1024 * 1024);
    for (let i = 0; i < chunk.length; i++) chunk[i] = i & 0xff;
    const t0 = performance.now();
    for (let i = 0; i < e.data.mb; i++) h.write(chunk, { at: i * chunk.length });
    h.flush();
    const t1 = performance.now();
    const back = new Uint8Array(chunk.length);
    let ok = true;
    for (let i = 0; i < e.data.mb; i++) {
      h.read(back, { at: i * chunk.length });
      if (back[12345] !== chunk[12345]) ok = false;
    }
    const t2 = performance.now();
    h.close();
    await root.removeEntry(name);
    postMessage({ ok, writeMBs: e.data.mb / ((t1 - t0) / 1000), readMBs: e.data.mb / ((t2 - t1) / 1000) });
  } catch (err) {
    postMessage({ ok: false, error: String(err) });
  }
};
export {};
