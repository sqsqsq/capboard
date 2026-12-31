import assert from 'node:assert/strict';
import test from 'node:test';
import combined from '../plugins/example-combined.cjs';
import gateway from '../plugins/gateway-header.cjs';
import { checkSource } from '../src/server/source/check.ts';
import { loadSource } from '../src/server/source/load.ts';
import { plugin, quiet, scene } from './support/source.ts';

test('旧插件没有 source：当没接来源，不报错', () => {
  assert.deepEqual(loadSource(gateway, { header: 'x' }, quiet), {});
});

test('身份、通知、来源写在一个文件里：各用各的，apiVersion 仍是 2', () => {
  assert.equal(combined.apiVersion, 2);
  assert.equal(combined.identity, gateway.identity);
  const { source, info } = loadSource(
    combined,
    { header: 'x', loginUrl: 'https://login.example.com/', source: { scene: 'noVersions' } },
    quiet
  );
  assert.ok(source?.getRR && !source.findComponents);
  assert.deepEqual(info, { name: '模拟来源', able: ['看RR', '列SR', '列AR', '按编号看', '按版本查'] });
});

test('来源加载不了：写明原因，不抛错', () => {
  const why = (source: unknown, options?: unknown) => {
    const got = loadSource({ apiVersion: 2, source }, options, quiet);
    assert.equal(got.source, undefined);
    return got.info!.error;
  };
  assert.equal(why('文字'), 'source 不是函数');
  assert.equal(why(() => null), 'source 没有返回对象');
  assert.match(why(async () => { throw new Error('连不上'); })!, /async/);
  assert.equal(why(() => { throw new Error('options.baseUrl 没填'); }), 'options.baseUrl 没填');
  assert.equal(why(() => { throw new Error('连不上 https://账号:密码@example.com/api'); }), '连不上 https://example.com/api');
  assert.equal(why(() => ({ getRR: '不是函数' })), 'source 的 getRR 不是函数');
  assert.match(why(() => ({ name: '空的' }))!, /一项能力都没有/);
  assert.match(why(plugin.source, { scene: '写错' })!, /options\.scene/);
});

test('自查：示例合规；答错口径、少字段、列表和上级对不上的都指得出来', async () => {
  const run = async (source: Parameters<typeof checkSource>[0], input = {}) => {
    const lines: string[] = [];
    const code = await checkSource(
      source, undefined,
      { rr: 'RR-9001', component: 'CloudE', version: '1.0.199.399', ...input },
      (line) => lines.push(line)
    );
    return { code, text: lines.join('\n') };
  };
  const good = await run(scene('normal'));
  assert.equal(good.code, 0, good.text);
  assert.match(good.text, /已丢掉：status、planDate、review/);
  assert.match(good.text, /按 CloudE 1\.0\.199\.399：取全了，2 个 RR、2 个 SR、2 个 AR/);
  const bad = await run({
    getRR: ({ no }) => {
      if (no !== 'RR-9001') throw new Error('没有');
      return { status: 'complete', items: [{ no, name: '甲' }] };
    },
    listSR: () => ({ status: 'complete', items: [{ no: 'SR-1' }] }),
    getItems: ({ nos }) => ({ status: 'complete', items: nos.map((no) => ({ type: 'SR', no, parent: 'RR-2', developers: '开发 1' })) }),
  });
  assert.equal(bad.code, 1);
  for (const want of [
    /getRR 查一个不存在的编号时报错/,
    /listSR 查一个不存在的编号时答 complete/,
    /没有名称 name/,
    /人员要写成数组/,
    /listSR 说 SR-1 在 RR-9001 下面/,
    /没有  findByVersion/
  ]) assert.match(bad.text, want);
  assert.equal((await run(undefined)).code, 2);
});

test('V19 自查版本：核实、清单、单据给的标识要是同一套；不存在的版本号不能答有；清单没写 basis 的提醒', async () => {
  const run = async (more: NonNullable<Parameters<typeof checkSource>[0]>) => {
    const lines: string[] = [], base = scene('normal')!;
    const code = await checkSource({ ...base, ...more }, undefined, { rr: 'RR-9001', component: 'CloudE', version: '1.0.199.399' }, (line) => lines.push(line));
    return { code, text: lines.join('\n') };
  };
  const no = '1.0.199.399', good = await run({});
  assert.deepEqual([good.code, /basis/.test(good.text), /checkVersion 答“确实没有”，可以/.test(good.text)], [0, false, true], good.text);
  const two = await run({ listVersions: () => ({ status: 'complete', items: [{ id: 'A-1', name: no }] }), checkVersion: ({ version }) => (version.name === no ? { status: 'complete', items: [{ id: 'B-1', name: no }] } : { status: 'none' }) });
  assert.equal(two.code, 1);
  assert.match(two.text, /标识不一致：核实 B-1；列版本 A-1/);
  assert.match(two.text, /listVersions 没有写 basis: registry/);
  const any = await run({ checkVersion: ({ version }) => ({ status: 'complete', items: [{ id: 'B-1', name: version.name }] }) });
  assert.equal(any.code, 1);
  assert.match(any.text, /checkVersion 查一个不存在的版本号，却返回了版本/);
});
