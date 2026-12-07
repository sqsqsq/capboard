export interface Clock {
  today(): string;
  now(): string;
}

const BEIJING_OFFSET = 8 * 60 * 60 * 1000;

export function createClock(fixedToday?: string, readTime: () => Date = () => new Date()): Clock {
  const beijingTime = () => new Date(readTime().getTime() + BEIJING_OFFSET).toISOString();
  return {
    today: () => fixedToday ?? beijingTime().slice(0, 10),
    now: () => {
      const local = beijingTime();
      return `${fixedToday ?? local.slice(0, 10)}${local.slice(10, 19)}+08:00`;
    },
  };
}
