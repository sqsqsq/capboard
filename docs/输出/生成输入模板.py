# -*- coding: utf-8 -*-
"""生成《输入 Excel 标准模板》：输入模板.xlsx。

列说明和填写指引从同目录的《输入模板说明.md》读取。表结构、样式和公式由本脚本生成：
    python 生成输入模板.py                 # 输出到本文件所在目录
    python 生成输入模板.py 输出路径.xlsx
只依赖 openpyxl 和标准库。工作日表和日历参考的日期都由下面的常量按规则算出来。
"""
import math
import re
import sys
from datetime import date, timedelta
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation

# ============ 常量：节假日（国办发明电〔2026〕10 号，2027 年） ============
HOLIDAYS = [  # 放假的日期段，含两头
    (date(2027, 1, 1), date(2027, 1, 3)),    # 元旦
    (date(2027, 2, 5), date(2027, 2, 13)),   # 春节
    (date(2027, 4, 3), date(2027, 4, 5)),    # 清明
    (date(2027, 5, 1), date(2027, 5, 5)),    # 劳动节
    (date(2027, 6, 9), date(2027, 6, 9)),    # 端午
    (date(2027, 9, 15), date(2027, 9, 15)),  # 中秋
    (date(2027, 10, 1), date(2027, 10, 7)),  # 国庆
]
WORK_WEEKENDS = [  # 调休上班的周六、周日
    date(2027, 1, 31), date(2027, 2, 14), date(2027, 5, 8), date(2027, 9, 26), date(2027, 10, 9),
]
# 工作日表的范围。2026 年 12 月没有节假日和调休上班日（已确认），按周一到周五算。
WORKDAY_FIRST, WORKDAY_LAST = date(2026, 12, 1), date(2027, 12, 31)

# ============ 常量：日历规则的默认参数（说明文档第 8 节） ============
TRAIN_YEAR = 2027
RELEASE_DAY = 25        # 每月 25 日发布，遇周末或节假日提前到之前最近的工作日
CROWD_DAYS = 4          # 众测包日在发布日前第几个工作日（3 天众测 + 1 天修复）
FULLTEST_DAYS = 3       # 全量测试天数 T
CLOUD_AHEAD = 4         # 云侧各节点比端侧早几个工作日
FULLTEST_MANDAYS = 120  # 全量测试总人天 W
NO_DEPART = {1}         # 班次参数表“是否发车”预置“否”的月份：2027 年 27.01 不发车，第一班是 27.02（2026-12-01 定）
BIMONTHLY = "双月版本"  # 承诺班次的特殊值：只给不走新模式的老需求用（2026-12-03 定）
CAL_NOTES = {           # 日历参考的备注，取自日历第四版
    1: "不发车（2026-12-01 定），这一班以前做完的上 27.02",
    2: "云侧封版在春节前",
    5: "云侧封版是五一后的调休上班日",
    9: "9 月 15 日中秋节，全量测试仍是 3 个工作日",
    10: "云侧封版是国庆后第一个工作日",
}

OUT_NAME = "输入模板.xlsx"
# 各表预设格式、下拉、公式到第几行（辅助列公式：事务 300 行，并行占用 100 行）
LAST_ROW = {"事务": 300, "人员": 300, "请假和借调": 300, "并行占用": 100, "班次参数": 100}
DATE_MIN, DATE_MAX = date(2020, 1, 1), date(2099, 12, 31)  # 日期列的数据验证范围

# ============ 样式 ============
FILL = {name: PatternFill("solid", fgColor=rgb) for name, rgb in {
    "产品": "DDEBF7",      # 浅蓝
    "开发组长": "E2EFDA",  # 浅绿
    "测试经理": "FCE4D6",  # 浅橙
    "开发经理": "E4DFEC",  # 浅紫
    "辅助": "D9D9D9",      # 灰，表头
    "辅助格": "F2F2F2",    # 浅灰，辅助列的数据格
    "标题": "EDEDED",
}.items()}
RED = "C00000"
LIGHT_RED = "FFC7CE"  # 条件格式标红：红字加浅红底
THIN = Side(style="thin", color="BFBFBF")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP = Alignment(wrap_text=True, vertical="top")
TOP = Alignment(vertical="top")  # 数据格统一顶端对齐，换行的格子撑高一行时不错位
HEAD_ALIGN = Alignment(wrap_text=True, vertical="center", horizontal="center")
DATE_FMT = "yyyy-mm-dd"
LINE_PT = 16  # 每行文字大约的行高（磅）

