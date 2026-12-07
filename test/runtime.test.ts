import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNodeVersion } from '../src/server/runtime.ts';

test('O-08 低于 22.16.0 拒绝运行', () => {
  assert.deepEqual(checkNodeVersion('22.15.0', 22), {
    ok: false,
    reason: '需要 Node.js 22.16.0 或更新的版本，当前是 22.15.0',
  });
});

test('O-08 22.16.0 达到下限，无提醒', () => {
  assert.deepEqual(checkNodeVersion('22.16.0', 22), { ok: true });
});

test('O-08 22.23.2 与构建大版本一致，无提醒', () => {
  assert.deepEqual(checkNodeVersion('22.23.2', 22), { ok: true });
});

test('O-08 24.11.0 运行用 22 构建的包，通过并提醒', () => {
  assert.deepEqual(checkNodeVersion('24.11.0', 22), {
    ok: true,
    warning: '提醒：当前 Node.js 24.11.0，发布包是用 Node.js 22 构建的。换了大版本，先在这台机器上跑一遍 verify，通过了再用。',
  });
});

test('O-08 22.23.2 运行用 24 构建的包，通过并提醒', () => {
  assert.deepEqual(checkNodeVersion('22.23.2', 24), {
    ok: true,
    warning: '提醒：当前 Node.js 22.23.2，发布包是用 Node.js 24 构建的。换了大版本，先在这台机器上跑一遍 verify，通过了再用。',
  });
});
