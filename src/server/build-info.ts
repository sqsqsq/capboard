import { SCHEMA_VERSION, VERSION } from '../version.ts';

declare const CAPBOARD_BUILD_TIME: string;
declare const CAPBOARD_BUILD_NODE_MAJOR: number;
declare const CAPBOARD_CLI_BASE64: string;

export const buildInfo = {
  version: VERSION,
  cliVersion: { min: VERSION, max: VERSION },
  builtAt: typeof CAPBOARD_BUILD_TIME === 'undefined' ? null : CAPBOARD_BUILD_TIME,
  nodeMajor: typeof CAPBOARD_BUILD_NODE_MAJOR === 'undefined' ? Number(process.versions.node.split('.')[0]) : CAPBOARD_BUILD_NODE_MAJOR,
  schemaVersion: SCHEMA_VERSION,
};

export const cliDownload = typeof CAPBOARD_CLI_BASE64 === 'undefined'
  ? undefined
  : Buffer.from(CAPBOARD_CLI_BASE64, 'base64');
