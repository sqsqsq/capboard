import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameMajor } from '../src/version.ts';

test('F-16 / O-01 版本号第一段相同才兼容', () => {
  const pairs: [string, unknown, boolean][] = [
    ['1.0.0', '1.0.0', true], ['1.0.0', '1.2.3', true], ['1.9.9', '1.0.0', true],
    ['1.0.0', '2.0.0', false], ['2.0.0', '1.9.9', false], ['1.0.0', '1.0', false],
    ['1.0.0', '1.0.0-rc1', false], ['1.0.0', '', false],
  ];
  for (const [cli, server, expected] of pairs) assert.equal(sameMajor(cli, server), expected, `${cli} ${server}`);
  assert.equal(sameMajor('1.0.0', undefined), false, '服务端没给版本号');
});