# ============ 公式（说明文档第 11 节），{r} 换成行号 ============
WD_NAME = "工作日表"
WD_NAME_REF = "OFFSET(工作日!$A$2,0,0,COUNT(工作日!$A:$A),1)"
# 某个版本号在班次参数表里“是否发车”是“否”。按版本号找行，两边版本号都是文本；找不到或空着按“是”（D-48）
NOT_DEPART = 'IFERROR(INDEX(班次参数!$I:$I,MATCH({v},班次参数!$A:$A,0)),"")="否"'
TX_FORMULAS = {
    "Z": '=IF(OR(L{r}="",M{r}=""),"",L{r}*M{r})',
    "AA": '=IF(OR(L{r}="",M{r}="",Q{r}=""),"",L{r}*(M{r}+Q{r}))',
    "AB": '=IF(OR(P{r}="",Q{r}=""),"",P{r}*Q{r})',
    "AC": '=IF(AND(W{r}="",N{r}=""),"",IF(OR(NOT(ISNUMBER(IF(W{r}<>"",W{r},N{r}))),AND(S{r}<>"",NOT(ISNUMBER(S{r})))),"日期格式不对",IF(AND(S{r}="",IF(W{r}<>"",W{r},N{r})<INDEX(工作日表,1)),"早于工作日表",IFERROR(INDEX(工作日表,MAX(COUNTIF(工作日表,"<"&IF(W{r}<>"",W{r},N{r})),IF(S{r}="",0,COUNTIF(工作日表,"<="&S{r})))+1),"超出工作日表"))))',
    "AD": '=IF(OR(NOT(ISNUMBER(AC{r})),M{r}="",M{r}=0),"",IFERROR(INDEX(工作日表,COUNTIF(工作日表,"<"&AC{r})+M{r}),"超出工作日表"))',
    "AE": '=IF(OR(NOT(ISNUMBER(AC{r})),M{r}="",Q{r}="",M{r}+Q{r}=0),"",IFERROR(INDEX(工作日表,COUNTIF(工作日表,"<"&AC{r})+M{r}+Q{r}),"超出工作日表"))',
    # 承诺班次是“双月版本”的直接显示它；其余读日历参考 I 列“上车班次”：不发车的班次那一行写的是后面最近一个发车的班次
    "AF": '=IF(X{r}="' + BIMONTHLY + '","' + BIMONTHLY + '",IF(NOT(ISNUMBER(AE{r})),"",IFERROR(INDEX(日历参考!$I$2:$I$13,COUNTIF(日历参考!$C$2:$C$13,"<"&AE{r})+1),"27.12 之后")&IF(I{r}="是","（云侧另核）","")))',
    # 承诺班次选到不发车的班次时有字；“双月版本”在班次参数表里找不到，按发车算，空着。
    # X 列的条件格式只看这一列（同表引用，老版本 WPS 也稳）
    "AG": '=IF(X{r}="","",IF(' + NOT_DEPART.replace("{v}", "X{r}") + ',"不发车，改选后面的班次",""))',
}
# 日历参考 I 列“上车班次”，自底向上：这一班不发车取下一行，最后一行不发车是“27.12 之后”
CAL_BOARD = '=IF(' + NOT_DEPART.replace("{v}", "$A{r}") + ',{next},$A{r})'
PAR_FORMULAS = {
    "H": '=IF(OR(D{r}="",E{r}=""),"",COUNTIFS(工作日表,">="&D{r},工作日表,"<="&E{r}))',
    "I": '=IF(OR(H{r}="",F{r}="",H{r}=0),"",ROUNDUP(F{r}/H{r},0))',
}

# ============ 列定义（说明文档第 4～10 节） ============
# kind：text 文字；wrap 长文字；textfmt 文本格式；date 日期；int 整数；num 数字；list 下拉；
#       fx 公式；fxdate 公式（日期）；fixed 不用填的固定值。opts：下拉选项或来源，int/num 的下限。
# role：事务表表头的底色。必填（列名前加“*”、红字）= “必填”一栏以“是”开头。
def col(name, who, req, meaning, fmt, ex, w, kind="text", opts=None, role=None):
    return dict(name=name, who=who, req=req, meaning=meaning, fmt=fmt, ex=ex, w=w, kind=kind, opts=opts, role=role,
                star=req.startswith("是"))


def layout(name, w, kind="text", opts=None, role=None, star=False):
    return dict(name=name, w=w, kind=kind, opts=opts, role=role, star=star)


