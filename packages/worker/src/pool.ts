import type { Scenario } from '@crashit/physics-core';
import { type Evaluator, OUT_STRIDE } from '@crashit/cem-solver';
import type { WorkerRequest, WorkerResponse } from './protocol';

/** Minimal Worker-like interface (lets tests inject in-process fakes). */
export interface WorkerLike {
  postMessage(msg: WorkerRequest, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerResponse>) => void) | null;
  terminate(): void;
}

/**
 * Pool of evaluation workers implementing the CEM `Evaluator` interface.
 * A batch is split into contiguous chunks (one per worker); results are reassembled in order,
 * so the outcome is identical to a single-threaded evaluation.
 */
export class WorkerPool implements Evaluator {
  private readonly workers: WorkerLike[];
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (o: Float64Array) => void; reject: (e: Error) => void }>();
  private readyCount = 0;
  private readyWaiters: Array<() => void> = [];

  constructor(
    factory: () => WorkerLike,
    size: number,
    private readonly d: number,
  ) {
    this.workers = Array.from({ length: Math.max(1, size) }, () => {
      const w = factory();
      w.onmessage = (ev) => this.onMessage(ev.data);
      return w;
    });
  }

  get size(): number {
    return this.workers.length;
  }

  /** Send the scenario to all workers and wait until they are ready. */
  init(scenario: Scenario, keys: string[]): Promise<void> {
    this.readyCount = 0;
    const p = new Promise<void>((resolve) => this.readyWaiters.push(resolve));
    // Structured clone drops functions/prototypes — scenario is plain JSON anyway.
    for (const w of this.workers) w.postMessage({ type: 'init', scenario, keys });
    return p;
  }

  private onMessage(msg: WorkerResponse): void {
    if (msg.type === 'ready') {
      if (++this.readyCount === this.workers.length) {
        this.readyWaiters.forEach((r) => r());
        this.readyWaiters = [];
      }
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.type === 'result') p.resolve(msg.out);
    else p.reject(new Error(msg.message));
  }

  async evaluate(xs: Float64Array, n: number): Promise<Float64Array> {
    const d = this.d;
    const k = Math.min(this.workers.length, n);
    const chunk = Math.ceil(n / k);
    const jobs: Array<Promise<{ start: number; out: Float64Array }>> = [];
    for (let w = 0; w < k; w++) {
      const start = w * chunk;
      const end = Math.min(n, start + chunk);
      if (end <= start) break;
      const part = xs.slice(start * d, end * d);
      const id = this.nextId++;
      jobs.push(
        new Promise((resolve, reject) => {
          this.pending.set(id, { resolve: (out) => resolve({ start, out }), reject });
          this.workers[w].postMessage({ type: 'eval', id, xs: part, n: end - start }, [part.buffer]);
        }),
      );
    }
    const out = new Float64Array(n * OUT_STRIDE);
    for (const r of await Promise.all(jobs)) out.set(r.out, r.start * OUT_STRIDE);
    return out;
  }

  terminate(): void {
    this.workers.forEach((w) => w.terminate());
    this.pending.forEach((p) => p.reject(new Error('pool terminated')));
    this.pending.clear();
  }
}
