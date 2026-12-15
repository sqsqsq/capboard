import { readFileSync } from 'node:fs';

const sourcePaths = {
  template: 'assets/template.xlsx',
  calendar: 'assets/calendar.json',
  demo: 'test/fixtures/d1.xlsx',
  formulas: 'test/fixtures/formulas.xlsx',
  schema: 'src/data/schema.sql',
  gatewayPlugin: 'plugins/gateway-header.cjs',
  mockPlugin: 'test/plugins/mock-account.cjs',
  webCss: 'src/web/style.css',
  webJs: 'dist/capboard-web.js',
  tests: 'dist/capboard-tests.cjs',
} as const;

type Asset = keyof typeof sourcePaths;
declare const CAPBOARD_EMBEDDED_ASSETS: Record<Asset, string>;

export function readAsset(name: Asset): Buffer {
  return typeof CAPBOARD_EMBEDDED_ASSETS === 'undefined'
    ? readFileSync(sourcePaths[name])
    : Buffer.from(CAPBOARD_EMBEDDED_ASSETS[name], 'base64');
}
