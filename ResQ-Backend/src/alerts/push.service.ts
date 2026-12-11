import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';

export type PushMessage = { to: string; title: string; body: string; data?: Record<string, unknown>; channelId?: string; priority?: 'default' | 'high' };
export type PushResult = { token: string; ok: boolean; id?: string; error?: string };

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
export const isExpoToken = (t: string) => /^Expo(nent)?PushToken\[[^\]]+\]$/.test(t);

/** Splits into the batches the Expo service accepts (max 100 messages per request). */
export function chunk<T>(items: T[], size = 100): T[][] {
  const out: T[][] = []; for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size)); return out;
}

/**
 * NotificationChannel "PushService" from the class diagram, on the free Expo push service.
 * Android delivery goes through Firebase Cloud Messaging, which is free on the Spark plan; the FCM credentials are
 * uploaded once to Expo (see RUN_GUIDE Day 2). No secret is required here; EXPO_ACCESS_TOKEN is optional.
 */
@Injectable()
export class PushService {
  private readonly log = new Logger('Push');
  private readonly cfg: AppConfig['push'];
  constructor(config: ConfigService) { this.cfg = config.getOrThrow<AppConfig>('app').push; }

  get enabled() { return this.cfg.enabled; }

  async send(messages: PushMessage[]): Promise<PushResult[]> {
    const valid = messages.filter((m) => isExpoToken(m.to));
    const results: PushResult[] = messages.filter((m) => !isExpoToken(m.to)).map((m) => ({ token: m.to, ok: false, error: 'NotAnExpoToken' }));
    if (!valid.length) return results;
    if (!this.cfg.enabled) return [...results, ...valid.map((m) => ({ token: m.to, ok: false, error: 'PushDisabled' }))];
    for (const batch of chunk(valid)) {
      try {
        const res = await fetch(EXPO_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(this.cfg.accessToken ? { Authorization: `Bearer ${this.cfg.accessToken}` } : {}) },
          body: JSON.stringify(batch.map((m) => ({ sound: 'default', priority: m.priority ?? 'high', channelId: m.channelId ?? 'alerts', ...m }))),
          signal: AbortSignal.timeout(8000),
        });
        const json: any = await res.json().catch(() => ({}));
        const tickets: any[] = Array.isArray(json?.data) ? json.data : [];
        batch.forEach((m, i) => {
          const t = tickets[i];
          results.push(t?.status === 'ok' ? { token: m.to, ok: true, id: t.id } : { token: m.to, ok: false, error: t?.details?.error ?? t?.message ?? `HTTP ${res.status}` });
        });
      } catch (e: any) {
        this.log.warn(`push batch failed: ${e.message}`);
        batch.forEach((m) => results.push({ token: m.to, ok: false, error: 'NetworkError' }));
      }
    }
    return results;
  }
}
