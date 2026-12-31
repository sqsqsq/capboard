CREATE TABLE IF NOT EXISTS schema_version (
  version      INTEGER PRIMARY KEY,   -- 从 1 起
  applied_at   TEXT    NOT NULL,      -- 建库或升级的时间
  app_version  TEXT    NOT NULL       -- 做这次建库或升级的程序版本，如 1.0.0
);

-- 录入记录（6.4 节）：手工录入和正式导入都写这里，只追加
CREATE TABLE entries (
  seq          INTEGER PRIMARY KEY,   -- 全局序号，也是数据版本号；SQLite 按最大值加 1 分配
  at           TEXT    NOT NULL,      -- 服务端写入时间
  by_id        TEXT    NOT NULL,      -- 写入人的人员 id；空库第一次导入是“系统:初始导入”
  by_name      TEXT    NOT NULL,
  roles        TEXT    NOT NULL,      -- JSON 数组：写入时的工具角色
  level        INTEGER,               -- 写入时的权限等级；迁移记录为空
  client       TEXT    NOT NULL,      -- web、cli、dsh、multica
  kind         TEXT    NOT NULL,      -- 记录类型：2.0.0 起是 act（一次操作一条）和 base（起点），其余是 1.x 的
  target_type  TEXT    NOT NULL,      -- item、person、leave、parallel、train 等
  target_id    TEXT    NOT NULL,
  base_version INTEGER NOT NULL,
  payload      TEXT    NOT NULL,      -- JSON：修改类写成 {"字段": [原值, 新值]}
  reason       TEXT,
  effect       TEXT,                  -- JSON：影响摘要；导入的写入为空
  import_id    INTEGER,               -- 导入批次号（imports.id）；手工录入为空
  import_row   TEXT                   -- Excel 位置，如 '事务!4'；手工录入为空
);
CREATE INDEX entries_target ON entries (target_type, target_id);
CREATE INDEX entries_at     ON entries (at);

-- 导入批次（6.5 节）：一次正式导入一行
CREATE TABLE imports (
  id           INTEGER PRIMARY KEY,   -- 批次号：第几次正式导入
  at           TEXT    NOT NULL,
  by_id        TEXT    NOT NULL,
  by_name      TEXT    NOT NULL,
  client       TEXT    NOT NULL,      -- web、cli
  reason       TEXT    NOT NULL,
  file_name    TEXT    NOT NULL,
  file_size    INTEGER NOT NULL,
  file_sha256  TEXT    NOT NULL,
  base_version INTEGER NOT NULL,      -- 预览时的数据版本号
  first_seq    INTEGER,               -- 这批写入的 seq 范围；没有变化时为空
  last_seq     INTEGER,
  summary      TEXT    NOT NULL,      -- JSON：每张表新增、更新、不变、不采用的条数
  issues       TEXT    NOT NULL,      -- JSON：问题清单
  effect       TEXT                   -- JSON：整批的影响（7.8 节）；没有变化时为空
);

-- 站内通知（5.10 节）：一个收件人一行
CREATE TABLE notifications (
  id           INTEGER PRIMARY KEY,
  at           TEXT    NOT NULL,
  to_id        TEXT    NOT NULL,      -- 收件人的人员 id
  kind         TEXT    NOT NULL,      -- 由哪种操作引起；1.x 的是 11.4 节的 NoticeKind
  title        TEXT    NOT NULL,
  body         TEXT    NOT NULL,
  link         TEXT    NOT NULL,      -- 点了去哪一页
  seq          INTEGER,               -- 由哪条写入引起；定时任务发的为空
  import_id    INTEGER,               -- 由哪次导入引起；不是导入引起的为空
  read_at      TEXT,                  -- 已读时间；没读为空
  data         TEXT                   -- JSON（库结构 4）：几行正文、去处、对应哪条待办；1.x 的为空
);
CREATE INDEX notifications_to ON notifications (to_id, read_at);

-- 已发生的占用（6.7 节）：一天一行
CREATE TABLE frozen (
  date         TEXT    PRIMARY KEY,   -- YYYY-MM-DD
  data         TEXT    NOT NULL,      -- JSON：那天每个人、每个池的占用
  data_version INTEGER NOT NULL,      -- 冻结时用到的最大 seq
  frozen_at    TEXT    NOT NULL,
  corrected_by INTEGER                -- 更正、升级后补归属时重写这一行，记那条写入的 seq
);
-- 上面哪一行要重写，最初的那份原样留在这里（2.2.0），只写一次、不再改
CREATE TABLE frozen_kept (
  date         TEXT    PRIMARY KEY,
  data         TEXT    NOT NULL,
  data_version INTEGER NOT NULL,
  frozen_at    TEXT    NOT NULL
);

-- 个人偏好（库结构 5）：列表显示哪几列、存了哪些常用筛选。只影响本人的页面
CREATE TABLE prefs (
  person_id    TEXT    NOT NULL,
  key          TEXT    NOT NULL,
  value        TEXT    NOT NULL,      -- JSON
  updated_at   TEXT    NOT NULL,
  PRIMARY KEY (person_id, key)
);
