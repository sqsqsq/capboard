import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { client, CliError, smoke, type Health, type Imported } from './client.ts';
import { VERSION } from '../version.ts';

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof CliError ? error.code : 1;
});

async function readPreferences(): Promise<{ server?: string; user?: string }> {
  try {
    return JSON.parse(await readFile(join(homedir(), '.capboard.json'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new CliError(1, '无法读取用户目录里的 .capboard.json');
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      server: { type: 'string' },
      as: { type: 'string' },
      json: { type: 'boolean' },
      file: { type: 'string' },
      'dry-run': { type: 'boolean' },
      reason: { type: 'string' },
      yes: { type: 'boolean' },
    },
  });
  const [command] = positionals;
  if (positionals.length !== 1 || !['version', 'import', 'selfcheck', 'smoke'].includes(command)) {
    throw new CliError(1, '用法：node capboard.cjs version|import|selfcheck|smoke [--server <地址>] [--as <姓名或工号>] [--json]');
  }
  if (command === 'import' && (!values.file || (!values['dry-run'] && !values.reason?.trim()))) {
    throw new CliError(1, '用法：node capboard.cjs import --file <文件.xlsx> --dry-run 或 --reason <原因> [--yes]');
  }
  const preferences = await readPreferences();
  const server = values.server ?? process.env.CAPBOARD_SERVER ?? preferences.server ?? 'http://127.0.0.1:8360';
  const user = values.as ?? process.env.CAPBOARD_USER ?? preferences.user;
  const connection = client({ server, user });
  const version = await connection.compatible();
  const print = (data: object, message: string) => console.log(values.json ? JSON.stringify(data) : message);
  if (command === 'version') {
    print(version, `CLI ${VERSION}，服务端 ${version.version}（${server}，${version.instance}），兼容`);
    return;
  }
  if (command === 'selfcheck') {
    const health = await connection.get<Health>('/health');
    const pass = health.readable
      && health.writable
      && health.timezone === 'Asia/Shanghai'
      && version.schemaVersion === health.schemaVersion;
    const sameMajor = Number(String(health.nodeVersion).split('.')[0]) === version.nodeMajor;
    const nodeCheck = `Node.js ${health.nodeVersion}${sameMajor ? '，和发布包的大版本一致' : ''}`;
    print(
      health,
      pass
        ? `自检通过：数据库可读写（库结构版本 ${health.schemaVersion}），时区 Asia/Shanghai，${nodeCheck}${health.nodeWarning ? '\n' + health.nodeWarning : ''}`
        : `自检不通过：${health.detail}`
    );
    if (!pass) process.exitCode = 2;
    return;
  }
  if (command === 'smoke') {
    const result = await smoke(connection, version);
    print(result, `${result.instance === '体验' ? '冒烟通过' : '只读冒烟通过'} ${result.passed}/${result.passed}`);
    return;
  }
  const input = await readFile(values.file!).catch(() => { throw new CliError(1, `无法读取文件 ${values.file}`); });
  const preview = await connection.upload(input, basename(values.file!));
  const describe = (value: Imported) => {
    const counts = Object.entries(value.counts)
      .map(([name, counts]) => (counts.unread
        ? `${name}缺少列，未导入`
        : `${name}新增 ${counts.added}、更新 ${counts.updated}、未采用 ${counts.skipped}`))
      .join('；');
    return `${counts}；错误 ${value.errors}，提醒 ${value.warnings}`;
  };
  if (values['dry-run'] || !values.json) print(preview, `只校验：${describe(preview)}`);
  if (values['dry-run']) {
    if (preview.errors) process.exitCode = 2;
    return;
  }
  if (!preview.canConfirm) throw new CliError(2, '导入预览未通过，请先处理问题清单');
  if (!preview.changed && preview.errors) throw new CliError(2, '没有写入任何内容，请先处理问题清单里的错误');
  if (!values.yes) {
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = await prompt.question('确认导入？[y/N] ');
      if (!/^y(es)?$/i.test(answer.trim())) return;
    } finally {
      prompt.close();
    }
  }
  const imported = await connection.upload(input, basename(values.file!), {
    reason: values.reason!.trim(),
    baseVersion: preview.dataVersion
  });
  print(imported, `已导入（第 ${imported.importId} 次导入）：${describe(imported)}`);
}
