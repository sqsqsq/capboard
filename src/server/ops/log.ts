import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Clock } from '../clock.ts';

export function errorTrace(error: unknown): string {
  const traces: string[] = [];
  const seen = new Set<Error>();
  while (error instanceof Error && !seen.has(error)) {
    seen.add(error);
    traces.push(error.stack ?? error.message);
    error = error.cause;
  }
  if (error !== undefined && !(error instanceof Error)) traces.push(String(error));
  return traces.join('\n由以下错误引起：\n');
}

export function createLogger(dir: string, clock: Clock, retentionDays: number) {
  const logs = join(dir, 'logs');
  let lastClean = '';
  // 第一次真要写时才建目录：selfcheck、verify 只加载插件不写日志，不留下 logs/（R-31）
  return (event: string, details: Record<string, unknown>) => {
    const at = clock.now();
    const day = at.slice(0, 10).replace(/-/g, '');
    try {
      if (day !== lastClean) {
        mkdirSync(logs, { recursive: true });
        lastClean = day;
        const cutoff = new Date(Date.parse(`${clock.today()}T00:00:00Z`) - retentionDays * 86400000)
          .toISOString().slice(0, 10).replace(/-/g, '');
        for (const name of readdirSync(logs)) {
          const match = /^capboard-(\d{8})\.log$/.exec(name);
          if (match && match[1] < cutoff) unlinkSync(join(logs, name));
        }
      }
      appendFileSync(join(logs, `capboard-${day}.log`), JSON.stringify({ at, event, ...details }) + '\n', 'utf8');
    } catch (error) {
      console.error('日志写入失败', error instanceof Error ? error.message : String(error));
    }
  };
}
