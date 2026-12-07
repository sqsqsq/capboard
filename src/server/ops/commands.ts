import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  accessSync, constants, closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statfsSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import type { Server } from 'node:http';
import { readAsset } from '../../assets.ts';
import { client, smoke } from '../../cli/client.ts';
import { SCHEMA_VERSION } from '../../version.ts';
import { buildInfo } from '../build-info.ts';
import { createClock } from '../clock.ts';
import { readConfig, type Config } from '../config.ts';
import { dailyTasks } from '../daily-tasks.ts';
import { createApplication } from '../http.ts';
import { selectProviders } from '../providers.ts';
import { createViewReader } from '../views.ts';
import { demoData } from './demo.ts';
import { createLogger } from './log.ts';

function claimInstance(config: Config): () => void {
  mkdirSync(config.dataDir, { recursive: true });
  const lock = join(config.dataDir, 'capboard.pid');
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
        if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('实例正在启动');
        process.kill(pid, 0);
        throw new Error('请先停掉体验实例的服务');
      } catch (check) {
        if ((check as NodeJS.ErrnoException).code !== 'ESRCH') throw new Error('请先停掉体验实例的服务');
      }
      unlinkSync(lock);
    }
  }
  throw new Error('请先停掉体验实例的服务');
}

function beforeOpen(config: Config): void {
  mkdirSync(config.dataDir, { recursive: true });
  const backupDir = join(config.dataDir, 'backups');
  mkdirSync(backupDir, { recursive: true });
  accessSync(config.dataDir, constants.W_OK);
  accessSync(backupDir, constants.W_OK);
}

const dailyDateFile = (config: Config) => join(config.dataDir, 'daily-tasks.date');

async function checkedStore(config: Config, nodeWarning?: string) {
  beforeOpen(config);
  const store = await selectProviders(config).openStore(config.db, createClock(config.fixedToday), true);
  try {
    const health = await store.health();
    if (!health.writable || !health.readable || health.schemaVersion !== SCHEMA_VERSION) throw new Error(health.detail);
    const entries = await store.listEntries();
    if (entries.some((entry, index) => entry.seq !== index + 1)) throw new Error('录入记录的 seq 不连续，请核对数据库和备份');
    const realBeijing = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', dateStyle: 'short' }).format(new Date());
    if (realBeijing !== createClock().today()) throw new Error('北京时间核对失败');
    const space = statfsSync(config.dataDir);
    if (space.bavail * space.bsize <= 0) throw new Error('数据目录所在磁盘空间已用尽');
    const calendarEnd = Date.parse(`${config.calendar.range.to}T00:00:00Z`);
    const today = Date.parse(`${createClock(config.fixedToday).today()}T00:00:00Z`);
    if (calendarEnd - today < 90 * 86400000) console.warn(`日历可用范围到 ${config.calendar.range.to}，不到 90 天`);
    console.log(`自检通过：数据库可读写（库结构版本 ${SCHEMA_VERSION}），时区 Asia/Shanghai，Node.js ${process.versions.node}${nodeWarning ? '' : '，和发布包的大版本一致'}`);
    if (nodeWarning) console.warn(nodeWarning);
    return store;
  } catch (error) {
    await store.close();
    throw error;
  }
}

export async function selfcheck(config: Config, nodeWarning?: string) {
  const store = await checkedStore(config, nodeWarning);
  await store.close();
}

export async function manualBackup(config: Config) {
  const store = await selectProviders(config).openStore(config.db, createClock(config.fixedToday));
  try { console.log(await store.backup(join(config.dataDir, 'backups'))); }
  finally { await store.close(); }
}

