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
    options: {
      config: { type: 'string' },
      'trial-config': { type: 'string' },
      // source-check 用的
      rr: { type: 'string' },
      component: { type: 'string' },
      'component-version': { type: 'string' },
      headers: { type: 'string' },
      user: { type: 'string' },
    },
  });
  const command = positionals[0];
  if (
    positionals.length !== 1
    || !['serve', 'selfcheck', 'test', 'backup', 'reset-demo', 'verify', 'migrate-v1', 'source-check', 'upgrade-check'].includes(command)
  ) {
    console.error('用法：node capboard-server.cjs serve|selfcheck|test|backup|reset-demo|verify|source-check|upgrade-check [--config <文件>]');
    process.exitCode = 1;
    return;
  }
  if (command === 'migrate-v1') throw new Error('2.0.0 不直接迁移第一版的库：请先用 1.2.0 的程序运行 migrate-v1，再升级到 2.0.0');
  const { manualBackup, resetDemo, runEmbeddedTests, selfcheck, serve, sourceCheck, testAll, verify } = await import('./ops/commands.ts');
  const entry = resolve(process.argv[1]);
  if (command === 'test') return process.env.CAPBOARD_TEST_FILE ? runEmbeddedTests() : testAll(entry);
  if (command === 'verify') return verify(entry, values.config, values['trial-config'], runtime.warning);
  const config = readConfig(entry, values.config);
  if (command === 'serve') return serve(config, runtime.warning);
  if (command === 'selfcheck') return selfcheck(config, runtime.warning);
  if (command === 'backup') return manualBackup(config);
  if (command === 'upgrade-check') {
    const { upgradeCheck } = await import('./ops/upgrade.ts');
    process.exitCode = await upgradeCheck(config);
    return;
  }
  if (command === 'source-check') {
    const { rr, component, 'component-version': version, headers, user } = values;
    process.exitCode = await sourceCheck(config, { rr, component, version, headers, user });
    return;
  }
  return resetDemo(config);
}
