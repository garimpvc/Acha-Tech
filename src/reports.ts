import type { DayReport } from './types.ts';
import type { RawConversion, ShopeeClient } from './shopee.ts';
import { localDay } from './time.ts';

export const APP_TAG = 'garimpeipravc';

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

/** Agrupa conversões por dia local. "app" = pedidos atribuídos ao Garimpei pra Você. */
export function aggregate(conversions: RawConversion[], timeZone: string): Record<string, DayReport> {
  const days: Record<string, DayReport> = {};
  for (const c of conversions) {
    const t = n(c.purchaseTime);
    if (!t) continue;
    const day = localDay(new Date(t * 1000), timeZone);
    const d = (days[day] ??= { commission: 0, orders: 0, appCommission: 0, appOrders: 0, pendingCommission: 0, cancelledOrders: 0 });
    const fromApp = (c.utmContent ?? '').toLowerCase().includes(APP_TAG);
    for (const o of c.orders ?? []) {
      const status = (o.orderStatus ?? '').toUpperCase();
      const value = (o.items ?? []).reduce((s, it) => s + n(it.itemTotalCommission), 0);
      if (status === 'CANCELLED') {
        d.cancelledOrders += 1;
        continue;
      }
      d.orders += 1;
      d.commission += value;
      if (status !== 'COMPLETED') d.pendingCommission += value;
      if (fromApp) {
        d.appOrders += 1;
        d.appCommission += value;
      }
    }
  }
  for (const d of Object.values(days)) {
    d.commission = Math.round(d.commission * 100) / 100;
    d.appCommission = Math.round(d.appCommission * 100) / 100;
    d.pendingCommission = Math.round(d.pendingCommission * 100) / 100;
  }
  return days;
}

/** Lê os últimos N dias em blocos de 7 dias. */
export async function fetchReport(client: ShopeeClient, now: Date, daysBack: number, timeZone: string) {
  const end = Math.floor(now.getTime() / 1000);
  const start = end - daysBack * 86_400;
  const all: RawConversion[] = [];
  for (let s = start; s < end; s += 7 * 86_400) {
    all.push(...(await client.conversions(s, Math.min(s + 7 * 86_400, end))));
  }
  return aggregate(all, timeZone);
}

export function summarize(days: Record<string, DayReport>, today: string, last: number): { commission: number; orders: number; appCommission: number; appOrders: number } {
  const keys = Object.keys(days).filter((k) => k <= today).sort().slice(-last);
  return keys.reduce(
    (acc, k) => ({
      commission: acc.commission + days[k].commission,
      orders: acc.orders + days[k].orders,
      appCommission: acc.appCommission + days[k].appCommission,
      appOrders: acc.appOrders + days[k].appOrders,
    }),
    { commission: 0, orders: 0, appCommission: 0, appOrders: 0 },
  );
}
