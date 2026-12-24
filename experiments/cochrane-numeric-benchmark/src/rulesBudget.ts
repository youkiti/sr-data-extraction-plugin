import { setTimeout as sleep } from 'node:timers/promises';
import { guardCostUsd } from './cost';
import { modelId } from './openrouter';

export const reservation = (chars: number) => guardCostUsd(modelId, Math.ceil(chars / 3), 65536);

export class Budget {
  reserved = 0;
  stopped = false;
  constructor(readonly limitUsd: number, public spent: number) {}
  reserve(estimate: number) {
    if (this.stopped || this.spent + this.reserved + estimate > this.limitUsd) {
      this.stopped = true;
      return false;
    }
    this.reserved += estimate;
    return true;
  }
  settle(estimate: number, actual: number) {
    this.reserved = Math.max(0, this.reserved - estimate);
    this.spent += actual;
    if (this.spent > this.limitUsd) this.stopped = true;
  }
}

export const congested = (status: number | null) => status === 429 || (status !== null && status >= 500 && status < 600);

export class Pacer {
  limit: number;
  private active = 0;
  private until = 0;
  private successes = 0;
  private failures = 0;
  private waiting: (() => void)[] = [];
  constructor(private max: number, private now = Date.now, private wait: (ms: number) => Promise<void> = sleep) {
    this.limit = max;
  }
  async acquire() {
    for (;;) {
      const delay = this.until - this.now();
      if (delay > 0) await this.wait(delay);
      else if (this.active >= this.limit) await new Promise<void>(resolve => this.waiting.push(resolve));
      else { this.active++; return; }
    }
  }
  release(result: { ok: boolean; status: number | null; retryAfterMs?: number | null } | null) {
    this.active--;
    if (result?.ok) {
      this.failures = 0;
      if (++this.successes === 20) {
        this.limit = Math.min(this.max, this.limit + 1);
        this.successes = 0;
      }
    } else if (result) {
      this.successes = 0;
      if (congested(result.status)) {
        const now = this.now();
        if (now >= this.until) this.limit = Math.max(1, Math.floor(this.limit / 2));
        const delay = Math.max(result.retryAfterMs ?? 0, 5000 * 2 ** this.failures++);
        this.until = Math.max(this.until, now + Math.min(120000, delay));
      }
    }
    for (const wake of this.waiting.splice(0)) wake();
  }
}
