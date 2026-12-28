import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  accessSync, constants, closeSync, existsSync, mkdirSync, openSync, readFileSync, statfsSync, unlinkSync, writeFileSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { Server } from 'node:http';
import { embedded, readAsset } from '../../assets.ts';
import { client, smoke } from '../../cli/client.ts';
import { SCHEMA_VERSION } from '../../version.ts';
import { buildInfo } from '../build-info.ts';
import { createClock } from '../clock.ts';
import { readConfig, type Config } from '../config.ts';
import { createApplication } from '../http.ts';
import { accountRules, inspectStore, loadPlugin } from '../providers.ts';
import { checkSource, type CheckInput } from '../source/check.ts';
import { mockSource } from '../source/load.ts';
import { createSourceService } from '../source/service.ts';
import { demoStart, keepDay, makeBase, trialOf } from '../start.ts';
import { SQLiteStore } from '../../data/sqlite-store.ts';
import type { BasePayload } from '../../data/store.ts';
import { createLogger, errorTrace } from './log.ts';

export function claimInstance(config: Config): () => void {
  mkdirSync(config.dataDir, { recursive: true });
  const lock = join(config.dataDir, 'capboard.pid');
  const busy = `请先停止${config.instance}实例的服务`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lock, 'wx');
      try {
        writeFileSync(fd, String(process.pid));
      } finally {
        closeSync(fd);
      }
      return () => {
        try {
          if (readFileSync(lock, 'utf8') === String(process.pid)) unlinkSync(lock);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const pid = Number(readFileSync(lock, 'utf8'));
        if (pid !== process.pid) {
          if (!Number.isSafeInteger(pid) || pid < 1) throw new Error(busy);
          process.kill(pid, 0);
          throw new Error(busy);
        }
      } catch (check) {
        if ((check as NodeJS.ErrnoException).code !== 'ESRCH') throw new Error(busy);
      }
      unlinkSync(lock);
    }
  }
  throw new Error(busy);
}

/** 还没有的目录看它最近的上一级。 */
const existingDir = (dir: string): string => existsSync(dir) || dirname(dir) === dir ? dir : existingDir(dirname(dir));

/** 数据目录和 backups/ 能写；只检查不建（D-182）。 */
function beforeOpen(config: Config): void {
  for (const dir of [config.dataDir, join(config.dataDir, 'backups')]) accessSync(existingDir(dir), constants.W_OK);
}

async function checkedStore(config: Config, nodeWarning?: string) {
  // 第一行是程序版本，和 /version 是同一个（10.7 节，D-169 ②）；构建时间写成北京时间，那边是 UTC
  const { version, builtAt } = buildInfo, built = builtAt && new Date(Date.parse(builtAt) + 8 * 3600_000).toISOString();
  console.log(`capboard ${version}${built ? `，构建于 ${built.slice(0, 16).replace('T', ' ')}` : ''}`);
  const clock = createClock(config.fixedToday);
  const plugin = config.plugin && loadPlugin(config.plugin, createLogger(config.dataDir, clock, config.retentionDays));
  const rules = accountRules(config, plugin || undefined);
  if (plugin) {
    const { file, apiVersion, identity, notify } = plugin.info;
    console.log(`服务端插件：${file}，契约版本 ${apiVersion}，身份：${identity ? '有' : '无'}，通知：${notify ? '有' : '无'}`);
    if (rules) console.log(`管理员（admins）：${rules.admins.length} 个`);
    const { source } = plugin.info;
    if (source?.error) throw new Error(`只读来源不可用：${source.error}`);
    if (source) console.log(`只读来源：${source.name}，${source.able.length} 项能力`);
  } else console.log('服务端插件：未配置');
  beforeOpen(config);
  // 只检查，不建库、不升级（10.4 节，D-182）
  const opened = inspectStore(config.db, clock);
  const store = opened?.store;
  try {
    if (!opened) console.log('尚无正式库，首次启动时创建');
    else {
      if (opened.version < SCHEMA_VERSION) console.log(`库结构版本 ${opened.version}，启动时会升到 ${SCHEMA_VERSION}，升级前自动备份`);
      const health = await opened.store.health();
      if (!health.writable || !health.readable || health.schemaVersion !== opened.version) throw new Error(health.detail);
      const entries = await opened.store.listEntries();
      // 体验实例重来过的，从起点那条接着排
      const first = (entries[0]?.payload as BasePayload | undefined)?.scene ? entries[0].seq : 1;
      if (entries.some((entry, index) => entry.seq !== index + first)) throw new Error('录入记录的 seq 不连续，请核对数据库和备份');
    }
    const realBeijing = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', dateStyle: 'short' }).format(new Date());
    if (realBeijing !== createClock().today()) throw new Error('北京时间核对失败');
    const space = statfsSync(existingDir(config.dataDir));
    if (space.bavail * space.bsize <= 0) throw new Error('数据目录所在磁盘空间已用尽');
    const calendarEnd = Date.parse(`${config.calendar.range.to}T00:00:00Z`);
    const today = Date.parse(`${createClock(config.fixedToday).today()}T00:00:00Z`);
    if (calendarEnd - today < 90 * 86400000) console.warn(`日历可用范围到 ${config.calendar.range.to}，不到 90 天`);
    const database = opened ? `数据库可读写（库结构版本 ${opened.version}），` : '';
    console.log(`自检通过：${database}时区 Asia/Shanghai，Node.js ${process.versions.node}${nodeWarning ? '' : '，和发布包的大版本一致'}`);
    if (nodeWarning) console.warn(nodeWarning);
    return store;
  } catch (error) {
    store?.close();
    throw error;
  }
}

