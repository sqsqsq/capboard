# -*- coding: utf-8 -*-
"""生成看板的 Excel 模板。

    python 生成输入模板.py                 # 写到 assets/template.xlsx，同目录再放一份“输入模板.xlsx”
    python 生成输入模板.py 输出路径.xlsx

只依赖 openpyxl。表名、列名要和 src/io/sheets.ts 的 SHEETS 一字不差，test/import-files.test.ts 会对。
改了列，两边一起改，再重新生成。
"""
import shutil
import sys
from datetime import date
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.hyperlink import Hyperlink

HERE = Path(__file__).resolve().parent
ROWS = 2000                       # 下拉和日期检查做到第几行，再往下照样能填
EXAMPLE = "【示例】"               # 有一格以它开头的行不导入
YES = ["是", "否"]
# 2000-01-01、2099-12-31 在 Excel 里的序号。不写 DATE(…)：导出用的 ExcelJS 只认数字
DAYS = ("36526", "73050")
SKIP = "不用填。"
FONT = "微软雅黑"

THIN = Side(style="thin", color="D0D0D0")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP = Alignment(wrap_text=True, vertical="top")
FILL = {name: PatternFill("solid", fgColor=rgb) for name, rgb in {
    "先填": "DDEBF7", "再填": "E2EFDA", "最后填": "FCE4D6", "需要时填": "EDEDED", "不用填": "F2F2F2",
}.items()}
TAB = {"先填": "2F75B5", "再填": "548235", "最后填": "C65911", "需要时填": "7F7F7F"}


def col(head, kind, width, note, must=False, pick=None, examples=()):
    """kind：text 文字、code 单号这类要按文本存的、date 日期、int 整数、num 数字、percent 百分数、info 看板写的。
    pick：下拉。列表是只能选这几个；“表!列名”是从那张表里挑，也可以自己写。"""
    return dict(head=head, kind=kind, width=width, note=note, must=must, pick=pick, examples=list(examples))


def ident(what):
    return col("编号", "code", 12, f"{SKIP}新加的行空着。由看板导出时填写，用来对应看板中的{what}，请勿修改。")


def info():
    return col("当前情况", "info", 20, f"{SKIP}看板导出时写的，改了也不导入。")


def rules(where):
    """火车和班次共用的几列。"""
    tail = "不填按 3 天" if where == "火车" else "和火车一样的空着"
    return [
        col("众测天数", "int", 11, f"封版以前留给众测的工作日。0 是不安排众测。{tail}。", examples=[3] if where == "火车" else []),
        col("问题修复天数", "int", 14, f"众测以后留给修复的工作日。{'不填按 1 天' if where == '火车' else tail}。", examples=[1] if where == "火车" else []),
        col("全量测试天数", "int", 14, f"发布以前做全量测试的工作日。{tail}。", examples=[3] if where == "火车" else []),
        col("全量测试工作量（人天）", "num", 14, f"全量测试一共多少人天。{'不填按 9 人天' if where == '火车' else tail}。", examples=[9] if where == "火车" else []),
        col("封版前就绪天数", "int", 16, f"部件要比封版日提前几个工作日就绪。{'不填按 0 天' if where == '火车' else tail}。", examples=[0] if where == "火车" else []),
    ]