# 承诺班次的下拉：预置的 12 个班次加“双月版本”。写成固定列表，因为下拉的来源只能是一段连续的格子或一串文字
TRAINS_LIST = [f"{TRAIN_YEAR % 100}.{m:02d}" for m in range(1, 13)] + [BIMONTHLY]
PEOPLE_LIST = "OFFSET(人员!$A$2,0,0,COUNTA(人员!$A:$A)-1,1)"
AUX = "辅助（公式）"
AUX_FMT = "公式，不要改；工具不读"

SHEETS = {
    '事务': [
        layout('编号', 10, 'textfmt'),
        layout('名称', 26, 'wrap', role='产品', star=True),
        layout('类型', 8, 'list', ['需求', '专项', '穿刺'], '产品', star=True),
        layout('提出人', 10, role='产品', star=True),
        layout('提出日期', 12, 'date', role='产品', star=True),
        layout('紧急程度', 10, 'list', ['紧急', '固定日期', '普通', '技术改进'], '产品', star=True),
        layout('期望上线日期', 12, 'date', role='产品'),
        layout('理由', 24, 'wrap', role='产品'),
        layout('是否涉及云侧', 8, 'list', ['是', '否'], '产品', star=True),
        layout('外部依赖', 20, 'wrap', role='产品'),
        layout('依赖就绪日期', 12, 'date', role='产品'),
        layout('并行开发人数', 8, 'int', 1, '开发组长'),
        layout('每人开发天数', 8, 'int', 0, '开发组长'),
        layout('最早可开工日期', 12, 'date', role='开发组长'),
        layout('开发人员', 18, 'wrap', role='开发组长'),
        layout('测试人数', 8, 'int', 1, '测试经理'),
        layout('每人测试天数', 8, 'int', 0, '测试经理'),
        layout('测试人员', 16, 'wrap', role='测试经理'),
        layout('剩余天数更新日期', 12, 'date', role='开发组长'),
        layout('负责组', 8, role='开发经理'),
        layout('状态', 8, 'list', ['排队', '退回', '已接纳', '进行中', '已完成', '已取消'], '开发经理'),
        layout('排队顺序', 8, 'int', 1, '开发经理'),
        layout('开工日期', 12, 'date', role='开发经理'),
        layout('承诺班次', 9, 'list', TRAINS_LIST, '开发经理'),
        layout('备注', 18, 'wrap', role='开发经理'),
        layout('开发工作量（人天）', 10, 'fx', role='辅助'),
        layout('开发占用人天', 9, 'fx', role='辅助'),
        layout('测试占用人天', 9, 'fx', role='辅助'),
        layout('起算日', 12, 'fxdate', role='辅助'),
        layout('开发完成日', 12, 'fxdate', role='辅助'),
        layout('预计完成日', 12, 'fxdate', role='辅助'),
        layout('候选月班', 14, 'fx', role='辅助'),
        layout('承诺班次检查', 14, 'fx', role='辅助'),
    ],
    '人员': [
        layout('姓名', 18, 'wrap', star=True),
        layout('工号', 10, 'textfmt'),
        layout('所在池', 9, 'list', ['SE', '开发', '测试', '不占池'], star=True),
        layout('所在组', 10),
        layout('入池日期', 12, 'date'),
        layout('离池日期', 12, 'date'),
        layout('工具角色', 24, 'wrap'),
    ],
    '请假和借调': [
        layout('姓名', 18, 'list', PEOPLE_LIST, star=True),
        layout('开始日期', 12, 'date', star=True),
        layout('结束日期', 12, 'date', star=True),
        layout('说明', 24, 'wrap'),
    ],
    '并行占用': [
        layout('类型', 10, 'list', ['问题处理', '公共事务', '缓冲', '专项', '穿刺'], star=True),
        layout('名称', 22, 'wrap'),
        layout('所在池', 8, 'list', ['开发', '测试'], star=True),
        layout('开始日期', 12, 'date', star=True),
        layout('结束日期', 12, 'date', star=True),
        layout('总人天', 9, 'num', 'gt0', star=True),
        layout('说明', 24, 'wrap'),
        layout('工作日数', 9, 'fx', role='辅助'),
        layout('折算人数', 9, 'fx', role='辅助'),
    ],
    '班次参数': [
        layout('版本号', 9, 'textfmt', star=True),
        layout('发布日', 12, 'date'),
        layout('众测天数', 9, 'int', 1),
        layout('全量测试天数', 10, 'int', 1),
        layout('云侧提前天数', 10, 'int', 1),
        layout('全量测试总人天', 11, 'num', 'ge0'),
        layout('开发修问题总人天', 11, 'num', 'ge0'),
        layout('备注', 24, 'wrap'),
        layout('是否发车', 9, 'list', ['是', '否']),
    ],
    '日历参考': [
        col('版本号', '不用填', '—', '班次', '文本', '27.03', 9, 'fixed'),
        col('云侧封版日', '不用填', '—', '下班前云侧改动合入截止', '日期，按规则算出', '2027-03-09', 12, 'fixed'),
        col('端侧封版日', '不用填', '—', '下班前需求合入截止。候选月班的公式读这一列，位置不要动。云侧众测就是这一天', '日期，按规则算出', '2027-03-15', 12, 'fixed'),
        col('全量测试开始', '不用填', '—', '全量测试第一天', '日期，按规则算出', '2027-03-16', 12, 'fixed'),
        col('全量测试结束', '不用填', '—', '全量测试最后一天', '日期，按规则算出', '2027-03-18', 12, 'fixed'),
        col('众测包日', '不用填', '—', '打众测包，众测第 1 天。云侧发布就是这一天', '日期，按规则算出', '2027-03-19', 12, 'fixed'),
        col('发布日', '不用填', '—', '这一班发布', '日期，按规则算出', '2027-03-25', 12, 'fixed'),
        col('备注', '不用填', '—', '第四版日历里的说明；27.01 写“不发车”。生成时写好的，不跟着是否发车变，发不发车看上车班次', '文字', '（空）', 30, 'fixed'),
        col('上车班次', '不用填', '—', '预计完成日落在这一班封版日以前（含）、上一班封版日以后的事务上哪一班。公式读班次参数表的“是否发车”（空着按“是”）：发车的就是这一班；不发车的取下一行，也就是后面最近一个发车的班次（27.01 取 27.02）；27.12 不发车时是“27.12 之后”。班次参数表改了是否发车，这一列跟着变。候选月班的公式读这一列，位置和行的顺序都不要动', '公式，不要改', '27.03', 9, 'fx'),
    ],
    '工作日': [
        col('日期', '不用填', '—', '全部工作日。公式只读这一列，从第 2 行起，不能有空行', '日期', '2027-01-31', 12, 'fixed'),
        col('星期', '不用填', '—', '这一天是星期几', '文字', '周日', 8, 'fixed'),
        col('说明', '不用填', '—', '调休上班的周末写“调休上班”', '文字', '调休上班', 12, 'fixed'),
    ],
}

