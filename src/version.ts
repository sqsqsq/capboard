import packageInfo from '../package.json' with { type: 'json' };

export const VERSION = packageInfo.version;
export const SCHEMA_VERSION = 2;

/** CLI 和服务端版本号第一段相同才兼容；两边都要是三段数字（8.3、10.7 节，D-169 ②）。 */
export function sameMajor(cli: string, server: unknown): boolean {
  const triple = /^(\d+)\.\d+\.\d+$/;
  const left = cli.match(triple);
  const right = typeof server === 'string' ? server.match(triple) : null;
  return !!left && !!right && Number(left[1]) === Number(right[1]);
}
