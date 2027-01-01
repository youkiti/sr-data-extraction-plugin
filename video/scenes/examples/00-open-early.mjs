import { hoverSlow } from '../lib/gestures.mjs';

export default {
  id: '00',
  slug: 'open-early',
  title: '途中で開いて相談する',
  narration: null,

  async run(ctx) {
    const { page } = ctx;
    const visible = { state: 'visible', timeout: 15000 };
    async function pointAt(target, holdMs) {
      await target.waitFor(visible);
      await target.scrollIntoViewIfNeeded();
      await hoverSlow(page, target, { durationMs: 900 });
      // hoverSlow が移動できなかった場合も、対象を指せないまま収録を進めない。
      await target.hover();
      await ctx.sleep(holdMs);
    }

    await ctx.openExtensionPage('app/app.html?demoState=open-early#/adjudicate');
    const open = page.locator('#adjudicate-list tr', { hasText: 'Moreau 2026' })
      .locator('.adjudicate__open-early');
    await open.waitFor(visible);
    await open.scrollIntoViewIfNeeded();
    await ctx.sleep(2500);
    await pointAt(open, 1500);
    await open.click();

    const dialog = page.locator('#open-early');
    await dialog.waitFor(visible);
    const counts = dialog.locator('#open-early-body li strong').filter({ hasText: /^\d+$/ });
    await counts.nth(1).waitFor(visible);
    await pointAt(dialog.locator('#open-early-body ul'), 3500);

    const past = dialog.getByLabel('すでに相談した');
    await pointAt(past, 800);
    await past.check();
    const date = dialog.locator('input[type="datetime-local"]');
    await pointAt(date, 1800);
    const now = dialog.getByLabel('今から開く');
    await pointAt(now, 800);
    await now.check();
    await date.waitFor({ state: 'hidden', timeout: 5000 });

    const confirm = dialog.getByRole('button', { name: '開いて記録する' });
    await pointAt(confirm, 1200);
    await confirm.click();
    const working = page.locator('#adjudicate-working');
    await working.waitFor(visible);
    await ctx.sleep(1500);
    await pointAt(working.locator('.adjudicate__cell-row--mismatch', { hasText: /群の\s*N/ }), 2000);
  },
};
