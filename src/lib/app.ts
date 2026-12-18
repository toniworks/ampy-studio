// App-wide singletons.
import { AudioEngine } from "./audio/engine";
import { Storage } from "./storage/client";

export const storage = new Storage();
export const engine = new AudioEngine(storage);

export const go = (hash: string) => {
  location.hash = hash;
};