export async function selfcheck(config: Config, nodeWarning?: string) {
  (await checkedStore(config, nodeWarning))?.close();
}

/** 手动备份：只读打开，不建库、不升级；库结构 2 的照原样备份（2026-12-17 架构师定）。 */
export async function manualBackup(config: Config) {
  const opened = SQLiteStore.inspect(config.db, createClock(config.fixedToday));
  if (!opened) throw new Error('尚无正式库');
  try {
    console.log(`已备份：${await opened.store.backup(join(config.dataDir, 'backups'))}`);
  } finally {
    opened.store.close();
  }
}

export async function resetDemo(config: Config) {
  if (config.instance !== '体验' || !config.demo) throw new Error('reset-demo 只能用于配置了 demo 的体验实例');
  const unlock = claimInstance(config);
  try {
    const clock = createClock(config.fixedToday);
    const store = await SQLiteStore.open(config.db, clock);
    try {
      console.log(`已备份：${await store.backup(join(config.dataDir, 'backups'))}`);
      await store.reset(await demoStart(clock));
      console.log('已恢复演示数据');
    } finally {
      store.close();
    }
  } finally {
    unlock();
  }
}

function addressOf(server: Server): string {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('服务没有监听地址');
  const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  return `http://${host}:${address.port}`;
}

