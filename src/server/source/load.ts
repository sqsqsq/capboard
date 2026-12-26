import example from '../../../plugins/example-source.cjs';
import { ableOf, METHODS, type SourceProvider } from './contract.ts';
import type { SourceInfo } from './service.ts';

/** 从插件里取 source。没写的返回空对象；写了但用不了的只写明原因，不让看板起不来（身份、通知照旧严格）。 */
export function loadSource(plugin: Record<string, unknown>, options: unknown, ctx: unknown): {
  source?: SourceProvider;
  info?: SourceInfo
} {
  if (!('source' in plugin)) return {};
  const bad = (error: string) => ({ info: { name: '来源', able: [], error } });
  try {
    if (typeof plugin.source !== 'function') return bad('source 不是函数');
    const given: unknown = plugin.source.call(plugin, options, ctx);
    if (typeof given !== 'object' || given === null) return bad('source 没有返回对象');
    if ('then' in given && typeof given.then === 'function') {
      void Promise.resolve(given).catch(() => undefined);
      return bad('source 不能写成 async，要用到的连接等第一次查询时再建');
    }
    const source: SourceProvider = given;
    const wrong = Object.values(METHODS).find((method) => method in source && typeof source[method] !== 'function');
    if (wrong) return bad(`source 的 ${wrong} 不是函数`);
    const able = ableOf(source);
    if (!able.length) return bad(`source 一项能力都没有，至少写一个：${Object.values(METHODS).join('、')}`);
    return {
      source,
      info: { name: typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 40) : 'DevOps', able }
    };
  } catch (error) {
    // 这句会进日志和自检结果，地址里夹着的账号密码不能跟着出去
    return bad((error instanceof Error ? error.message : String(error)).replace(/\/\/[^/@\s]*@/g, '//'));
  }
}

/** 体验实例不能配插件，用交付包里的模拟来源，数据和演示场景是一套。 */
export const mockSource = (ctx: unknown) => loadSource(example, {}, ctx);