# 表名 → (什么时候填, 一句话说明, 列)
SHEETS = {
    "组": ("先填", "部门里的组。先写组，再写人。", [
        col("组名", "text", 22, "组的名字，不能重复。", True, examples=["【示例】开发甲组", "【示例】测试一组"]),
        col("类型", "text", 10, "SE 组做设计，开发组做开发，测试组做测试。", True, ["SE", "开发", "测试"], ["开发", "测试"]),
        col("组长", "text", 14, "正组长的姓名，要在“人员”表里。组长接单、分配人员。更换正组长由开发经理或管理员办。", pick="人员!姓名", examples=["开发组长甲", "测试组长甲"]),
        col("副组长", "text", 18, "姓名，几个用“、”隔开。副组长能办本组的日常工作。没有的空着。", examples=["开发 2", None]),
        col("管理方式", "text", 11, "名单：任务安排到具体的人。人数：只写几个人，不点名。不填按名单。", pick=["名单", "人数"], examples=["名单", "人数"]),
        col("总人数", "num", 10, "只有“人数”方式的组要填：今天起有几个人，可以写一位小数。", examples=[None, 5]),
        col("以后的人数", "text", 24, "“人数”方式的组以后会变的才填，写成“2027-04-01 起 4.5 人”，几段用“、”隔开。", examples=[None, "2027-04-01 起 4.5 人"]),
        ident("组"),
    ]),
    "人员": ("先填", "名单。第一次导入必须有这张表，里面至少有一位管理员和一位开发经理或开发组长，可以是同一个人。", [
        col("姓名", "text", 22, "不能重复。真有同名的人，在姓名里加以区分。", True, examples=["【示例】开发 1", "【示例】开发组长甲", "【示例】开发 2"]),
        col("工号", "code", 12, "公司账号登录的要填，不能重复。用文本填写。", examples=["E0001", "E0002", "E0003"]),
        col("角色", "text", 22, "产品、开发、SE、测试、SE 组长、测试组长、开发组长、测试经理、开发经理、管理员。几个用“、”隔开。"
            "进了组的可以不填，按组的类型给。3 级及以上的角色须由管理员导入。", examples=["开发", "开发、开发组长", "开发"]),
        col("组", "text", 20, "所在的组，要在“组”表里。只在一个组的写组名；同时在几个组的用“、”隔开，各组投入写在“成员与投入”表。不进任何组的写“不分组”或空着。",
            pick="组!组名", examples=["开发甲组", "开发甲组", "开发甲组、开发乙组"]),
        col("每天最多投入（%）", "percent", 14, "这个人每天最多能排多少。整天做需求的写 100。不填按 100。", examples=[100, 50, 100]),
        col("到岗日", "date", 13, "从哪天起在职。一直都在的空着。"),
        col("最后在职日", "date", 13, "最后一天在职是哪天。没有离开的空着。只是离开一个组的，在“成员与投入”表写结束日期。"),
        col("在名单中", "text", 11, "不填按“是”。填“否”即移出名单，历史记录保留。", pick=YES),
        ident("人员"),
    ]),
    "成员与投入": ("需要时填", "同时在几个组、只把一部分时间给组里、分时段换组，或者临时支援别的组的人，一段一行。只在一个组、全部投入的不用写。", [
        col("姓名", "text", 16, "要在“人员”表里。", True, "人员!姓名", ["【示例】开发 2", "【示例】开发 2", "【示例】开发 1"]),
        col("组", "text", 16, "投入到哪个组。临时支援的写支援哪个组。", True, "组!组名", ["开发甲组", "开发乙组", "开发乙组"]),
        col("类型", "text", 12, "长期：平时就在这个组。临时支援：一段时间内多给这个组一些，到期恢复。", True, ["长期", "临时支援"], ["长期", "长期", "临时支援"]),
        col("每天投入（%）", "percent", 12, "每天给这个组多少。临时支援写多给多少。一个人各组合计不能超过每天最多投入。", True, examples=[60, 40, 50]),
        col("开始日期", "date", 13, "从哪天起。长期的不填按今天；临时支援必须填。已开始的不能改。", examples=[None, None, date(2027, 3, 15)]),
        col("结束日期", "date", 13, "到哪天为止，含这一天。长期的没有期限就空着；临时支援必须填。", examples=[None, None, date(2027, 3, 26)]),
        col("从哪些组调出", "text", 26, "只有临时支援才填，写成“开发甲组（50%）”，几个用“、”隔开。只在一个组的可以不填。", examples=[None, None, "开发甲组（50%）"]),
        ident("安排"),
    ]),
    "部件": ("再填", "软件由哪些部件组成，各由哪几个组负责。", [
        col("部件", "text", 18, "部件的名字。", True, examples=["【示例】客户端", "【示例】登录服务"]),
        col("项目", "text", 16, "部件属于哪个项目。两个部件同名的，靠它区分。", examples=["手机端", "云服务"]),
        col("开发负责组", "text", 20, "分工时默认派给哪个开发组。几个用“、”隔开。", examples=["开发甲组", "开发甲组"]),
        col("测试负责组", "text", 20, "分工时默认派给哪个测试组。几个用“、”隔开。", examples=["测试一组", "测试一组"]),
        col("测试也须在就绪日前完成", "text", 16, "不填按“否”，测试在封版日前完成即可。例如云侧先于客户端封版的，写“是”。", pick=YES, examples=[None, "是"]),
        col("版本号", "text", 26, "已经有的部件版本，几个用“、”隔开。导入只会加上没有的，不会删。", examples=["5.2、5.3", "1.8"]),
        ident("部件"),
    ]),
    "火车": ("再填", "一列火车就是一条按固定节奏发布的线。", [
        col("火车", "text", 16, "火车的名字，不能重复。", True, examples=["【示例】火车 A"]),
        col("管理人", "text", 20, "负责这列火车班次和排期的人，须有 4 级及以上的角色。几个用“、”隔开。", True, examples=["开发经理甲"]),
        col("发布周期", "text", 18, "写成“每月 25 日”“每月月底”“每周五”“每 2 周的周五”，没有固定节奏的写“手工安排”。", True, examples=["每月 25 日"]),
        col("常用部件", "text", 24, "新加的班次默认带哪些部件。几个用“、”隔开。", examples=["客户端、登录服务"]),
        *rules("火车"), info(), ident("火车"),
    ]),
    "班次": ("再填", "每列火车有哪几班，哪天发布。", [
        col("火车", "text", 16, "要在“火车”表里。", True, "火车!火车", ["【示例】火车 A", "【示例】火车 A"]),
        col("班次", "code", 12, "班次号，同一列火车里不能重复。按文本填写，否则 27.10 会变成 27.1。", True, examples=["3.0", "4.0"]),
        col("发布日", "date", 13, "须为工作日。封版日由看板按测试天数推算。", True, examples=[date(2027, 3, 25), date(2027, 4, 23)]),
        col("类型", "text", 9, "不填按“常规”。补丁班次不影响后面的班次。", pick=["常规", "补丁"], examples=["常规", None]),
        col("修复班次", "code", 11, "补丁班次修的是哪一班，写班次号。"),
        col("封版日", "date", 13, "要自己定封版日的才填。空着的由看板推算。"),
        *rules("班次"),
        col("不发车原因", "text", 18, "这一班不发车时填写原因。已有交付目标的班次不能改为不发车。"),
        col("备注", "text", 20, "要让大家知道的事，选填。"),
        info(), ident("班次"),
    ]),
    "班次部件": ("再填", "每一班各部件用哪个版本。新加的班次会自动带上火车的常用部件，这里只写版本，或者多出来的部件。", [
        col("火车", "text", 16, "要在“火车”表里。", True, "火车!火车", ["【示例】火车 A", "【示例】火车 A"]),
        col("班次", "code", 12, "要在“班次”表里。", True, "班次!班次", ["3.0", "3.0"]),
        col("部件", "text", 18, "要在“部件”表里。", True, "部件!部件", ["客户端", "登录服务"]),
        col("版本号", "code", 14, "这一班用的部件版本，照正式的写法原样填。还没定的空着。", examples=["5.2", "1.8"]),
        col("封版前就绪天数", "int", 16, "只有这个部件要提前的才填，单位是工作日。", examples=[None, 2]),
    ]),
    "需求": ("最后填", "要做的事，一行一条。新写的排在已有的后面，先后在看板里调。", [
        col("需求", "text", 28, "需求的名字，不能重复。", True, examples=["【示例】扫码登录", "【示例】整理旧文档"]),
        col("RR 号", "code", 14, "正式的需求单号。还没有的空着，封版以前补上。", examples=["RR-1001", None]),
        col("类型", "text", 11, "不填按“需求”。", pick=["需求", "专项", "临时事务"], examples=["需求", "临时事务"]),
        col("提出人", "text", 14, "姓名，要在“人员”表里。", pick="人员!姓名", examples=["产品甲", "产品甲"]),
        col("提出日期", "date", 13, "不填按今天，不能晚于今天。", examples=[date(2027, 2, 22), date(2027, 2, 22)]),
        col("紧急程度", "text", 11, "只供排期时参考。写“紧急”“固定日期”的要填理由。", pick=["紧急", "固定日期", "普通", "技术改进"], examples=["普通", None]),
        col("紧急理由", "text", 22, "为什么紧急，或者为什么日期不能动。"),
        col("不随火车", "text", 11, "写“是”的不跟班次走，只看要求完成日期。不填按“否”。", pick=YES, examples=["否", "是"]),
        col("要求完成日期", "date", 14, "只有不随火车的才填。随火车的写在“交付目标”表的期望里。", examples=[None, date(2027, 3, 31)]),
        col("说明", "text", 36, "要做成什么样，选填。", examples=["支持扫码登录电脑端", None]),
        info(), ident("需求"),
    ]),
    "交付目标": ("最后填", "一条需求在哪几列火车上交付，一列一行。这里没写的需求，看板会先建一项同名的交付内容。", [
        col("需求", "text", 28, "要在“需求”表里。", True, "需求!需求", ["【示例】扫码登录", "【示例】扫码登录"]),
        col("交付内容", "text", 22, "一条需求分几块交付的才填。不填就是整条需求。"),
        col("火车", "text", 16, "在哪列火车上交付。还没定的空着。", pick="火车!火车", examples=["火车 A", "火车 B"]),
        col("期望班次", "code", 12, "产品希望赶上哪一班。和期望日期只填一个。", pick="班次!班次", examples=["3.0", None]),
        col("期望日期", "date", 13, "产品希望哪天以前发布。和期望班次只填一个。", examples=[None, date(2027, 4, 30)]),
        col("计划班次", "code", 12, "确定的班次，由这列火车的管理人填写。填写后视为已与产品协商一致。", pick="班次!班次", examples=["3.0", None]),
        col("需要测试", "text", 11, "不填的，需求按“是”，专项和临时事务按“否”。", pick=YES, examples=["是", None]),
        info(), ident("交付目标"),
    ]),
    "任务": ("最后填", "分工到组，安排到人，一行一项。只分到组的，填到“负责组”即可，组长接单时再估工作量、安排人。做完的不用写。", [
        col("需求", "text", 26, "要在“需求”表里。", True, "需求!需求", ["【示例】扫码登录", "【示例】扫码登录"]),
        col("交付内容", "text", 18, "只给其中几项内容做的才填，几个用“、”隔开。空着就是全部。"),
        col("火车", "text", 16, "只给其中几列火车做的才填，几个用“、”隔开。空着就是全部。"),
        col("阶段", "text", 10, "设计派给 SE 组，开发派给开发组，测试派给测试组。配合测试、返修在看板里办。", True, ["设计", "开发", "测试"], ["开发", "测试"]),
        col("任务", "text", 24, "任务的名字。", True, examples=["客户端开发", "扫码登录测试"]),
        col("部件", "text", 16, "改的是哪个部件，要在“部件”表里。", pick="部件!部件", examples=["客户端", None]),
        col("SR、AR 单号", "code", 20, "对应的正式单号，要在“SR和AR”表里。几个用“、”隔开。", examples=["AR-3001", None]),
        col("负责组", "text", 16, "派给哪个组。写了人员的可以不填。", pick="组!组名", examples=["开发甲组", "测试一组"]),
        col("工作量（人天）", "num", 12, "一共要多少人天。还没估的空着，安排了人的必须填。", examples=[5, 3]),
        col("人员", "text", 24, "须为负责组的成员，或者正在支援这个组的人。几个用“、”隔开，第一位是负责人。有人投入不一样的，在后面写明，例如“开发 2（60%）”。", examples=["开发 1", None]),
        col("人数", "int", 9, "按“人数”管理的组必须填。按名单管理的组，定了几个人、还没全点名的才填。", examples=[None, 1]),
        col("每天投入（%）", "percent", 12, "每个人每天花多少在这上面。不填按 100。", examples=[100, 50]),
        col("计划开始日期", "date", 14, "不能早于今天。空着的由看板按前面的任务推算。", examples=[date(2027, 3, 8), None]),
        col("实际开始日", "date", 14, "任务已开始的填这一列，不填计划开始日期。"),
        col("剩余工作量（人天）", "num", 13, "任务已开始的必须填写：剩余多少人天。"),
        col("剩余更新日期", "date", 14, "剩余工作量是哪天早上估的。不填按今天。"),
        info(), ident("任务"),
    ]),
    "请假": ("需要时填", "请假的人这几天不算产能。", [
        col("姓名", "text", 16, "要在“人员”表里。", True, "人员!姓名", ["【示例】开发 1"]),
        col("开始日期", "date", 13, "从哪天起。", True, examples=[date(2027, 3, 15)]),
        col("结束日期", "date", 13, "到哪天为止，含这一天。", True, examples=[date(2027, 3, 17)]),
        col("原因", "text", 24, "本人、所在组的组长和 3 级及以上能看到，别人只看到“不在”。", examples=["年假"]),
        ident("请假"),
    ]),
    "需求外工作": ("需要时填", "占人、但不属于哪条需求的事，比如值班、支持。也可以给一个组留出机动人力。", [
        col("工作内容", "text", 24, "是什么事。", True, examples=["【示例】线上值班", "【示例】留给紧急需求"]),
        col("类型", "text", 13, "不填按“需求外工作”。机动人力只能写组。", pick=["需求外工作", "机动人力"], examples=[None, "机动人力"]),
        col("人员", "text", 16, "一行写一个人。只在一个组的，写了人就不用写组。", pick="人员!姓名", examples=["开发 1", None]),
        col("组", "text", 16, "占的是整个组的人力时写组。人员同时在几个组的，写占用哪个组的投入。", pick="组!组名", examples=[None, "开发甲组"]),
        col("人数", "num", 9, "写组的才填，占几个人。不填按 1。", examples=[None, 2]),
        col("每天投入（%）", "percent", 12, "每个人每天花多少。不填按 100。", examples=[50, 100]),
        col("总人天", "num", 10, "写组的才能填，平摊到起止日期里的每个工作日。填了它，就不填人数和每天投入。"),
        col("开始日期", "date", 13, "从哪天起。", True, examples=[date(2027, 3, 8), date(2027, 3, 1)]),
        col("结束日期", "date", 13, "到哪天为止，含这一天。", True, examples=[date(2027, 3, 12), date(2027, 3, 31)]),
        ident("工作"),
    ]),
    "SR和AR": ("需要时填", "正式的 SR、AR 单据。接入了 DevOps 的不用填，由看板引入。", [
        col("类型", "text", 9, "SR 或 AR。", True, ["SR", "AR"], ["SR", "AR"]),
        col("单号", "code", 14, "正式单号，不能重复。", True, examples=["SR-2001", "AR-3001"]),
        col("名称", "text", 28, "单据的名字。", True, examples=["【示例】扫码登录", "【示例】客户端扫码"]),
        col("上级单号", "code", 14, "SR 写 RR 号，AR 写 SR 号。AR 必须填。", examples=["RR-1001", "SR-2001"]),
        col("需求", "text", 24, "SR 属于哪条需求。上级 RR 号对得上的可以不填。AR 不用填。", pick="需求!需求", examples=["扫码登录", None]),
        col("交付内容", "text", 18, "需求分几块交付的，写 SR 属于哪一块。"),
        col("部件", "text", 16, "改的是哪个部件。", pick="部件!部件", examples=[None, "客户端"]),
        col("版本号", "code", 12, "部件版本。", examples=[None, "5.2"]),
        col("开发人员", "text", 18, "AR 上写的开发人员，只记下来，不会安排人。几个用“、”隔开。", examples=[None, "开发 1"]),
        col("测试人员", "text", 18, "AR 上写的测试人员，只记下来，不会安排人。几个用“、”隔开。"),
        col("工作量", "num", 10, "AR 上写的工作量，只供参考。", examples=[None, 5]),
        col("单位", "text", 9, "工作量的单位。不填按人天。", examples=[None, "人天"]),
    ]),
}