export async function serve(config: Config, nodeWarning?: string) {
  const unlock = claimInstance(config);
  const clock = createClock(config.fixedToday);
  let store: SQLiteStore | undefined;
  try {
    const log = createLogger(config.dataDir, clock, config.retentionDays);
    let plugin: ReturnType<typeof loadPlugin>;
    let rules: ReturnType<typeof accountRules>;
    try {
      plugin = loadPlugin(config.plugin, log);
      rules = accountRules(config, plugin);
      store = await SQLiteStore.open(config.db, clock, { base: makeBase(config, clock) });
    } catch (error) {
      log('startup-error', { message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
    if (store.upgrade) {
      const message = `已升级库结构 ${store.upgrade.from} → ${SCHEMA_VERSION}，升级前的备份：${store.upgrade.backup}`;
      log('schema-upgrade', { from: store.upgrade.from, to: SCHEMA_VERSION, backup: store.upgrade.backup, message });
      console.log(message);
      console.log(`核对单：运行 node ${basename(process.argv[1])} upgrade-check --config ${config.file}`);
    }
    // 只有刚建的空起点一条记录：没人用过，放演示数据
    if (config.demo && await store.currentVersion() === 1) await store.reset(await demoStart(clock));
    // 正式实例的今天只能是真实日期，不跟着库走
    const scene = config.instance === '体验' ? await keepDay(store, clock) : undefined;
    const trial = config.scenes ? await trialOf(store, clock, join(config.dataDir, 'backups')) : undefined;
    // 体验实例不能配插件，用自带的模拟来源
    const { source, info } = config.demo ? mockSource({ log }) : { source: plugin?.source, info: plugin?.info.source };
    if (info?.error) console.warn(`只读来源不可用：${info.error}。其余功能照常`);
    const server = createApplication({
      store, clock, trial,
      calendar: config.calendar,
      instance: config.instance,
      identity: plugin?.identity,
      accounts: rules,
      plugin: plugin?.info,
      notify: plugin?.notify,
      source: createSourceService({ source, info, log, now: clock.now, today: clock.today }),
      limits: { freeSoonWorkdays: config.freeSoonWorkdays, overload: config.overload },
      logError: (requestId, error) => log('error', { requestId, error: errorTrace(error) }),
      log,
    });
    await server.today();
    server.listen(config.port, config.host);
    await once(server, 'listening');
    // 换日的事平时有人用就做了；没人用的夜里也要做，不然提醒要等第一个人打开
    const schedule = setInterval(
      () => void server.today().catch((error: unknown) => log('daily-error', { message: String(error) })),
      30_000
    );
    server.once('close', () => {
      clearInterval(schedule);
      void Promise.resolve().then(() => store!.close()).finally(unlock).catch((error: unknown) => {
        console.error(error);
        process.exitCode = 2;
      });
    });
    const stop = () => server.close();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    log('startup', {
      address: addressOf(server),
      instance: config.instance,
      nodeVersion: process.versions.node,
      timezone: 'Asia/Shanghai',
      schemaVersion: SCHEMA_VERSION,
      version: buildInfo.version,
      message: 'node:sqlite 为实验特性，启动警告是预期的',
      nodeWarning,
      plugin: plugin?.info,
      admins: rules?.admins.length,
    });
    if (nodeWarning) console.warn(nodeWarning);
    console.log(`已启动：${config.instance} ${addressOf(server)}`);
    if (scene) console.log(`数据是演示场景“${scene.name}”，今天按 ${scene.today} 算`);
  } catch (error) {
    try {
      store?.close();
    } finally {
      unlock();
    }
    throw error;
  }
}

/** 测试都跑完以后，最多再等这么久；进程还没自己退出（有测试漏关了句柄），就按结果主动退出。 */
const testExitGraceMs = 10_000;

/**
 * 发布包里的自动化测试：一个文件一个进程，几个一起跑，和开发时的 node --test 一样。
 * 都在一个进程里跑的话，几份测试会改到同一份演示数据，跑完也要两分钟以上。
 */
export async function testAll(entry: string): Promise<void> {
  const { files, source }: { files: string[]; source: number } = JSON.parse(readAsset('testFiles').toString('utf8'));
  const failed: string[] = [];
  console.log(`共 ${files.length} 份，另有 ${source} 份需要源码的测试只在开发时跑`);
  const waiting = [...files];
  const one = async (file: string) => {
    // ipc 只用来知道这边还在不在：发布验证超时把这边停了，子进程跟着退
    const child = spawn(process.execPath, [...process.execArgv, entry, 'test'], {
      // NODE_TEST_CONTEXT 去掉：在 node --test 里跑 verify 时会带进来，输出就成了给测试程序读的二进制
      env: { ...process.env, CAPBOARD_TEST_FILE: file, NODE_TEST_CONTEXT: undefined }, stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });
    const output: Buffer[] = [];
    for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (chunk: Buffer) => output.push(chunk));
    const [code, signal] = await once(child, 'close');
    // 1 是有测试没过；别的是进程自己崩了，写出代码才查得清
    if (code !== 0) failed.push(code === 1 ? file : `${file}（进程异常退出，代码 ${code ?? signal}）`);
    process.stdout.write(`\n${file}\n${Buffer.concat(output).toString('utf8')}`);
  };
  // 留一个核给别的程序；再多也不超过 8 个，免得把机器占满
  await Promise.all(Array.from({ length: Math.min(8, Math.max(1, availableParallelism() - 1)) }, async () => {
    for (let file = waiting.shift(); file; file = waiting.shift()) await one(file);
  }));
  console.log(failed.length ? `自动化测试有 ${failed.length} 个文件没通过：${failed.sort().join('、')}` : `自动化测试全部通过，共 ${files.length} 个文件`);
  if (failed.length) process.exitCode = 1;
}

export function runEmbeddedTests(script = readAsset('tests').toString('utf8'), graceMs = testExitGraceMs) {
  process.once('disconnect', () => process.exit(1));
  process.channel?.unref();
  // 一个文件里的测试在同一个进程里跑：只要一条测试漏关了服务、连接、定时器或子进程，进程就不会自己退出，
  // node:test 的汇总和退出码也出不来（它等 beforeExit）。所以自己数失败，跑完以后到点按结果退出。
  // 只在 test 子命令里才载入 node:test，serve 等别的子命令不碰它
  const { after, afterEach } = process.getBuiltinModule('node:test');
  // 主动退出时 node:test 的失败汇总也出不来，原因自己留着打
  const failures: string[] = [];
  // TestContext 的 passed、error 是 Node 20.12 起有的，@types/node 22 还没写进类型
  afterEach((t) => {
    const { name, passed, error } = t as { name: string; passed?: boolean; error?: unknown };
    if (passed === false) failures.push(`✖ ${name}\n${errorTrace(error)}`);
  });
  after(() => {
    setTimeout(() => {
      const left = process.getActiveResourcesInfo().filter((kind) => kind !== 'TTYWrap');
      if (failures.length) console.error(failures.join('\n\n'));
      console.error(`自动化测试跑完了，${failures.length ? `${failures.length} 条没通过` : '全部通过'}；进程里还有没关的句柄（${left.join('、') || '无'}），主动退出`);
      process.exit(failures.length ? 1 : 0);
    }, graceMs).unref();
  });
  const requires = createRequire(resolve(process.argv[1]));
  Function('require', 'CAPBOARD_EMBEDDED_ASSETS', script)(requires, embedded);
}

/** verify 第 1 步自动化测试的上限：平时单独跑 40 秒左右，机器忙时一两分钟，留足余量。 */
const testTimeoutMs = 10 * 60_000;

export async function verify(entry: string, explicit?: string, trialFile?: string, nodeWarning?: string, timeoutMs = testTimeoutMs) {
  const configFile = resolve(explicit ?? join(entry, '..', 'capboard.config.json'));
  const preflight = existsSync(configFile) ? readConfig(entry, configFile) : undefined;
  if (preflight) inspectStore(preflight.db, createClock())?.store.close();
  console.log('1/4 运行自动化测试');
  const tested = spawnSync(process.execPath, [entry, 'test'], { stdio: 'inherit', timeout: timeoutMs });
  if ((tested.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
    throw new Error(`自动化测试超过 ${Math.round(timeoutMs / 60_000 * 10) / 10} 分钟没结束，发布验证停止`);
  }
  if (tested.status !== 0) throw new Error('自动化测试未通过，发布验证停止');
  const config = preflight ?? readConfig(entry, explicit);
  console.log('2/4 正式配置自检');
  const store = await checkedStore(config, nodeWarning);
  try {
    const trialConfig = readConfig(entry, trialFile ?? join(config.file, '..', 'local-trial.json'));
    if (trialConfig.instance !== '体验') throw new Error('发布验证的体验配置必须指定 instance 为体验');
    console.log('3/4 启动临时体验实例');
    const clock = createClock('2027-03-04');
    const trialStore = await SQLiteStore.open(':memory:', clock);
    let trialServer: Server | undefined;
    try {
      await trialStore.reset(await demoStart(clock));
      trialServer = createApplication({ store: trialStore, clock, calendar: trialConfig.calendar, instance: '体验' });
      trialServer.listen(trialConfig.port, trialConfig.host);
      await once(trialServer, 'listening');
      console.log('4/4 连通检查');
      const connection = client({ server: addressOf(trialServer), user: '开发经理甲' });
      await smoke(connection, await connection.compatible());
    } finally {
      if (trialServer?.listening) {
        const closed = once(trialServer, 'close');
        trialServer.close();
        trialServer.closeAllConnections();
        await closed;
      }
      trialStore.close();
    }
    // 正式库还没有的不备份（10.5 节）
    if (store) console.log(`可以更新正式实例。已备份 ${await store.backup(join(config.dataDir, 'backups'))}`);
    else console.log('可以更新正式实例');
  } finally {
    store?.close();
  }
}

/** 试一试插件里的只读来源，不用起服务；返回值就是退出码。 */
export async function sourceCheck(config: Config, { headers, ...input }: Omit<CheckInput, 'headers'> & { headers?: string }): Promise<
  number
> {
  const plugin = loadPlugin(config.plugin, () => {});
  return checkSource(plugin?.source, plugin?.info.source, {
    ...input,
    ...headers ? { headers: JSON.parse(readFileSync(headers, 'utf8')) } : {}
  });
}
