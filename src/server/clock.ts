export interface Clock {
  today(): string;
  now(): string;
}
/** 今天能换的：体验实例换起点时，日子跟着起点走。 */
export interface FixedClock extends Clock {
  /** 定在哪一天，还回原来定的；不给就照真实时间。 */
  fix(day?: string): string | undefined;
}

const BEIJING_OFFSET = 8 * 60 * 60 * 1000;

export function createClock(fixedToday?: string, readTime: () => Date = () => new Date()): FixedClock {
  const beijingTime = () => new Date(readTime().getTime() + BEIJING_OFFSET).toISOString();
  return {
    fix: (day) => {
      const was = fixedToday;
      fixedToday = day;
      return was;
    },
    today: () => fixedToday ?? beijingTime().slice(0, 10),
    now: () => {
      const local = beijingTime();
      return `${fixedToday ?? local.slice(0, 10)}${local.slice(10, 19)}+08:00`;
    },
  };
}
