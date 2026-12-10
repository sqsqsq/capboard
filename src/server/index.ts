import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildInfo } from './build-info.ts';
import { readConfig } from './config.ts';
import { checkNodeVersion } from './runtime.ts';

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});

async function main() {
  const runtime = checkNodeVersion(process.versions.node, buildInfo.nodeMajor);
  if (!runtime.ok) throw new Error(runtime.reason);
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { config: { type: 'string' }, 'trial-config': { type: 'string' } },
  });
  const command = positionals[0];
  if (positionals.length !== 1 || !['serve', 'selfcheck', 'test', 'backup', 'reset-demo', 'verify', 'migrate-v1'].includes(command)) {
    console.error('用法：node capboard-server.cjs serve|selfcheck|test|backup|reset-demo|verify|migrate-v1 [--config <文件>]');
    process.exitCode = 1;
    return;
  }
  const { manualBackup, migrate, resetDemo, runEmbeddedTests, selfcheck, serve, verify } = await import('./ops/commands.ts');
  if (command === 'test') return runEmbeddedTests();
  const entry = resolve(process.argv[1]);
  if (command === 'verify') return verify(entry, values.config, values['trial-config'], runtime.warning);
  const config = readConfig(entry, values.config);
  if (command === 'serve') return serve(config, runtime.warning);
  if (command === 'selfcheck') return selfcheck(config, runtime.warning);
  if (command === 'backup') return manualBackup(config);
  if (command === 'migrate-v1') return migrate(config);
  return resetDemo(config);
}