# ============ 示例行（说明文档各节的示例） ============
D = date
EXAMPLES = {
    "事务": [
        {"B": "【示例】小需求 A", "C": "需求", "D": "产品甲", "E": D(2026, 12, 1), "F": "普通", "I": "否",
         "L": 1, "M": 8, "O": "【示例】开发甲", "P": 1, "Q": 3, "R": "【示例】测试甲",
         "T": "甲组", "U": "已接纳", "W": D(2027, 1, 4), "X": "27.02"},
        {"B": "【示例】15 人天的新事务", "C": "需求", "D": "产品甲", "E": D(2027, 3, 3), "F": "普通", "I": "否",
         "L": 3, "M": 5, "N": D(2027, 3, 4), "P": 1, "Q": 3, "T": "甲组", "U": "排队", "V": 1},
        {"B": "【示例】大需求 C", "C": "需求", "D": "产品甲", "E": D(2026, 12, 1), "F": "普通", "I": "否",
         "L": 3, "M": 50, "P": 1, "Q": 17, "T": "甲组", "U": "已接纳", "W": D(2027, 1, 4), "X": "27.04", "Y": "1 月开工，2 月 15 日前做不完"},
        {"B": "【示例】年度专项", "C": "专项", "D": "开发经理甲", "E": D(2026, 12, 1),
         "L": 1, "M": 248, "Q": 0, "T": "甲组", "U": "已接纳", "W": D(2027, 1, 4), "Y": "1 人全年"},
    ],
    "人员": [
        {"A": "【示例】开发甲", "C": "开发", "D": "甲组", "G": "开发、开发组长"},
        {"A": "【示例】SE 甲", "C": "SE"},
        {"A": "【示例】测试甲", "C": "测试"},
        {"A": "【示例】产品甲", "C": "不占池", "G": "产品"},
    ],
    "请假和借调": [
        {"A": "【示例】开发甲", "B": D(2027, 2, 1), "C": D(2027, 2, 4), "D": "年假"},
        {"A": "【示例】测试甲", "B": D(2027, 3, 1), "C": D(2027, 3, 31), "D": "借调到其他部门"},
    ],
    "并行占用": [
        {"A": "问题处理", "B": "【示例】1 月问题处理", "C": "开发", "D": D(2027, 1, 1), "E": D(2027, 1, 31), "F": 50, "G": "开发经理按月估"},
        {"A": "缓冲", "B": "【示例】缓冲", "C": "开发", "D": D(2027, 1, 4), "E": D(2027, 2, 15), "F": 135, "G": "示例：留 5 个开发的整段人力；实际按要留的人数填"},
    ],
}

