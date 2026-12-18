import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  accessSync, constants, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statfsSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { Server } from 'node:http';
import { readAsset } from '../../assets.ts';
import { client, smoke } from '../../cli/client.ts';
import { SCHEMA_VERSION } from '../../version.ts';
import { buildInfo } from '../build-info.ts';
import { createClock } from '../clock.ts';
import { readConfig, type Config } from '../config.ts';
import { dailyTasks } from '../daily-tasks.ts';
import { createApplication } from '../http.ts';
import { accountRules, createNotifier, inspectStore, loadPlugin, openStore } from '../providers.ts';
import { createViewReader } from '../views.ts';
import { demoData } from './demo.ts';
import { SQLiteStore } from '../../data/sqlite-store.ts';
import { migrateV1 } from './migrate-v1.ts';
import { createLogger, errorTrace } from './log.ts';

export function claimInstance(config: Config): () => void {
  mkdirSync(config.dataDir, { recursive: true });
  const lock = join(config.dataDir, 'capboard.pid');
  const busy = `请先停掉${config.instance}实例的服务`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lock, 'wx');
      try { writeFileSync(fd, String(process.pid)); }
      finally { closeSync(fd); }
      return () => {
        try { if (readFileSync(lock, 'utf8') === String(process.pid)) unlinkSync(lock); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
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

export async function migrate(config: Config) {
  const unlock = claimInstance(config);
  try { await migrateV1(config); }
  finally { unlock(); }
}

/** 还没有的目录看它最近的上一级。 */
const existingDir = (dir: string): string => existsSync(dir) || dirname(dir) === dir ? dir : existingDir(dirname(dir));

/** 数据目录和 backups/ 能写；只检查不建（D-182）。 */
function beforeOpen(config: Config): void {
  for (const dir of [config.dataDir, join(config.dataDir, 'backups')]) accessSync(existingDir(dir), constants.W_OK);
}

const dailyDateFile = (config: Config) => join(config.dataDir, 'daily-tasks.date');

async function checkedStore(config: Config, nodeWarning?: string) {
  // 第一行是程序版本，和 /version 一字不差（10.7 节，D-169 ②）
  console.log(buildInfo.builtAt ? `capboard ${buildInfo.version}，构建于 ${buildInfo.builtAt}` : `capboard ${buildInfo.version}`);
  const clock = createClock(config.fixedToday);
  const plugin = config.plugin && loadPlugin(config.plugin, createLogger(config.dataDir, clock, config.retentionDays));
  const rules = accountRules(config, plugin || undefined);
  if (plugin) {
    const { file, apiVersion, identity, notify } = plugin.info;
    console.log(`服务端插件：${file}，契约版本 ${apiVersion}，身份：${identity ? '有' : '无'}，通知：${notify ? '有' : '无'}`);
    if (rules) console.log(`管理员（admins）：${rules.admins.length} 个`);
  } else console.log('服务端插件：未配置');
  beforeOpen(config);
  // 只检查，不建库、不升级（10.4 节，D-182）
  const opened = inspectStore(config.db, clock);
  const store = opened?.store;
  try {
    if (!opened) console.log('正式库还没有，第一次启动时建');
    else {
      if (opened.version < SCHEMA_VERSION) console.log(`库结构版本 ${opened.version}，启动时会升到 ${SCHEMA_VERSION}，升级前自动备份`);
      const health = await opened.store.health();
      if (!health.writable || !health.readable || health.schemaVersion !== opened.version) throw new Error(health.detail);
      const entries = await opened.store.listEntries();
      if (entries.some((entry, index) => entry.seq !== index + 1)) throw new Error('录入记录的 seq 不连续，请核对数据库和备份');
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
  if (!opened) throw new Error('正式库还没有');
  try { console.log(await opened.store.backup(join(config.dataDir, 'backups'))); }
  finally { opened.store.close(); }
}

export async function resetDemo(config: Config) {
  if (config.instance !== '体验' || !config.demo) throw new Error('reset-demo 只能用于配置了 demo 的体验实例');
  const unlock = claimInstance(config);
  try {
    const { entries, batch, supplement } = await demoData(config.calendar, config.roleLevels);
    const store = await openStore(config.db, createClock(config.fixedToday), false, config.roleLevels);
    try {
      console.log(await store.backup(join(config.dataDir, 'backups')));
      await store.resetDemo(entries, batch, supplement);
      rmSync(dailyDateFile(config), { force: true });
      console.log('已重新导入 D1');
    } finally { await store.close(); }
  } finally { unlock(); }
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
  let store: Awaited<ReturnType<typeof openStore>> | undefined;
  try {
    const log = createLogger(config.dataDir, clock, config.retentionDays);
    let plugin: ReturnType<typeof loadPlugin>;
    let rules: ReturnType<typeof accountRules>;
    try {
      plugin = loadPlugin(config.plugin, log);
      rules = accountRules(config, plugin);
      store = await openStore(config.db, clock, false, config.roleLevels);
    } catch (error) {
      log('startup-error', { message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
    if (store.upgrade) {
      const message = `已升级库结构 ${store.upgrade.from} → ${SCHEMA_VERSION}，升级前的备份：${store.upgrade.backup}`;
      log('schema-upgrade', { from: store.upgrade.from, to: SCHEMA_VERSION, backup: store.upgrade.backup, message });
      console.log(message);
    }
    if (config.demo && await store.isFresh()) {
      const { entries, batch, supplement } = await demoData(config.calendar, config.roleLevels);
      await store.resetDemo(entries, batch, supplement);
    }
    const reader = createViewReader(store, config.calendar, clock, log);
    const notifier = createNotifier(store, clock, plugin?.notify, log);
    const taskDate = dailyDateFile(config);
    const runDaily = dailyTasks(clock, reader, notifier, log, () => {
      try { return readFileSync(taskDate, 'utf8').trim(); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
    }, (date) => {
      writeFileSync(`${taskDate}.tmp`, date);
      renameSync(`${taskDate}.tmp`, taskDate);
    }, rules, store);
    await runDaily(true);
    const server = createApplication({
      store, clock, identity: plugin?.identity, plugin: plugin?.info, accounts: rules, calendar: config.calendar,
      instance: config.instance, freeSoonWorkdays: config.freeSoonWorkdays, overload: config.overload,
      notifier, reader,
      logError: (requestId, error) => log('error', { requestId, error: errorTrace(error) }),
      log,
    });
    server.listen(config.port, config.host);
    await once(server, 'listening');
    let publishedDate = clock.today();
    const schedule = setInterval(() => void Promise.resolve().then(() => runDaily()).then(async () => {
      if (publishedDate !== clock.today() && clock.now().slice(11, 16) >= '00:05') {
        publishedDate = clock.today();
        server.emit('capboard:daily', { today: publishedDate, dataVersion: await store!.currentVersion() });
      }
    }).catch((error: unknown) => {
      log('daily-error', { message: String(error) });
    }), 30_000);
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
      address: addressOf(server), instance: config.instance, nodeVersion: process.versions.node,
      timezone: 'Asia/Shanghai', schemaVersion: SCHEMA_VERSION, version: buildInfo.version,
      message: 'node:sqlite 为实验特性，启动警告是预期的',
      nodeWarning, plugin: plugin?.info, admins: rules?.admins.length,
    });
    if (nodeWarning) console.warn(nodeWarning);
    console.log(`已启动：${config.instance} ${addressOf(server)}`);
  } catch (error) {
    try { await store?.close(); } finally { unlock(); }
    throw error;
  }
}

/** 测试都跑完以后，最多再等这么久；进程还没自己退出（有测试漏关了句柄），就按结果主动退出。 */
const testExitGraceMs = 10_000;

export function runEmbeddedTests(script = readAsset('tests').toString('utf8'), graceMs = testExitGraceMs) {
  // 测试打成一个包在同一个进程里跑：只要一条测试漏关了服务、连接、定时器或子进程，进程就不会自己退出，
  // node:test 的汇总和退出码也出不来（它等 beforeExit）。所以自己数失败，跑完以后到点按结果退出。
  // 只在 test 子命令里才载入 node:test，serve 等别的子命令不碰它
  const { after, afterEach } = process.getBuiltinModule('node:test');
  let failed = 0;
  // TestContext.passed 是 Node 20.12 起有的，@types/node 22 还没写进类型
  afterEach((t) => { if ((t as { passed?: boolean }).passed === false) failed++; });
  after(() => {
    setTimeout(() => {
      const left = process.getActiveResourcesInfo().filter((kind) => kind !== 'TTYWrap');
      console.error(`自动化测试跑完了，${failed ? `${failed} 条没通过` : '全部通过'}；进程里还有没关的句柄（${left.join('、') || '无'}），主动退出`);
      process.exit(failed ? 1 : 0);
    }, graceMs).unref();
  });
  const requires = createRequire(resolve(process.argv[1]));
  const files = {
    template: readAsset('template').toString('base64'), calendar: readAsset('calendar').toString('base64'),
    demo: readAsset('demo').toString('base64'), schema: readAsset('schema').toString('base64'),
    formulas: readAsset('formulas').toString('base64'), gatewayPlugin: readAsset('gatewayPlugin').toString('base64'),
    mockPlugin: readAsset('mockPlugin').toString('base64'),
  };
  Function('require', 'CAPBOARD_EMBEDDED_ASSETS', script)(requires, files);
}

/** verify 第 1 步自动化测试的上限：平时单独跑 40 秒左右，机器忙时一两分钟，留足余量。 */
const testTimeoutMs = 10 * 60_000;

export async function verify(entry: string, explicit?: string, trialFile?: string, nodeWarning?: string, timeoutMs = testTimeoutMs) {
  const configFile = resolve(explicit ?? join(entry, '..', 'capboard.config.json'));
  const preflight = existsSync(configFile) ? readConfig(entry, configFile) : undefined;
  if (preflight) SQLiteStore.rejectLegacy(preflight.db);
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
    const trialStore = await openStore(':memory:', clock, false, trialConfig.roleLevels);
    let trialServer: Server | undefined;
    try {
      const { entries, batch, supplement } = await demoData(trialConfig.calendar, trialConfig.roleLevels);
      await trialStore.resetDemo(entries, batch, supplement);
      trialServer = createApplication({ store: trialStore, clock, calendar: trialConfig.calendar, instance: '体验' });
      trialServer.listen(trialConfig.port, trialConfig.host);
      await once(trialServer, 'listening');
      console.log('4/4 冒烟');
      const connection = client({ server: addressOf(trialServer), user: '开发经理乙' });
      await smoke(connection, await connection.compatible());
    } finally {
      if (trialServer?.listening) {
        const closed = once(trialServer, 'close');
        trialServer.close();
        trialServer.closeAllConnections();
        await closed;
      }
      await trialStore.close();
    }
    // 正式库还没有的不备份（10.5 节）
    if (store) console.log(`可以更新正式实例。已备份 ${await store.backup(join(config.dataDir, 'backups'))}`);
    else console.log('可以更新正式实例');
  } finally { store?.close(); }
}