export async function resetDemo(config: Config) {
  if (config.instance !== '体验' || !config.demo) throw new Error('reset-demo 只能用于配置了 demo 的体验实例');
  const unlock = claimInstance(config);
  try {
    const { entries, batch } = await demoData(config.calendar);
    const store = await selectProviders(config).openStore(config.db, createClock(config.fixedToday));
    try {
      if (!store.resetDemo) throw new Error('当前存储不支持重置体验实例');
      console.log(await store.backup(join(config.dataDir, 'backups')));
      await store.resetDemo(entries, batch);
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
  const providers = selectProviders(config);
  const unlock = claimInstance(config);
  const clock = createClock(config.fixedToday);
  let store: Awaited<ReturnType<typeof providers.openStore>> | undefined;
  try {
    const log = createLogger(config.dataDir, clock, config.retentionDays);
    try {
      store = await providers.openStore(config.db, clock);
    } catch (error) {
      log('startup-error', { message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
    if (config.demo && await store.currentVersion() === 0) {
      const { entries, batch } = await demoData(config.calendar);
      await store.appendEntries(entries, batch);
    }
    const reader = createViewReader(store, config.calendar, clock, log);
    const notifier = providers.createNotifier(store, clock);
    const taskDate = dailyDateFile(config);
    const runDaily = dailyTasks(clock, reader, notifier, log, () => {
      try { return readFileSync(taskDate, 'utf8').trim(); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
    }, (date) => {
      writeFileSync(`${taskDate}.tmp`, date);
      renameSync(`${taskDate}.tmp`, taskDate);
    });
    await runDaily(true);
    const server = createApplication({
      store, clock, identity: providers.identity, calendar: config.calendar, instance: config.instance, freeSoonWorkdays: config.freeSoonWorkdays,
      notifier, reader,
      logError: (requestId, error) => log('error', { requestId, error: error instanceof Error ? error.stack : String(error) }),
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
      nodeWarning,
    });
    if (nodeWarning) console.warn(nodeWarning);
    console.log(`已启动：${config.instance} ${addressOf(server)}`);
  } catch (error) {
    try { await store?.close(); } finally { unlock(); }
    throw error;
  }
}

export function runEmbeddedTests() {
  const script = readAsset('tests').toString('utf8');
  const requires = createRequire(resolve(process.argv[1]));
  const files = {
    template: readAsset('template').toString('base64'), calendar: readAsset('calendar').toString('base64'),
    demo: readAsset('demo').toString('base64'), schema: readAsset('schema').toString('base64'),
    formulas: readAsset('formulas').toString('base64'),
  };
  Function('require', 'CAPBOARD_EMBEDDED_ASSETS', script)(requires, files);
}

export async function verify(entry: string, explicit?: string, trialFile?: string, nodeWarning?: string) {
  console.log('1/4 运行自动化测试');
  const tested = spawnSync(process.execPath, [entry, 'test'], { stdio: 'inherit' });
  if (tested.status !== 0) throw new Error('自动化测试未通过，发布验证停止');
  const config = readConfig(entry, explicit);
  console.log('2/4 正式配置自检');
  const store = await checkedStore(config, nodeWarning);
  try {
    const trialConfig = readConfig(entry, trialFile ?? join(config.file, '..', 'local-trial.json'));
    console.log('3/4 启动临时体验实例');
    const clock = createClock('2027-03-04');
    const providers = selectProviders(trialConfig);
    const trialStore = await providers.openStore(':memory:', clock);
    let trialServer: Server | undefined;
    try {
      const { entries, batch } = await demoData(trialConfig.calendar);
      await trialStore.appendEntries(entries, batch);
      trialServer = createApplication({ store: trialStore, clock, identity: providers.identity, calendar: trialConfig.calendar, instance: '体验' });
      trialServer.listen(trialConfig.port, trialConfig.host);
      await once(trialServer, 'listening');
      console.log('4/4 冒烟');
      const connection = client({ server: addressOf(trialServer), user: '版本经理甲' });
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
    const file = await store.backup(join(config.dataDir, 'backups'));
    console.log(`可以更新正式实例。已备份 ${file}`);
  } finally { await store.close(); }
}