# ============ 从第二版说明读取填写文字，沿用模板的表头和校验位置 ============
def guide_table(section, header):
    lines = iter(section.splitlines())
    title = next(line for line in lines if line.startswith(header))
    next(lines)  # Markdown 分隔行
    # 说明里的修订注（如“（2026-12-14 改，D-166；原为必填）”）只留在说明里，不进表
    split = lambda line: tuple(re.sub(r"（[^（）]*\d{4}-\d{2}-\d{2} ?[改加][^（）]*D-\d+[^（）]*）", "", cell).strip()
                               for cell in line.strip("|").split("|"))
    rows = [split(title)]
    for line in lines:
        if not line.startswith("|"):
            break
        rows.append(split(line))
    return rows


spec = Path(__file__).with_name("输入模板说明.md").read_text(encoding="utf-8")
sections = re.split(r"^## (\d+)\. [^\n]+$", spec, flags=re.MULTILINE)
text = dict(zip(sections[1::2], sections[2::2]))
for number, sheet in enumerate(("事务", "人员", "请假和借调", "并行占用", "班次参数"), 4):
    descriptions = guide_table(text[str(number)], "| 列 | 列名 |")[1:]
    columns = SHEETS[sheet]
    if len(descriptions) != len(columns):
        raise ValueError(f"{sheet}的列数和说明不一致")
    for index, (column, description) in enumerate(zip(columns, descriptions), 1):
        letter, name, who, req, meaning, fmt, example = description
        if letter != get_column_letter(index) or name != column["name"]:
            raise ValueError(f"{sheet}的第 {index} 列和说明不一致")
        column.update(who=who, req=req, meaning=meaning, fmt=fmt, ex=example)

role_note = SHEETS["人员"][6]
role_note["meaning"] += ("。新加的人空着按所在池默认：SE、开发、测试；不占池没有默认。"
                        "至少一个 5 级和一个 4 级的人可以是同一个，填离池日期的人不算。"
                        "库里已有人员后，修改工具角色须 5 级。")

GUIDE_INTRO = text["1"].strip().split("\n\n")
GUIDE_OVERVIEW = [(no, sheet, what, who, imp) for no, sheet, _, what, who, imp in guide_table(text["2"], "| 序号 | 表 |")]
GUIDE_COLORS = [
    ("产品", "产品蓝", "B～K：需求卡；改自己提的需求卡要 1 级，改别人的要 4 级"),
    ("开发组长", "开发组长绿", "L～O：开发估算、人员；S：填了剩余天数才填。导入后在承接上改剩余天数（本人且至少 2 级，代改 3 级）"),
    ("测试经理", "测试经理橙", "P～R：测试估算、人员；导入后的分配要 3 级"),
    ("开发经理", "开发经理紫", "T～Y：负责组到备注；接纳、改承诺要 3 级，排队顺序、录老工作要 4 级"),
    ("辅助", "辅助列（灰）", "Z～AG：公式，不要改，工具不读"),
    (None, "不用填（无底色）", "A：编号，工具生成"),
]
GUIDE_RULES = guide_table(text["2"], "| 约定 | 内容 |")
GUIDE_ERRORS = guide_table(text["3"], "| 常见错误 |")


# ============ 日历计算 ============
def days(first, last):
    d = first
    while d <= last:
        yield d
        d += timedelta(1)


def workdays():
    off = {d for a, b in HOLIDAYS for d in days(a, b)}
    extra = set(WORK_WEEKENDS)
    return [d for d in days(WORKDAY_FIRST, WORKDAY_LAST) if d in extra or (d.weekday() < 5 and d not in off)]


def train_name(m):
    return f"{TRAIN_YEAR % 100}.{m:02d}"


