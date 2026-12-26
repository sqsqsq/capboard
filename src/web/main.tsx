// 网页入口。先后顺序和原型的 index.html 一样：先样式和界面底子，再各页登记自己。
import './css/base.css';
import './css/home.css';
import './css/demand.css';
import './css/team.css';
import './css/version.css';
import './css/settings.css';
import { U } from './ui/base.tsx';
import './pages/demand.tsx';
import './pages/demand-one.tsx';
import './pages/demand-split.tsx';
import './pages/demand-import.tsx';
import './pages/demand-forms.tsx';
import './pages/home-boss.tsx';
import './pages/home.tsx';
import './pages/mine.tsx';
import './pages/team.tsx';
import './pages/team-reply.tsx';
import './pages/team-tests.tsx';
import './pages/team-person.tsx';
import './pages/team-forms.tsx';
import './pages/settings.tsx';
import './pages/version.tsx';
import './pages/version-shift.tsx';
import './pages/version-forms.tsx';
import './pages/plan.tsx';
import './pages/analysis.tsx';

U.start(document.getElementById('app')!);