STEPS = [
    ("先填", "名单", "谁在哪个组、什么角色。填完可以先单独导入。"),
    ("再填", "火车和班次", "有哪几列火车、各班哪天发布、用哪个部件版本。可以单独导入。"),
    ("最后填", "需求和任务", "要做什么、赶哪一班、派给谁。可以边用边补。"),
    ("需要时填", "其他", "没有就空着。"),
]
RULES = [
    "每张表第一行是表头，表名和表头不要改。鼠标停在表头上，能看到这一列怎么填。",
    "带“*”的必填，其他的不知道就空着。标着“不用填”的灰色列，是看板导出时写的。",
    f"以“{EXAMPLE}”开头的行是例子，不会导入，看完可以删掉。",
    "日期写成 2027-03-04。单号、班次号、版本号按文本填写，否则 27.10 会变成 27.1。",
    "几个人、几个组写在一格里的，用“、”隔开。",
    "一次可以只填几张表。空着的表、文件里没有的行，都不影响看板里已有的数据。",
    "留空的格子不会清除已有内容。需要清空或删除的，请在看板中操作。",
]
LATER = [
    "改已有的数据，先从看板导出，在导出的文件里改，再导回来。“编号”列用来对应看板中的记录，请勿修改。",
    "导出以后别人又改过的，导入时会逐条提醒，默认保留看板里的。",
    "已开始的任务、已上车或已发布的内容，不能用文件修改，请在看板中修改。",
    "组间借调在看板中登记和调整，不用这份文件。借调落实到人的投入会导出在“成员与投入”表里，只供查看。",
    "先用“只校验”看一遍问题，不用登录，也不会写进看板。",
    "从另一套看板导出的文件也能导入，按姓名、名称对应，不看“编号”。",
    "1.x 的模板已停用，请使用本模板。",
]


