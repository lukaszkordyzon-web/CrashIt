/// <reference lib="webworker" />
import { createHandler } from './handler';
import type { WorkerRequest } from './protocol';

const handle = createHandler();
const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const res = handle(ev.data);
  if (res.type === 'result') ctx.postMessage(res, [res.out.buffer]);
  else ctx.postMessage(res);
};