def train_calendar(wd):
    """按说明文档第 8 节第 1～4 步和默认参数，算出 12 个月度班次的日期（日历参考 A～H 列）。"""
    rows = []
    for m in range(1, 13):
        release = max(d for d in wd if d <= date(TRAIN_YEAR, m, RELEASE_DAY))
        crowd_i = wd.index(release) - CROWD_DAYS
        seal_i = crowd_i - FULLTEST_DAYS - 1
        rows.append((train_name(m), wd[seal_i - CLOUD_AHEAD], wd[seal_i],
                     wd[crowd_i - FULLTEST_DAYS], wd[crowd_i - 1], wd[crowd_i], release, CAL_NOTES.get(m, "")))
    return rows


def boarding(names, not_depart):
    """照日历参考 I 列公式的逻辑算上车班次：自底向上，不发车取下一行，最后一行不发车是“27.12 之后”。"""
    out, nxt = [], f"{names[-1]} 之后"
    for name in reversed(names):
        nxt = nxt if name in not_depart else name
        out.append(nxt)
    return out[::-1]


def self_check(wd, cal):
    """2027 年的已知结果（日历第四版）。换年份时同步改这里。"""
    assert len(wd) == 271 and sum(d.year == 2027 for d in wd) == 248, "工作日数和日历第四版对不上"
    assert all(13 <= r[2].day <= 15 for r in cal), "封版日应落在 13～15 日"
    assert [r[6].day for r in cal] == [25, 25, 25, 23, 25, 25, 23, 25, 24, 25, 25, 24], "发布日和日历第四版对不上"
    names = [r[0] for r in cal]
    board = boarding(names, {train_name(m) for m in NO_DEPART})  # 按班次参数表的预置值
    assert board[:3] == ["27.02", "27.02", "27.03"] and len(set(board)) == 11, "上车班次应跳过不发车的 27.01，全年发 11 班"
    assert boarding(names, {"27.06", "27.07"})[5] == "27.08" and boarding(names, {"27.12"})[-1] == "27.12 之后"
    assert sum(date(2027, 1, 4) <= d <= cal[1][2] for d in wd) == 27, "1 月 4 日到 27.02 封版应是 27 个工作日"
    assert TRAINS_LIST[:12] == names and len(",".join(TRAINS_LIST)) <= 255, "承诺班次下拉应是 12 个班次加“双月版本”，Excel 限 255 个字"


# ============ 写表的小工具 ============
def text_width(s):
    return sum(2 if ord(ch) > 255 else 1 for ch in str(s))


def est_lines(s, width):
    usable = max(width - 1.5, 1)
    return sum(max(1, math.ceil(text_width(line) / usable)) for line in str(s).split("\n"))


def excel_serial(d):
    return (d - date(1899, 12, 30)).days


def header_comment(c):
    text = (f"谁填：{c['who']}\n是否必填：{c['req']}\n含义：{c['meaning']}\n"
            f"可选值或格式：{c['fmt']}\n示例：{c['ex']}")
    cm = Comment(text, "模板说明")
    cm.width = 320
    cm.height = est_lines(text, 300 / 6) * 15 + 20
    return cm


def validation_for(c):
    kind, opts = c["kind"], c["opts"]
    if kind == "list":
        if isinstance(opts, str):  # 只有请假和借调的姓名取自别的表
            dv = DataValidation(type="list", formula1=opts, allow_blank=True)
            dv.error = "请从下拉里选（取自人员表的姓名）"
        else:
            dv = DataValidation(type="list", formula1='"' + ",".join(opts) + '"', allow_blank=True)
            dv.error = "请从下拉里选：" + "、".join(opts)
    elif kind == "int":
        dv = DataValidation(type="whole", operator="greaterThanOrEqual", formula1=str(opts), allow_blank=True)
        dv.error = f"请填整数，不小于 {opts}"
    elif kind == "num":
        op, msg = ("greaterThan", "大于 0") if opts == "gt0" else ("greaterThanOrEqual", "不小于 0")
        dv = DataValidation(type="decimal", operator=op, formula1="0", allow_blank=True)
        dv.error = f"请填数字，{msg}"
    elif kind == "date":
        dv = DataValidation(type="date", operator="between", formula1=str(excel_serial(DATE_MIN)),
                            formula2=str(excel_serial(DATE_MAX)), allow_blank=True)
        dv.error = "请填日期，如 2027-01-04"
    else:
        return None
    dv.showErrorMessage = True
    dv.errorTitle = f"“{c['name']}”填的值不对"
    return dv


