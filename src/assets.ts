import { readFileSync } from 'node:fs';

const sourcePaths = {
  template: 'assets/template.xlsx',
  calendar: 'assets/calendar.json',
  demo: 'test/fixtures/d1.xlsx',
  schema: 'src/data/schema.sql',
  gatewayPlugin: 'plugins/gateway-header.cjs',
  mockPlugin: 'test/plugins/mock-account.cjs',
  webCss: 'dist/capboard-web.css',
  webJs: 'dist/capboard-web.js',
  tests: 'dist/capboard-tests.cjs',
  testFiles: 'dist/capboard-tests.json',
} as const;

type Asset = keyof typeof sourcePaths;
declare const CAPBOARD_EMBEDDED_ASSETS: Record<Asset, string>;
/** 发布包里嵌着的文件；从源码跑的没有。 */
export const embedded = typeof CAPBOARD_EMBEDDED_ASSETS === 'undefined' ? undefined : CAPBOARD_EMBEDDED_ASSETS;

export function readAsset(name: Asset): Buffer {
  return embedded ? Buffer.from(embedded[name], 'base64') : readFileSync(sourcePaths[name]);
}
