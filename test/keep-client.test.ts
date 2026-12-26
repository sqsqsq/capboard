// 看过去的某一天：慢的请求晚回来，不能写错地方。服务端是假的，只管什么时候回。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { now } from '../src/plan/ctx.ts';

test('H-55 看过去某一天：停在最后点的那天；晚到的结果、别的日子的变更记录都丢掉', async () => {
  const page = globalThis as unknown as Record<string, unknown>;
  page.document ??= { hidden: false, addEventListener() {} };
  page.addEventListener ??= () => {};
  const { goDay, pastDay, start, wantLogs } = await import('../src/web/client.ts');
  const today = '2027-03-10', reply: Record<string, () => void> = {};
  const wait = (key: string) => new Promise<void>((done) => { reply[key] = done; });
  const state = (day: string) => ({ v: 2, today: day, people: { dev1: { id: 'dev1', name: '开发 1', roles: ['开发'] } }, tasks: {}, demands: {}, roleLevels: {} });
  page.fetch = async (url: string) => {
    const [path, query] = url.replace(/^api\/v2\//, '').split('?'), day = new URLSearchParams(query).get('asOf');
    const seen = { version: 5, today: day ?? today, me: 'dev1', platform: null, state: state(day ?? today), past: {} };
    if (path === 'logs') await wait(`记录 ${day ?? today}`);
    else if (day) await wait(day);
    const body = path === 'session' ? { account: null, me: 'dev1', level: 2, admin: false, apply: null, approveFromLevel: null, loginMode: { kind: 'pick-person' }, instance: '正式' }
      : path === 'notices' ? { notices: [] } : path === 'logs' ? { logs: [{ id: day ?? today, on: day ?? today, text: '改了一处' }] } : seen;
    return new Response(JSON.stringify(body), { headers: { 'X-Capboard-Build': 'a' } });
  };
  const at = () => pastDay()?.day ?? null, turn = () => new Promise((done) => setTimeout(done, 5));
  await start();
  const first = goDay('2027-03-04'), second = goDay('2027-03-08');
  reply['2027-03-08']();
  await second;
  reply['2027-03-04']();
  await first;
  assert.equal(at(), '2027-03-08');
  const slow = goDay('2027-03-04');
  await goDay(null);
  reply['2027-03-04']();
  await slow;
  assert.equal(at(), null);
  wantLogs('demand', 'D1');
  const back = goDay('2027-03-04');
  reply['2027-03-04']();
  await back;
  reply[`记录 ${today}`]();
  await turn();
  assert.deepEqual((now().logs ?? []).filter(({ on }) => on === today), []);
});
