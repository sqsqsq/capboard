# -*- coding: utf-8 -*-
"""生成《输入 Excel 标准模板》：输入模板.xlsx。

依据《输入模板说明.md》第 2～11 节。改了列或规则，就改本文件里的常量和列定义，重跑：
    python 生成输入模板.py                 # 输出到本文件所在目录
    python 生成输入模板.py 输出路径.xlsx
只依赖 openpyxl 和标准库。工作日表和日历参考的日期都由下面的常量按规则算出来。
"""
import math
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
    "版本经理": "E4DFEC",  # 浅紫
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
    return dict(name=name, who=who, req=req, meaning=meaning, fmt=fmt, ex=ex, w=w, kind=kind, opts=opts, role=role)


PER_PERSON = ("工作量（人天）= 人数 × 每人天数；只有总人天时，用总人天 ÷ 能并行的人数、向上取整；"
              "几个人天数不一样时，按最长的填，或者拆成两行")
# 承诺班次的下拉：预置的 12 个班次加“双月版本”。写成固定列表，因为下拉的来源只能是一段连续的格子或一串文字
TRAINS_LIST = [f"{TRAIN_YEAR % 100}.{m:02d}" for m in range(1, 13)] + [BIMONTHLY]
PEOPLE_LIST = "OFFSET(人员!$A$2,0,0,COUNTA(人员!$A:$A)-1,1)"
AUX = "辅助（公式）"
AUX_FMT = "公式，不要改；工具不读"

