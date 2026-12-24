import assert from 'node:assert/strict';
import test from 'node:test';
import { Budget, Pacer, reservation } from './rulesBudget';

test('通信中も予約を含め、一度停止したら精算後も再開しない', () => {
  const b = new Budget(10, 2);
  assert.ok(b.reserve(5));
  assert.ok(b.reserve(3));
  assert.equal(b.reserved, 8);
  assert.ok(!b.reserve(1));
  b.settle(5, 1);
  assert.equal(b.spent, 3);
  assert.equal(b.reserved, 3);
  assert.ok(b.stopped && !b.reserve(1));
  assert.equal(reservation('venice', 4), (2 * 0.04 + 65536 * 0.30) / 1e6);
  assert.equal(reservation('modal', 4), (2 * 0.06 + 65536 * 0.36) / 1e6);
  assert.equal(reservation('deepinfra', 4), (2 * 0.098 + 65536 * 0.294) / 1e6);
});

test('共通休止中は一度だけ半減し連続成功で回復する', async () => {
  let time = 0;
  const p = new Pacer(8, () => time, async ms => { time += ms; });
  await p.acquire();
  await p.acquire();
  p.release({ ok: false, status: 429, retryAfterMs: 15000 });
  p.release({ ok: false, status: 503 });
  assert.equal(p.limit, 4);
  for (let i = 0; i < 20; i++) {
    await p.acquire();
    p.release({ ok: true, status: null });
  }
  assert.equal(time, 15000);
  assert.equal(p.limit, 5);
});