def height(text, width):
    """中文一个字约占两格，按列宽估要几行。"""
    size = sum(2 if ord(ch) > 0x2E80 else 1 for ch in text)
    return max(1, -(-size // max(1, int(width * 0.95)))) * 16 + 4


def build_guide(ws):
    widths = [14, 14, 62, 30]
    for index, width in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(index)].width = width
    row = 1

    def put(cells, bold=False, fill=None, size=11, merge=False):
        nonlocal row
        for index, text in enumerate(cells, 1):
            cell = ws.cell(row, index, text)
            cell.font, cell.alignment = Font(name=FONT, bold=bold, size=size), WRAP
            if fill:
                cell.fill = fill
            if not merge:
                cell.border = BOX
        if merge:
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=len(widths))
            ws.row_dimensions[row].height = max(size + 10, height(cells[0], sum(widths)))
        else:
            ws.row_dimensions[row].height = max(height(str(text), width) for text, width in zip(cells, widths))
        row += 1

    put(["看板数据模板 · 填写说明"], bold=True, size=16, merge=True)
    put(["第一次用，从“组”和“人员”两张表填起。填好这两张就能先导入，后面的可以慢慢补。"], merge=True)
    row += 1
    put(["先填哪张"], bold=True, size=13, merge=True)
    put(["什么时候填", "表", "写什么", "必填的列"], bold=True, fill=FILL["不用填"])
    for step, title, why in STEPS:
        put([f"{step}：{title}。{why}"], bold=True, fill=FILL[step], merge=True)
        for name, (when, what, columns) in SHEETS.items():
            if when != step:
                continue
            put([step, name, what, "、".join(one["head"] for one in columns if one["must"])])
            ws.cell(row - 1, 2).hyperlink = Hyperlink(ref=f"B{row - 1}", location=f"'{name}'!A1")
            ws.cell(row - 1, 2).font = Font(name=FONT, color="0563C1", underline="single")
    for title, lines in (("怎么填", RULES), ("以后怎么改", LATER)):
        row += 1
        put([title], bold=True, size=13, merge=True)
        for index, line in enumerate(lines, 1):
            put([f"{index}. {line}"], merge=True)
    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation, ws.page_setup.fitToHeight = "landscape", 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True