SHEETS = {
    "事务": [
        col("编号", "不用填", "否", "工具给每条事务的编号。第一次导入后，在工具里“导出当前数据”，导出的表 A 列就有编号", "工具生成，不要自己编", "（空）", 10, "textfmt"),
        col("名称", "产品", "是", "一句话说清是什么事。全表不能重名。还没有编号时不要改名，工具靠名称认行", "文字", "【示例】15 人天的新事务", 26, "wrap", role="产品"),
        col("类型", "产品", "是", "需求、专项、穿刺。和“紧急程度”是两个字段。改成并行的专项、穿刺填并行占用表，不填这里", "需求／专项／穿刺", "需求", 8, "list", ["需求", "专项", "穿刺"], "产品"),
        col("提出人", "产品", "是", "谁提的，有问题找谁", "姓名", "产品甲", 10, role="产品"),
        col("提出日期", "产品", "是（需求）", "哪天提的。发车复盘要看“从提出到上线用了多久”。类型是需求时必填，专项、穿刺可以不填", "日期", "2027-03-03", 12, "date", role="产品"),
        col("紧急程度", "产品", "是（需求）", "需求卡上的紧急程度，排序时参考。类型是需求时必填", "紧急／固定日期／普通／技术改进", "普通", 10, "list", ["紧急", "固定日期", "普通", "技术改进"], "产品"),
        col("期望上线日期", "产品", "紧急程度是“固定日期”时必填", "希望哪天上线", "日期", "（空）", 12, "date", role="产品"),
        col("理由", "产品", "紧急程度是“紧急”“固定日期”时必填", "为什么急、为什么是这个日期", "文字", "（空）", 24, "wrap", role="产品"),
        col("是否涉及云侧", "产品", "是（需求）", "有云侧改动填“是”。云侧部分要赶云侧封版日，比端侧早 4 个工作日。类型是需求时必填", "是／否", "否", 8, "list", ["是", "否"], "产品"),
        col("外部依赖", "产品", "否", "依赖谁、依赖什么；没有就空着", "文字", "（空）", 20, "wrap", role="产品"),
        col("依赖就绪日期", "产品", "有外部依赖时填", "依赖哪天到位。填不出来就是“依赖没着落”，排序会上可能被退回", "日期", "（空）", 12, "date", role="产品"),
        col("并行开发人数", "开发组长", "已接纳、进行中必填", "几个人同时开发（k）", "整数，≥1", "3", 8, "int", 1, "开发组长"),
        col("每人开发天数", "开发组长", "已接纳、进行中必填", "每人开发几个工作日（d）；专项、穿刺填每人占几个工作日。填估算的天数；开工后按计划走的不用改，进度偏了才改成剩余天数，同时填剩余天数更新日期；开发做完以后再改的填 0。" + PER_PERSON, "整数，≥0", "5", 8, "int", 0, "开发组长"),
        col("最早可开工日期", "开发组长", "否", "最早哪天能开工。还没定开工日期时，辅助列按它预估完成日；工具试算时开工不早于这天", "日期", "2027-03-04", 12, "date", role="开发组长"),
        col("开发人员", "开发组长", "否", "定了人再填。人数少于并行开发人数时，差的是待定席位；待定席位换成人名，就是在这一列补上名字（在工具里换的，导出的表里也在这一列）","人员表里的姓名，用“、”隔开", "（空）", 18, "wrap", role="开发组长"),
        col("测试人数", "测试经理", "每人测试天数大于 0 时必填", "几个人测（m）", "整数，≥1", "1", 8, "int", 1, "测试经理"),
        col("每人测试天数", "测试经理", "已接纳、进行中必填", "每人测试修复几个工作日（t），这期间开发全职配合。填估算的天数；开工后按计划走的不用改，进度偏了才改成剩余天数，同时填剩余天数更新日期；没有测试填 0。" + PER_PERSON, "整数，≥0", "3", 8, "int", 0, "测试经理"),
        col("测试人员", "测试经理", "否", "同开发人员", "人员表里的姓名，用“、”隔开", "（空）", 16, "wrap", role="测试经理"),
        col("剩余天数更新日期", "改剩余天数的人：开发阶段开发组长，测试阶段测试经理", "改过剩余天数才填", "表示 M、Q 两列（每人开发天数、每人测试天数）是“这一天下班后还剩几天”。没开工的、开工后按计划走没改过剩余天数的，都空着", "日期", "（空）", 12, "date", role="开发组长"),
        col("负责组", "版本经理", "否", "哪个开发组评估、负责。开发组长按这一列筛出本组的行", "组名，和人员表“所在组”写法一致", "甲组", 8, role="版本经理"),
        col("状态", "版本经理", "否", "空着就是“排队”，产品新加的行不用填", "排队／退回／已接纳／进行中／已完成／已取消", "排队", 8, "list", ["排队", "退回", "已接纳", "进行中", "已完成", "已取消"], "版本经理"),
        col("排队顺序", "版本经理", "排队的行要填", "排队表里的先后，1 最先。只对“排队”的行有用", "整数，≥1，不重复", "1", 8, "int", 1, "版本经理"),
        col("开工日期", "版本经理", "已接纳、进行中必填", "接纳时填计划开工日；实际开工日不同的，在把状态改成“进行中”时一起改好，之后不再改（录错了找工具管理员更正）", "日期", "（空）", 12, "date", role="版本经理"),
        col("承诺班次", "版本经理", "需求已接纳时必填", "告诉产品上哪一班。不能填不发车的班次（如 27.01）：选了格子会标红，“承诺班次检查”列写明原因。“双月版本”只给不走新模式的老需求用：类型是需求，状态是已接纳、进行中、已完成或已取消（排队、退回的不能填）；这样的事务照常占人，工具不算它的预计班次和误车风险，不进排序会和封版检查", "下拉：27.01～27.12 和“双月版本”", "（空）", 9, "list", TRAINS_LIST, "版本经理"),
        col("备注", "版本经理", "否", "承诺的前提条件、退回原因等", "文字", "（空）", 18, "wrap", role="版本经理"),
        col("开发工作量（人天）", AUX, "—", "并行开发人数 × 每人开发天数；人数或天数空着时为空。这是估算的工作量；“开发占用人天”还要加上测试期间开发被占的天数，所以占用比工作量大。进度偏了把每人开发天数改成剩余天数以后，这里就是剩余的工作量", AUX_FMT, "15", 10, "fx", role="辅助"),
        col("开发占用人天", AUX, "—", "并行开发人数 ×（每人开发天数 + 每人测试天数）。测试期间开发全职配合，所以开发也占测试那几天", AUX_FMT, "24", 9, "fx", role="辅助"),
        col("测试占用人天", AUX, "—", "测试人数 × 每人测试天数", AUX_FMT, "3", 9, "fx", role="辅助"),
        col("起算日", AUX, "—", "从这天开始往后数工作日：有开工日期用开工日期，没有用最早可开工日期；不是工作日就顺延；填了剩余天数更新日期并且不早于它，改从更新日期的下一个工作日算。不看依赖就绪日期",AUX_FMT, "2027-03-04", 12, "fxdate", role="辅助"),
        col("开发完成日", AUX, "—", "开发的最后一天：从起算日起数第“每人开发天数”个工作日", AUX_FMT, "2027-03-10", 12, "fxdate", role="辅助"),
        col("预计完成日", AUX, "—", "测试的最后一天，也就是预计出验收报告的日子：从起算日起数第“每人开发天数 + 每人测试天数”个工作日", AUX_FMT, "2027-03-15", 12, "fxdate", role="辅助"),
        col("候选月班", AUX, "—", "按 2027 年日历，端侧封版日不早于预计完成日的最早一个发车的班次（取日历参考的“上车班次”，跳过班次参数表“是否发车”是“否”的班次，如 27.01）。涉及云侧的加“（云侧另核）”。承诺班次是“双月版本”的，显示“双月版本”", AUX_FMT, "27.03", 14, "fx", role="辅助"),
        col("承诺班次检查", AUX, "—", "承诺班次选到不发车的班次（班次参数表“是否发车”是“否”）时显示“不发车，改选后面的班次”，承诺班次格子同时标红。承诺班次空着、是发车的班次或“双月版本”，这里空着。这样的行工具导入时报错、不导入",AUX_FMT, "（空）", 14, "fx", role="辅助"),
    ],
    "人员": [
        col("姓名", "开发经理、测试经理；不占池的人由管理员加", "是", "全表唯一。重名的在后面加区分，如“开发甲（二组）”。其他表都按这个写法引用人", "文字", "【示例】开发甲", 18, "wrap"),
        col("工号", "同上", "否", "填了就按工号认人，改了姓名写法也不会丢", "文字", "（空）", 10, "textfmt"),
        col("所在池", "同上", "是", "这个人的产能算在哪个池。不参与开发、测试工作但要用工具的人（如产品）选“不占池”", "开发／测试／不占池", "开发", 9, "list", ["开发", "测试", "不占池"]),
        col("所在组", "同上", "否", "开发组长按组看人；事务表的“负责组”照这里的写法填", "组名", "甲组", 10),
        col("入池日期", "同上", "否", "第一天在池里的日子。空着表示一直在池里", "日期", "（空）", 12, "date"),
        col("离池日期", "同上", "否", "最后一天在池里的日子。离职、调走填这里，不要删行。空着表示还在。短期不在填请假和借调表", "日期", "（空）", 12, "date"),
        col("工具角色", "管理员", "不占池的人必填", "在工具里能做什么，可以多个。空着时开发池的人按“开发”、测试池的人按“测试”。导入以后至少要有一个管理员和一个版本经理，可以是同一个人，否则不能确认导入", "产品／开发经理／开发组长／开发／测试经理／测试／版本经理／管理员，用“、”隔开", "开发、开发组长", 24, "wrap"),
    ],
    "请假和借调": [
        col("姓名", "开发经理、测试经理", "是", "照人员表的写法", "下拉，取人员表的姓名", "【示例】开发甲", 18, "list", PEOPLE_LIST),
        col("开始日期", "同上", "是", "第一天不在。工具按姓名 + 开始日期认同一行：在导出的表上改了开始日期再导入，会多出一条；改开始日期请到工具里改原来那条", "日期", "2027-02-01", 12, "date"),
        col("结束日期", "同上", "是", "最后一天不在。中间的周末、节假日不用拆开", "日期", "2027-02-04", 12, "date"),
        col("说明", "同上", "否", "年假、借调到哪里等", "文字", "年假", 24, "wrap"),
    ],
    "并行占用": [
        col("类型", "开发经理、测试经理；缓冲由版本经理填", "是", "占用的种类。问题单不逐条登记，一个池一个月一行。双月版本的全量测试这类整块工作选“公共事务”","问题处理／公共事务／缓冲／专项／穿刺", "问题处理", 10, "list", ["问题处理", "公共事务", "缓冲", "专项", "穿刺"]),
        col("名称", "同上", "专项、穿刺必填", "是哪件事。其他类型可以空着", "文字", "【示例】1 月问题处理", 22, "wrap"),
        col("所在池", "同上", "是", "扣哪个池", "开发／测试", "开发", 8, "list", ["开发", "测试"]),
        col("开始日期", "同上", "是", "这段时间的第一天。工具按类型 + 名称 + 所在池 + 开始日期认同一行：在导出的表上改了开始日期再导入，会多出一条；改开始日期请到工具里改原来那条", "日期", "2027-01-01", 12, "date"),
        col("结束日期", "同上", "是", "这段时间的最后一天，含这一天", "日期", "2027-01-31", 12, "date"),
        col("总人天", "同上", "是", "这段时间一共要投入多少人天", "数字，大于 0，可以有小数", "50", 9, "num", "gt0"),
        col("说明", "同上", "否", "怎么估的、包括哪些事", "文字", "（空）", 24, "wrap"),
        col("工作日数", AUX, "—", "开始到结束（含两头）有几个工作日", AUX_FMT, "21", 9, "fx", role="辅助"),
        col("折算人数", AUX, "—", "总人天 ÷ 工作日数，向上取整。就是每天从空闲人数里扣掉的人数", AUX_FMT, "3", 9, "fx", role="辅助"),
    ],
    "班次参数": [
        col("版本号", "预置", "是", "班次。这一列是文本格式，防止 27.10 变成 27.1", "文本，预置 27.01～27.12", "27.03", 9, "textfmt"),
        col("发布日", "版本经理", "否", "这一班哪天发布", f"日期；空着取：每月 {RELEASE_DAY} 日，遇周末或节假日提前到之前最近的工作日", "（空）", 12, "date"),
        col("众测天数", "版本经理", "否", "众测包日在发布日前第几个工作日（3 天众测 + 1 天修复众测问题）", f"整数，≥1；空着取 {CROWD_DAYS}", "（空）", 9, "int", 1),
        col("全量测试天数", "测试经理", "否", "全量测试几个工作日（T）。改了会移动这一班的封版日", f"整数，≥1；空着取 {FULLTEST_DAYS}", "（空）", 10, "int", 1),
        col("云侧提前天数", "版本经理", "否", "云侧各节点比端侧早几个工作日", f"整数，≥1；空着取 {CLOUD_AHEAD}", "（空）", 10, "int", 1),
        col("全量测试总人天", "测试经理", "否", "这一班全量测试一共要多少人天（W）。人数 = W ÷ T，向上取整", f"数字，≥0；空着取 {FULLTEST_MANDAYS}", "120", 11, "num", "ge0"),
        col("开发修问题总人天", "开发经理", "否","全量测试和众测期间开发修问题的总人天，按并行占用记", "数字，≥0；空着不扣，导入时提醒", "（空）", 11, "num", "ge0"),
        col("备注", "版本经理", "否", "为什么调", "文字", "（空）", 24, "wrap"),
        col("是否发车", "版本经理", "否", "这一班发不发车。填“否”的班次：日期照样推算，但不生成全量测试和开发修问题的占用；候选月班跳过它，事务落到后面最近一个发车的班次；它的日子并入下一个发车的班次；承诺班次不能填它，选了会标红。日历参考的“上车班次”跟着这一列变，以后再跳一班只改这一格。2027 年 27.01 不发车（2026-12-01 定），模板里已预置“否”，不要清空：工具里空着取日历配置的值（2027 年 27.01 是“否”），模板的公式空着却按“是”算", "是／否；空着：工具取日历配置的值（2027 年 27.01 是“否”，其余是“是”），模板的公式按“是”算","否（27.01 预置）", 9, "list", ["是", "否"]),
    ],
    "日历参考": [
        col("版本号", "不用填", "—", "班次", "文本", "27.03", 9, "fixed"),
        col("云侧封版日", "不用填", "—", "下班前云侧改动合入截止", "日期，按规则算出", "2027-03-09", 12, "fixed"),
        col("端侧封版日", "不用填", "—", "下班前需求合入截止。候选月班的公式读这一列，位置不要动。云侧众测就是这一天", "日期，按规则算出", "2027-03-15", 12, "fixed"),
        col("全量测试开始", "不用填", "—", "全量测试第一天", "日期，按规则算出", "2027-03-16", 12, "fixed"),
        col("全量测试结束", "不用填", "—", "全量测试最后一天", "日期，按规则算出", "2027-03-18", 12, "fixed"),
        col("众测包日", "不用填", "—", "打众测包，众测第 1 天。云侧发布就是这一天", "日期，按规则算出", "2027-03-19", 12, "fixed"),
        col("发布日", "不用填", "—", "这一班发布", "日期，按规则算出", "2027-03-25", 12, "fixed"),
        col("备注", "不用填", "—", "第四版日历里的说明；27.01 写“不发车”。生成时写好的，不跟着是否发车变，发不发车看上车班次", "文字", "（空）", 30, "fixed"),
        col("上车班次", "不用填", "—", "预计完成日落在这一班封版日以前（含）、上一班封版日以后的事务上哪一班。公式读班次参数表的“是否发车”（空着按“是”）：发车的就是这一班；不发车的取下一行，也就是后面最近一个发车的班次（27.01 取 27.02）；27.12 不发车时是“27.12 之后”。班次参数表改了是否发车，这一列跟着变。候选月班的公式读这一列，位置和行的顺序都不要动", "公式，不要改", "27.03", 9, "fx"),
    ],
    "工作日": [
        col("日期", "不用填", "—", "全部工作日。公式只读这一列，从第 2 行起，不能有空行", "日期", "2027-01-31", 12, "fixed"),
        col("星期", "不用填", "—", "这一天是星期几", "文字", "周日", 8, "fixed"),
        col("说明", "不用填", "—", "调休上班的周末写“调休上班”", "文字", "调休上班", 12, "fixed"),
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
        {"A": "【示例】测试甲", "C": "测试"},
        {"A": "【示例】产品甲", "C": "不占池", "G": "产品"},
    ],
    "请假和借调": [
        {"A": "【示例】开发甲", "B": D(2027, 2, 1), "C": D(2027, 2, 4), "D": "年假"},
        {"A": "【示例】测试甲", "B": D(2027, 3, 1), "C": D(2027, 3, 31), "D": "借调到其他部门"},
    ],
    "并行占用": [
        {"A": "问题处理", "B": "【示例】1 月问题处理", "C": "开发", "D": D(2027, 1, 1), "E": D(2027, 1, 31), "F": 50, "G": "开发经理按月估"},
        {"A": "缓冲", "B": "【示例】缓冲", "C": "开发", "D": D(2027, 1, 4), "E": D(2027, 2, 15), "F": 135, "G": "留 10%，约 5 个开发（全部门推开以后的量；试点期间按试点模块开发人数的 10% 留）"},
    ],
}

