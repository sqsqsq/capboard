import type { Impact } from '../../src/core/impact.ts';

export const personDayChange = ({ train, devFree, testFree }: Impact['trains'][number]) => ({ train, devFree, testFree });

export const checkedExpectations = {
  'K-14': {
    trains: [
      { train: '27.03', devFree: [3, 3], testFree: [18, 19] },
      { train: '27.04', devFree: [86, 68], testFree: [36, 33] },
    ],
    developmentFree: [
      { from: '2027-03-04', to: '2027-03-10', free: 0 },
      { from: '2027-03-11', to: '2027-03-23', free: 1 },
    ],
    testingFree: { date: '2027-03-10', free: 1 },
  },
  'X-01': {
    trains: [
      { train: '27.03', devFree: [3, 0], testFree: [15, 16] },
      { train: '27.04', devFree: [86, 85], testFree: [36, 35] },
    ],
  },
  'X-09': {
    newRisks: ['SW-0006'],
    shortage: { pool: '测试', from: '2027-03-16', to: '2027-03-17', shortage: 1 },
  },
};