FORMAT = {"code": "@", "text": "@", "info": "@", "date": "yyyy-mm-dd", "int": "0", "num": "General", "percent": "0"}


def check_for(column):
    """这一列的下拉和检查。"""
    pick, kind, head = column["pick"], column["kind"], column["head"]
    if isinstance(pick, list):
        return DataValidation(type="list", formula1=f'"{",".join(pick)}"', allow_blank=True, showErrorMessage=True,
                              errorTitle=head, error=f"只能填：{'、'.join(pick)}")
    if pick:
        sheet, source = pick.split("!")
        letter = get_column_letter([one["head"] for one in SHEETS[sheet][2]].index(source) + 1)
        # 从别的表里挑，也可以自己写：导入时再查有没有
        return DataValidation(type="list", formula1=f"'{sheet}'!${letter}$2:${letter}${ROWS}", allow_blank=True, showErrorMessage=False)
    if kind == "date":
        return DataValidation(type="date", operator="between", formula1=DAYS[0], formula2=DAYS[1],
                              allow_blank=True, showErrorMessage=True, errorTitle=head, error="请填日期，写成 2027-03-04")
    if kind in ("int", "num", "percent"):
        top = 100 if kind == "percent" else 9999
        return DataValidation(type="whole" if kind == "int" else "decimal", operator="between", formula1="0", formula2=str(top),
                              allow_blank=True, showErrorMessage=True, errorTitle=head,
                              error="请填 0～100 的数字" if kind == "percent" else f"请填{'整数' if kind == 'int' else '数字'}，不能是负数")
    return None


