// 演示数据都挂在这里：日历、起点、模拟的来源、主线十步。单独一个文件，各文件一载入就能往上放。
import type { Able, Answer, Ask } from '../plan/ctx.ts';
import type { Calendar, LogLine, Notice, State } from '../plan/types.ts';
import type { ArRow, RrRow, SrRow, VerRow } from './source.ts';
import type { pick, pickMain, play, Scene, Step } from './walk.ts';

export interface SourceMode {
  id: string;
  name: string;
  note: string;
  /** 这种情况下没有哪几项能力 */
  no?: Able[];
}

export interface Demo {
  calendar: Calendar;
  /** 起点，每次都是新的一份 */
  seed(): { state: State; logs: LogLine[]; notices: Notice[] };
  sourceModes: SourceMode[];
  sourceDir(): { comps: { id: string; name: string; project: string }[]; vers: VerRow[] };
  /** 来源上现在的样子。modes 是以前切到过的情况 */
  sourceRows(mode?: string, modes?: string[]): { rr: RrRow[]; sr: SrRow[]; ar: ArRow[] };
  platform(what: Able, p: Ask, mode: string, modes: string[]): Answer;
  pick: typeof pick;
  pickMain: typeof pickMain;
  /** 十步，和主线 */
  walk: Step[];
  main: Step[];
  play: typeof play;
  scenes: Scene[];
}

export const data = {} as Demo;   // 下面几个文件一载入就各放各的，齐了才用
