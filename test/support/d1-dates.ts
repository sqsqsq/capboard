import assert from 'node:assert/strict';

/** D-140：3 月 9 日的 D1 要先按计划办理已经开始、完成的任务。 */
export async function advanceD1ToMarch9(instance: {
  call(path: string, method?: string, data?: object, user?: string): Promise<Response>;
  onDate(date: string): void;
  store: { currentVersion(): Promise<number> };
}, beforeMarch9?: () => Promise<void>) {
  async function write(id: string, action: string, user: string, fields: object = {}) {
    const result = await instance.call(`/assignments/${id}/${action}`, 'POST', {
      baseVersion: await instance.store.currentVersion(), ...fields,
    }, user);
    assert.equal(result.status, 200, await result.text());
  }
  instance.onDate('2027-03-05');
  await write('SW-0003-1', 'finish', '开发 5');
  instance.onDate('2027-03-08');
  await write('SW-0003-2', 'start', '测试 2');
  await write('SW-0007-1', 'finish', 'SE 1');
  await beforeMarch9?.();
  instance.onDate('2027-03-09');
}