def build_data_sheet(ws, cols, examples=(), freeze="A2", formulas=None, colored=False):
    last = LAST_ROW.get(ws.title, 1)
    head_h = 1
    for i, c in enumerate(cols, 1):
        letter = get_column_letter(i)
        star = c["star"]
        cell = ws.cell(1, i, ("*" if star else "") + c["name"])
        cell.font = Font(bold=True, color=RED if star else "000000")
        cell.alignment = HEAD_ALIGN
        cell.border = BOX
        if c["role"] == "辅助" or (colored and c["role"]):
            cell.fill = FILL[c["role"]]
        cell.comment = header_comment(c)
        ws.column_dimensions[letter].width = c["w"]
        head_h = max(head_h, est_lines(cell.value, c["w"]))

        fmt = {"date": DATE_FMT, "fxdate": DATE_FMT, "textfmt": "@"}.get(c["kind"])
        if c["kind"] == "list" and c["opts"] == TRAINS_LIST:
            fmt = "@"  # 承诺班次存成文本，和版本号一致
        for r in range(2, last + 1):
            if fmt:
                ws.cell(r, i).number_format = fmt
            ws.cell(r, i).alignment = WRAP if c["kind"] == "wrap" else TOP
            if c["role"] == "辅助":
                ws.cell(r, i).fill = FILL["辅助格"]
                ws.cell(r, i).value = formulas[letter].replace("{r}", str(r))
        dv = validation_for(c)
        if dv:
            ws.add_data_validation(dv)
            dv.add(f"{letter}2:{letter}{last}")
    ws.row_dimensions[1].height = head_h * LINE_PT + 4
    for r, row in enumerate(examples, 2):
        for letter, v in row.items():
            ws[f"{letter}{r}"].value = v
    ws.freeze_panes = freeze


def put_row(ws, r, cells, widths, fill=None, bold=False, border=True, extra_lines=0):
    """cells：[(文字, 占几列)]。跨列的合并单元格，按占的总宽度估行高。"""
    col_i, lines = 1, 1
    for text, span in cells:
        cell = ws.cell(r, col_i, text)
        cell.alignment = WRAP
        cell.font = Font(bold=bold)
        if fill:
            cell.fill = fill
        for k in range(col_i, col_i + span):
            if border:
                ws.cell(r, k).border = BOX
        if span > 1:
            ws.merge_cells(start_row=r, start_column=col_i, end_row=r, end_column=col_i + span - 1)
        lines = max(lines, est_lines(text, sum(widths[col_i - 1:col_i - 1 + span])))
        col_i += span
    ws.row_dimensions[r].height = (lines + extra_lines) * LINE_PT + 4


def column_count(sheet):
    cols = SHEETS.get(sheet)
    if not cols:
        return "—（文字页）"
    aux = sum(c["role"] == "辅助" for c in cols)
    return f"{len(cols)}（要填 {len(cols) - aux}，辅助 {aux}）" if aux else str(len(cols))


def build_guide(ws):
    widths = [12, 16, 22, 18, 48, 30, 24]
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    full = len(widths)

    def heading(r, text):
        put_row(ws, r, [(text, full)], widths, fill=FILL["标题"], bold=True, border=False)
        ws.cell(r, 1).font = Font(bold=True, size=12)

    r = 1
    put_row(ws, r, [("输入 Excel 标准模板 · 填写说明", full)], widths, border=False)
    ws.cell(r, 1).font = Font(bold=True, size=14)
    ws.row_dimensions[r].height = 26
    r += 1
    put_row(ws, r, [("第二版，2026-12-09。详细规则见《输入 Excel 标准模板说明》。本表不导入。", full)], widths, border=False)
    r += 2

    heading(r, "一、这份表是什么"); r += 1
    for para in GUIDE_INTRO:
        put_row(ws, r, [(para, full)], widths, border=False); r += 1
    r += 1

    heading(r, "二、谁填哪张表、哪几列"); r += 1
    for k, (no, sheet, what, who, imp) in enumerate(GUIDE_OVERVIEW):
        row = (no, sheet, "列数" if k == 0 else column_count(sheet), what, who, imp)
        put_row(ws, r, list(zip(row, [1, 1, 1, 2, 1, 1])), widths, fill=FILL["标题"] if k == 0 else None, bold=k == 0)
        r += 1
    r += 1
    put_row(ws, r, [("事务表的表头按谁填上底色：", full)], widths, border=False); r += 1
    put_row(ws, r, [("底色", 2), ("事务表的哪几列", 5)], widths, fill=FILL["标题"], bold=True); r += 1
    for fill_key, label, cols in GUIDE_COLORS:
        put_row(ws, r, [(label, 2), (cols, 5)], widths)
        if fill_key:
            ws.cell(r, 1).fill = FILL[fill_key]
        r += 1
    r += 1

    heading(r, "三、通用约定"); r += 1
    for k, row in enumerate(GUIDE_RULES):
        put_row(ws, r, list(zip(row, [1, 6])), widths, fill=FILL["标题"] if k == 0 else None, bold=k == 0)
        r += 1
    r += 1

    heading(r, "四、每列说明（鼠标停在各表的表头上也能看到）"); r += 1
    put_row(ws, r, [(h, 1) for h in ("表", "列名", "谁填", "是否必填", "含义", "可选值或格式", "示例")],
            widths, fill=FILL["标题"], bold=True); r += 1
    for sheet, cols in SHEETS.items():
        for c in cols:
            put_row(ws, r, [(sheet, 1), (c["name"], 1), (c["who"], 1), (c["req"], 1),
                            (c["meaning"], 1), (c["fmt"], 1), (c["ex"], 1)], widths)
            r += 1
    r += 1

    heading(r, "五、常见错误"); r += 1
    for k, row in enumerate(GUIDE_ERRORS):
        put_row(ws, r, list(zip(row, [3, 2, 2])), widths, fill=FILL["标题"] if k == 0 else None, bold=k == 0)
        r += 1


