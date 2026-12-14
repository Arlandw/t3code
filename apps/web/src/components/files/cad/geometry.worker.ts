import { analyze, importParts } from "./parse";
import type { ImportRequest } from "./model";

self.onmessage = async ({ data }: MessageEvent<ImportRequest>) => {
  try {
    const model = analyze(data.name, await importParts(data));
    self.postMessage(model, { transfer: model.parts.map((p) => p.positions.buffer) });
  } catch {
    self.postMessage(null, { transfer: [] });
  }
};
