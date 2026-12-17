import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { readAsset } from '../assets.ts';
import { validDate, Workdays, type CalendarConfig } from '../core/calendar.ts';
import type { Level } from '../core/model.ts';
import { defaultRoleLevels, updateRoleLevels } from '../core/role-levels.ts';

interface FileConfig {
  instance?: '正式' | '体验';
  server?: { host?: string; port?: number };
  data?: { dir?: string };
  calendar?: { file?: string };
  clock?: { fixedToday?: string };
  demo?: boolean;
  plugin?: { file: string; options?: unknown };
  alerts?: { freeSoonWorkdays?: number };
  log?: { retentionDays?: number };
  roleLevels?: unknown;
  overload?: { windowDays?: number; minDays?: number };
  admins?: unknown;
  join?: { approveFromLevel?: unknown };
}

function adminList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((empNo) => typeof empNo !== 'string')) throw new Error('admins 请写成工号的数组，如 ["V001"]');
  (value as string[]).forEach((empNo, index) => {
    if (!empNo.trim()) throw new Error(`admins 里第 ${index + 1} 个工号是空的`);
    if (empNo.trim() !== empNo) throw new Error(`admins 里第 ${index + 1} 个工号“${empNo}”前后带空格`);
  });
  const repeated = value.find((empNo: string, index) => value.indexOf(empNo) !== index);
  if (repeated !== undefined) throw new Error(`admins 里有重复的工号：${repeated}`);
  return value;
}

function approveFrom(value: unknown): Level {
  if (value === undefined) return 3;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 5) throw new Error('join.approveFromLevel 要是 1～5 的整数');
  return value as Level;
}

export function readConfig(entry: string, explicit?: string) {
  const file = resolve(explicit ?? resolve(dirname(entry), 'capboard.config.json'));
  const root = dirname(file);
  const input = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as FileConfig;
  const instance = input.instance ?? '正式';
  if (instance !== '正式' && instance !== '体验') throw new Error('instance 请填正式或体验');
  if (instance === '正式' && (input.clock?.fixedToday != null || input.demo === true)) {
    throw new Error('正式实例不能配置 clock.fixedToday 或启用 demo');
  }
  if (instance === '体验' && input.plugin !== undefined) throw new Error('体验实例不能配置 plugin');
  let plugin: { file: string; options?: unknown } | undefined;
  if (input.plugin !== undefined) {
    if (typeof input.plugin?.file !== 'string' || !input.plugin.file.trim()) {
      throw new Error('服务端插件 <未指定文件> 不能用：plugin.file 请填写文件路径');
    }
    plugin = { file: resolve(root, input.plugin.file), options: input.plugin.options };
  }
  const fixedToday = input.clock?.fixedToday;
  if (fixedToday !== undefined && (typeof fixedToday !== 'string' || !validDate(fixedToday))) {
    throw new Error('clock.fixedToday 请填写有效的 YYYY-MM-DD 日期');
  }
  const calendar = JSON.parse((input.calendar?.file
    ? readFileSync(resolve(root, input.calendar.file)) : readAsset('calendar')).toString('utf8').replace(/^\uFEFF/, '')) as CalendarConfig;
  calendar.from = input.calendar?.file ? 'file' : 'builtin';
  const wd = new Workdays(calendar);
  if (!wd.days.length) throw new Error('日历范围里没有工作日');
  if (!validDate(calendar.scheduleFrom)) throw new Error('calendar.scheduleFrom 无效');
  const port = input.server?.port ?? (instance === '体验' ? 8361 : 8360);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('server.port 必须介于 0 和 65535');
  const dataDir = resolve(root, input.data?.dir ?? './data');
  const overload = { windowDays: input.overload?.windowDays ?? 60, minDays: input.overload?.minDays ?? 12 };
  if (!Number.isSafeInteger(overload.windowDays) || !Number.isSafeInteger(overload.minDays)
    || overload.minDays < 1 || overload.windowDays < overload.minDays) throw new Error('overload.minDays 和 overload.windowDays 须为正整数，且 minDays 不超过 windowDays');
  return {
    file, instance, host: input.server?.host ?? '127.0.0.1', port, dataDir, db: resolve(dataDir, 'capboard.db'),
    calendar, fixedToday, demo: input.demo === true, freeSoonWorkdays: input.alerts?.freeSoonWorkdays ?? 10,
    retentionDays: input.log?.retentionDays ?? 90,
    roleLevels: input.roleLevels === undefined ? defaultRoleLevels : updateRoleLevels(input.roleLevels),
    overload,
    plugin,
    admins: adminList(input.admins),
    approveFromLevel: approveFrom(input.join?.approveFromLevel),
  };
}

export type Config = ReturnType<typeof readConfig>;