def build(out_path):
    wd = workdays()
    cal = train_calendar(wd)
    self_check(wd, cal)

    wb = Workbook()
    wb.properties.creator = "capboard"
    wb.properties.lastModifiedBy = "capboard"
    guide = wb.active
    guide.title = "填写说明"
    build_guide(guide)

    ws = wb.create_sheet("事务")
    build_data_sheet(ws, SHEETS["事务"], EXAMPLES["事务"], freeze="C2", formulas=TX_FORMULAS, colored=True)
    ws.auto_filter.ref = f"A1:{get_column_letter(len(SHEETS['事务']))}{LAST_ROW['事务']}"  # 默认开筛选，覆盖全部列
    # 承诺班次选到不发车的班次标红。只引用同表的 AG 列，不跨表：老版本 WPS、Excel 2007 的条件格式不认跨表引用
    ws.conditional_formatting.add(f"X2:X{LAST_ROW['事务']}", FormulaRule(
        formula=['$AG2<>""'], font=Font(color=RED),
        fill=PatternFill(start_color=LIGHT_RED, end_color=LIGHT_RED, fill_type="solid")))
    build_data_sheet(wb.create_sheet("人员"), SHEETS["人员"], EXAMPLES["人员"])
    build_data_sheet(wb.create_sheet("请假和借调"), SHEETS["请假和借调"], EXAMPLES["请假和借调"])
    build_data_sheet(wb.create_sheet("并行占用"), SHEETS["并行占用"], EXAMPLES["并行占用"], formulas=PAR_FORMULAS)
    no_depart = {"H": "2027 年 27.01 不发车，第一班是 27.02（2026-12-01 定）", "I": "否"}
    build_data_sheet(wb.create_sheet("班次参数"), SHEETS["班次参数"],
                     [{"A": r[0], **(no_depart if int(r[0][-2:]) in NO_DEPART else {})} for r in cal])

    ws = wb.create_sheet("日历参考")
    build_data_sheet(ws, SHEETS["日历参考"])
    last = len(cal) + 1
    for r, row in enumerate(cal, 2):
        for i, v in enumerate(row, 1):
            cell = ws.cell(r, i, v)
            cell.number_format = "@" if i == 1 else (DATE_FMT if isinstance(v, date) else "General")
        nxt = f'"{cal[-1][0]} 之后"' if r == last else f"I{r + 1}"
        ws.cell(r, 9, CAL_BOARD.replace("{r}", str(r)).replace("{next}", nxt))

    ws = wb.create_sheet("工作日")
    build_data_sheet(ws, SHEETS["工作日"])
    for r, d in enumerate(wd, 2):
        ws.cell(r, 1, d).number_format = DATE_FMT
        ws.cell(r, 2, "周" + "一二三四五六日"[d.weekday()])
        if d.weekday() >= 5:
            ws.cell(r, 3, "调休上班")

    wb.defined_names.add(DefinedName(WD_NAME, attr_text=WD_NAME_REF))
    wb.calculation.fullCalcOnLoad = True  # 打开时重算，openpyxl 不存公式结果
    wb.active = 0
    wb.save(out_path)
    return out_path


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name(OUT_NAME)
    print("已生成", build(out))
