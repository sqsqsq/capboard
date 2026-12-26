## ADDED Requirements

### Requirement: 页面和导航
网页 SHALL 有八个入口：工作台、我的任务、需求、版本、排期、团队、分析、设置；按角色露出常用的，其余收进“更多”；每页回答一个问题，第一句先写结论，和下面的明细对得上（2.0.0 说明书 6.1、6.2、6.4 节）。

#### Scenario: H-72 每个角色的导航
- **WHEN** 十个角色和没选身份的各看一遍
- **THEN** 露出的和说明书一致，收起的点“更多”都进得去

#### Scenario: H-74 每页第一句
- **WHEN** 逐页打开
- **THEN** 第一句的数和下面列出来的一致

### Requirement: 每个操作都有入口
说明书第 5 章的每个操作 SHALL 在网页上找得到入口；不能办的写明为什么、找谁；MUST NOT 出现点了没反应的按钮（2.0.0 说明书 5.1、6.4 节）。

#### Scenario: H-29 逐个操作找入口
- **WHEN** 照第 5 章的表逐个找
- **THEN** 都找得到，办完留在原处

### Requirement: 保存、冲突和没存的内容
保存失败、冲突、断网、数据自动更新时，已经填的内容 MUST NOT 丢；冲突写明谁改了什么，核对后能再存；有没保存的内容时，离开以前 SHALL 先问一句（2.0.0 说明书 6.5 节）。只有切换演示场景例外：整份数据换过，照原来那份填的一起清掉，页面写明。

#### Scenario: A-06 冲突后再存
- **WHEN** 填到一半，别人先改了同一条
- **THEN** 抽屉不关，填的还在，写明改了什么

#### Scenario: H-55 快速切页
- **WHEN** 连续切页再点按钮
- **THEN** 不显示上一页的旧内容，第一次点就生效

### Requirement: 界面照定稿的原型做
页面的布局、样式、动效 SHALL 照 2.0.0 定稿的原型做，1366 像素宽不横向滚动整页，只用键盘也能操作；选身份和名单在手机宽度也能用，别的页面用电脑看（2.0.0 说明书 6.1、6.4 节）。原型里只为演示用的推日期、切换来源情况 MUST NOT 进正式版；切换演示场景只在开了 `scenes` 的体验实例里有（见 ops-cli-and-deploy 的“切换演示场景”），正式实例没有按钮。

#### Scenario: H-30 只用键盘
- **WHEN** 用键盘打开抽屉、填写、保存、关闭
- **THEN** 都能完成，焦点回到原来的按钮

## MODIFIED Requirements

### Requirement: 浏览器兼容
网页 MUST 在公司电脑上的 Chrome、Edge 当前版本正常使用，不用实验性特性；表格在 1366 像素宽的屏幕上不横向滚动整页。

（第 12 章兼容性；D-86）

#### Scenario: 1366 宽的屏幕
- **WHEN** 在 1366 像素宽的 Chrome、Edge 里依次打开首页、需求、排期、团队、火车、分析、设置各页
- **THEN** 整页不横向滚动

## REMOVED Requirements

### Requirement: 页面清单
**Reason**: 八个入口。
**Migration**: 见 `web-shell` 的“页面和导航”。

### Requirement: 顶部信息栏
**Reason**: 保留身份、通知、看哪一天。
**Migration**: 见 `web-shell` 的“页面和导航”。

### Requirement: 公共交互
**Reason**: 保留。
**Migration**: 见 `web-shell` 的“保存、冲突和没存的内容”。

### Requirement: 首页按角色
**Reason**: 保留。
**Migration**: 见 `role-workbench` 的“按角色给待办”。

### Requirement: 视觉规范
**Reason**: 换了一套样式。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。

### Requirement: 界面用语
**Reason**: 换成 2.0.0 的说法。
**Migration**: 见 `role-workbench` 的“用语”。

### Requirement: 写操作都有入口
**Reason**: 保留。
**Migration**: 见 `web-shell` 的“每个操作都有入口”。

### Requirement: 界面按原型做
**Reason**: 换了原型。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。

### Requirement: 全站规矩
**Reason**: 换了原型。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。

### Requirement: 名词解释
**Reason**: 保留。
**Migration**: 见 `role-workbench` 的“用语”。

### Requirement: 动效和反馈
**Reason**: 换了原型。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。

### Requirement: 写入以后的回执
**Reason**: 由核心给，以服务端返回的为准。
**Migration**: 见 `change-impact-and-notification` 的“保存前预览和回执”。

### Requirement: 第二版的标记和颜色
**Reason**: 换了原型。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。

### Requirement: 第二版的页面按第二版原型做
**Reason**: 换了原型。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。

### Requirement: 第二版的公共写法
**Reason**: 换了原型。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。

### Requirement: 第二版回执的要紧的数
**Reason**: 同上。
**Migration**: 见 `change-impact-and-notification` 的“保存前预览和回执”。

### Requirement: 班次条
**Reason**: 换成几列火车的时间轴。
**Migration**: 见 `train-overview` 的“版本页和班次页”。

### Requirement: 班次和人力的分工
**Reason**: 每页回答一个问题。
**Migration**: 见 `web-shell` 的“页面和导航”。

### Requirement: 统一账号模式的顶栏、加入看板和申请角色
**Reason**: 保留。
**Migration**: 见 `identity-and-permissions` 的“加入和申请角色”。

### Requirement: 统一账号模式的首页
**Reason**: 保留。
**Migration**: 见 `role-workbench` 的“没有事可做时”。

### Requirement: 设置页的待批的申请
**Reason**: 保留。
**Migration**: 见 `identity-and-permissions` 的“加入和申请角色”。

### Requirement: 入口看得见
**Reason**: 不能办的写明为什么。
**Migration**: 见 `web-shell` 的“每个操作都有入口”。

### Requirement: 准备清单
**Reason**: 保留。
**Migration**: 见 `role-workbench` 的“准备清单”。

### Requirement: 预览和 409 的写法
**Reason**: 保留。
**Migration**: 见 `web-shell` 的“保存、冲突和没存的内容”。

### Requirement: 改动记录页和历史页签
**Reason**: 保留。
**Migration**: 见 `data-store-and-audit` 的“改动记录”。

### Requirement: 切页和班次条不出错
**Reason**: 保留。
**Migration**: 见 `web-shell` 的“保存、冲突和没存的内容”。

### Requirement: 用语自动检查
**Reason**: 保留，名单按新说法更新。
**Migration**: 见 `role-workbench` 的“用语”。

### Requirement: 能不能赶上怎么写
**Reason**: 保留“各页一样”。
**Migration**: 见 `delivery-targets` 的“预计由看板算”。

### Requirement: 我的任务和我的组
**Reason**: 我的组并进团队页。
**Migration**: 见 `web-shell` 的“页面和导航”。

### Requirement: 每页第一句
**Reason**: 保留。
**Migration**: 见 `web-shell` 的“页面和导航”。

### Requirement: 四种页面模式和去重
**Reason**: 换了原型。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。

### Requirement: 1.2.0 的页面按原型做
**Reason**: 换了原型。
**Migration**: 见 `web-shell` 的“界面照定稿的原型做”。