def build_sheet(wb, name, when, what, columns):
    ws = wb.create_sheet(name)
    ws.sheet_properties.tabColor = TAB[when]
    count = max(len(one["examples"]) for one in columns)
    for index, column in enumerate(columns, 1):
        letter, blank = get_column_letter(index), column["note"].startswith(SKIP)
        # 整列的格式：没填过的格子也是文本或日期
        ws.column_dimensions[letter].width = column["width"]
        ws.column_dimensions[letter].number_format = FORMAT[column["kind"]]
        ws.column_dimensions[letter].font = Font(name=FONT)
        head = ws.cell(1, index, f"* {column['head']}" if column["must"] else column["head"])
        head.number_format = "General"
        head.font = Font(name=FONT, bold=True, color="C00000" if column["must"] else "808080" if blank else "000000")
        head.fill, head.border = FILL["不用填" if blank else when], BOX
        head.alignment = Alignment(wrap_text=True, vertical="center", horizontal="center")
        note = Comment(f"{'必填。' if column['must'] else ''}{column['note']}", "capboard")
        note.width, note.height = 300, 40 + height(note.text, 36)
        head.comment = note
        for row in range(count):
            value = column["examples"][row] if row < len(column["examples"]) else None
            cell = ws.cell(row + 2, index, value)
            cell.number_format, cell.alignment = FORMAT[column["kind"]], WRAP
            cell.font = Font(name=FONT, color="808080")
        check = check_for(column)
        if check:
            ws.add_data_validation(check)
            check.add(f"{letter}2:{letter}{ROWS}")
    ws.row_dimensions[1].height = 36
    ws.freeze_panes = "B2"
    ws.page_setup.orientation, ws.page_setup.fitToHeight = "landscape", 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True


def build(*paths):
    wb = Workbook()
    # 上库的文件不留真名
    wb.properties.creator = wb.properties.lastModifiedBy = "capboard"
    wb.properties.title = "看板数据模板"
    wb.active.title = "填写说明"
    build_guide(wb.active)
    for name, (when, what, columns) in SHEETS.items():
        build_sheet(wb, name, when, what, columns)
    wb.active = 0
    for ws in wb:
        # 默认会写一项大纲设置，看板导出时 ExcelJS 把它放错位置，Excel 就打不开了
        ws.sheet_properties.outlinePr = None
    first, *rest = paths
    wb.save(first)
    # 存两次内容会不一样，第二份直接抄
    for path in rest:
        shutil.copyfile(first, path)
    print("已生成", *paths)


if __name__ == "__main__":
    build(*([Path(sys.argv[1])] if len(sys.argv) > 1 else [HERE.parents[1] / "assets" / "template.xlsx", HERE / "输入模板.xlsx"]))
