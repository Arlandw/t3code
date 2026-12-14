import { readBoundedDocument } from "../readBoundedDocument";
import { maxBytes } from "./model";
import type { ImportRequest, Model } from "./model";

export function parseModel(request: ImportRequest, signal: AbortSignal) {
  return new Promise<Model | null>((resolve) => {
    if (signal.aborted) return resolve(null);
    const worker = new Worker(new URL("./geometry.worker.ts", import.meta.url), { type: "module" });
    const finish = (value: Model | null) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
      resolve(value);
    };
    const cancel = () => finish(null);
    const timeout = setTimeout(cancel, 60_000);
    signal.addEventListener("abort", cancel);
    worker.onerror = cancel;
    worker.onmessage = (event) => finish(event.data);
    worker.postMessage(request, [request.bytes]);
  });
}

export async function loadModel(src: string, name: string, sizeBytes: number, signal: AbortSignal) {
  const bytes = await readBoundedDocument(
    src,
    AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    maxBytes,
    { sizeBytes, cache: "no-store" },
  );
  return parseModel({ name, bytes }, signal);
}
