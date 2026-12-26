// 页面用的总目：U 是工具、路由、表单登记、抽屉和回执，C 是组件。要类型的从各自的模块引。
import { Fragment, h } from 'preact';
import * as hooks from 'preact/hooks';
import * as charts from './charts.tsx';
import * as coord from './coord.tsx';
import { Drawer, impactGroups } from './drawer.tsx';
import { as } from './from.ts';
import * as kit from './kit.tsx';
import * as marks from './marks.tsx';
import { Matrix } from './matrix.tsx';
import * as parts from './parts.tsx';
import * as pick from './pick.tsx';
import { start } from './shell.tsx';
import * as stack from './stack.ts';
import { useLogs } from './store.ts';
import { TaskInfo } from './task.tsx';
import * as timeline from './timeline.tsx';
import * as tips from './tips.ts';

export const C = { ...parts, ...marks, ...charts, ...timeline, Matrix, ...pick, ...coord, TaskInfo, Drawer };
export const U = {
  h, Fragment, hooks, C, as, impactGroups, useLogs,
  ...kit,
  ...tips,
  ...stack,
  useTrains: marks.useTrains,
  wholeNote: marks.wholeNote,
  start
};