# ============ 填写说明的内容（说明文档第 1～3 节） ============
GUIDE_INTRO = [
    "这是产能看板工具批量导入、导出用的唯一格式：一个 Excel 文件，记三样东西：有哪些人（人力池）、哪些事务要占人、每个班次的参数。数据也可以在工具里逐条录入，两条路写进同一个地方，以工具里的数据为准；工具不往你的文件里写。",
    "它有两个用途：1. 批量导入工具：第一次在 12 月 15 日排序会之前，以后批量改数据（如月初的人员名单、一批请假）也用它；工具可以把当前数据按这个格式导出来，在导出的表上改完再导入；2. 12 月 15 日排序会的会前准备。这是第一次按新模式排序，排的是 27.02 这一班（1 月 4 日开工，2 月 15 日封版，2 月 25 日发布；27.01 不发车），用产能看板第一版排。按模块试点：只有试点模块的需求走新模式，其他模块照原来的双月版本做法；但所有开发、测试都进人员表，不走新模式的老工作按占用录进事务表，承诺班次填“双月版本”。会前各人在这张表上填好，批量导入工具；会上在工具的排序会页面排；会后以工具里的数据为准（谁填什么见《输入 Excel 标准模板说明》第 13 节）。",
    "所以这张表首先要让填的人看得懂：每一列谁填、填什么、填错了会怎样，都写在下面；鼠标停在各表的表头上，也能看到这一列的说明。",
]
GUIDE_OVERVIEW = [  # 列数在 build_guide 里按 SHEETS 算出来，插在“表”后面
    ("序号", "表", "做什么", "谁填", "导入工具"),
    ("1", "填写说明", "这份表怎么填：谁填哪张表、每列的含义、常见错误", "不用填", "否"),
    ("2", "事务", "一行一条要占住人的事务：需求，以及按独占算的专项、穿刺", "产品、开发组长、测试经理、版本经理，各填各的列", "是"),
    ("3", "人员", "开发池、测试池的全员名单（不只是试点模块的人），以及每个人在工具里的角色","开发经理（开发池）、测试经理（测试池）、管理员（工具角色）", "是"),
    ("4", "请假和借调", "谁哪几天整天不在", "开发经理、测试经理，各管自己的池", "是"),
    ("5", "并行占用", "按总人天记、不挂到人的占用：问题处理、公共事务、缓冲，以及改成并行的专项、穿刺", "开发经理、测试经理；缓冲由版本经理填", "是"),
    ("6", "班次参数", "每个月度班次的发布日、众测和全量测试天数、全量测试总人天、是否发车等", "版本经理、测试经理、开发经理", "是"),
    ("7", "日历参考", "2027 年火车日历第四版的端侧、云侧日期，在表上看日期时对照；标出不发车的班次", "不用填", "否"),
    ("8", "工作日", "2026 年 12 月到 2027 年底的全部工作日，给辅助列的公式用", "不用填", "否"),
]
GUIDE_COLORS = [  # (底色, 文字, 列)
    ("产品", "产品", "B～K：名称到依赖就绪日期"),
    ("开发组长", "开发组长", "L～O：并行开发人数到开发人员；S：剩余天数更新日期（改过剩余天数才填：开发阶段开发组长改，测试阶段测试经理改）"),
    ("测试经理", "测试经理", "P～R：测试人数到测试人员"),
    ("版本经理", "版本经理", "T～Y：负责组到备注"),
    ("辅助", "辅助列（灰）", "Z～AG：公式，不要改，工具不读"),
    (None, "不用填（无底色）", "A：编号，工具生成"),
]
GUIDE_RULES = [  # 说明文档第 2 节“通用约定”里填表的人要知道的
    ("约定", "内容"),
    ("表头", "每张表第 1 行是表头，第 2 行起是数据。工具按表头文字认列：不要改表头文字、不要删列、不要合并单元格。要加自己的列，加在最右边，工具不读，导入时提醒一次"),
    ("必填", "列名前带“*”、红字的列必填。有条件的必填（如“状态是已接纳时必填”）写在表头批注里。事务表的提出日期、紧急程度、是否涉及云侧三列也带“*”，它们是“类型为需求时必填”，专项、穿刺可以不填"),
    ("下拉", "有固定选项的列都做成下拉，下拉以外的值填不进去。复制粘贴会绕过下拉，所以工具导入时还会再查一遍"),
    ("日期", "日期列是真正的日期格式，显示为 2027-01-04。不要写成“1月4日”“2027.1.4”，也不要带文字"),
    ("数字", "人数、天数填整数，天数都指工作日；总人天可以有小数。事务表里填的是每人天数：工作量（人天）= 人数 × 每人天数"),
    ("多个值", "一个格子里填多个人或多个角色，用顿号“、”隔开"),
    ("示例行", "事务、人员、请假和借调、并行占用四张表的前几行是示例，名称或姓名以“【示例】”开头。工具导入时跳过；照着填完后删掉"),
    ("辅助列", "灰底，是公式，不要手改；工具不读"),
    ("不删行", "不做了的事务把状态改成“已取消”；离开的人填离池日期。删掉的行工具不会跟着删：表里没有的行，导入时不动"),
    ("空着", "新加的一行，空着的格子按《输入 Excel 标准模板说明》里各表的“空着表示什么”取默认。工具里已有的行，空着的格子导入时不改；要清空工具里已有的值，在工具里改"),
    ("冻结", "表头冻结；事务表还冻结“编号”“名称”两列，往右翻时始终看得到是哪一条"),
    ("筛选", "事务表默认开了筛选，覆盖全部列：点表头右边的小箭头，可以只看某个负责组、某种状态或某个人的行"),
    ("批注", "每个表头挂批注，鼠标悬停能看到含义、可选值和示例"),
]
GUIDE_ERRORS = [
    ("常见错误", "会怎样", "正确做法"),
    ("日期写成“1月4日”“2027.1.4”", "不是日期，这一行不导入；辅助列显示“日期格式不对”", "写成 2027-01-04"),
    ("版本号 27.10 被 Excel 变成数字 27.1", "认不出是哪一班", "版本号所在列设成文本（模板里已设好，别改）"),
    ("多个人用逗号、空格隔开", "人员表里找不到这个人", "用顿号“、”"),
    ("人名和人员表写法不同（简称、多了空格）", "找不到这个人", "照人员表的写法"),
    ("把总人天填进“每人开发天数”“每人测试天数”", "开发完成日、预计完成日算得太晚，占用也算多了", "每人天数 = 总人天 ÷ 能并行的人数，向上取整"),
    ("进度偏了，把每人开发天数、每人测试天数改成剩余天数，但没填剩余天数更新日期", "剩余天数被当成从开工日期算起的天数，预计完成日算早了；工具导入时给提醒", "改剩余天数时，同时填更新日期"),
    ("承诺班次选了不发车的班次（如 27.01）", "格子标红，“承诺班次检查”显示“不发车，改选后面的班次”；工具导入时报错，这一行不导入", "改选后面最近一个发车的班次"),
    ("老工作没录进事务表（双月版本里已排好的需求、手上还没做完的老需求）", "这几个人被算成空闲，新需求会排到他们身上", "按“已接纳”或“进行中”录，填开工日期、人数、每人天数、人员，承诺班次填“双月版本”"),
    ("还没有编号时改了事务名称", "工具当成一条新事务，原来那条还在，同一件事算两次", "先从工具“导出当前数据”拿到编号再改名；已经多出来的，把多的那条状态改成“已取消”"),
    ("在导出的表上改了请假和借调、并行占用的开始日期", "工具按开始日期认同一行，当成新的一条，原来那条还在，同一段时间扣两次；日期重叠的，导入预览会提醒", "改开始日期到工具里改原来那条"),
    ("把不做的行删掉", "工具不会删，那条事务照常算占用", "状态改成“已取消”"),
    ("拿很久以前的表再导入", "这期间别人在工具里做的修改（如改过的剩余天数）被改回表里的旧值", "批量改之前先从工具“导出当前数据”，在导出的表上改；确认前看预览里的变化"),
    ("并行的专项同时填在事务表和并行占用表", "同一件事扣两次人", "只填一张，按并行算就只填并行占用表"),
    ("问题单逐条登记", "池子算不准，也填不过来", "一个池一个月一行，填总人天"),
    ("在灰色辅助列里手改数字", "工具不读，在表上看时会看错", "不要改灰色列"),
    ("示例行没删", "工具会跳过，但人工求和时会被算进去", "照着填完就删"),
]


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
        star = c["req"].startswith("是")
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
    put_row(ws, r, [("讨论稿，2026-12-01 第三版，2026-12-03 第三次小修。详细规则见《输入 Excel 标准模板说明》。本表不导入。", full)], widths, border=False)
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
