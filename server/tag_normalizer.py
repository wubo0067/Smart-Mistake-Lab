"""知识点标签规范化与显式别名收敛模块。

作为后端入库、编辑、合并与 AI 标签映射的统一规范化入口：
1. 统一全/半角标点、大小写与空白字符（canonical_tag_key）
2. 集中维护历史改名与常见简写的显式别名表（KNOWLEDGE_POINT_ALIASES）
3. 保存前自动对齐标准考点名称与已有自定义标签写法，防止因空格/标点/措辞分裂重复标签
"""

from __future__ import annotations

import re

_PUNCT_MAP = {
    "\u3000": " ",
    "【": "[",
    "】": "]",
    "、": ",",
    "《": "<",
    "》": ">",
    "“": '"',
    "”": '"',
    "‘": "'",
    "’": "'",
    "—": "-",
}


def canonical_tag_key(text: str | None) -> str:
    """将知识点标签转换为用于精确对比的规范化 Key（去空白、统一全半角、小写）。"""
    if not isinstance(text, str) or not text:
        return ""
    compact = re.sub(r"\s+", "", text)
    out: list[str] = []
    for ch in compact:
        code = ord(ch)
        if 0xFF01 <= code <= 0xFF5E:
            out.append(chr(code - 0xFEE0))
        elif ch in _PUNCT_MAP:
            out.append(_PUNCT_MAP[ch])
        else:
            out.append(ch)
    return "".join(out).lower()


def clean_raw_tag(text: str | None) -> str:
    """清理单条标签输入：首尾去空、折叠内部空白、剥离误粘贴的外层引号或尾逗号。"""
    if not isinstance(text, str):
        return ""
    s = re.sub(r"\s+", " ", text).strip()
    if not s:
        return ""
    # 处理如 '"串联电路比例关系：...",' 这类误粘贴残留
    if s.endswith((",", "，")) and s.startswith(('"', "“")):
        s = s[:-1].strip()
    if len(s) >= 2 and (
        (s[0] == '"' and s[-1] == '"')
        or (s[0] == "“" and s[-1] == "”")
        or (s[0] == "'" and s[-1] == "'")
    ):
        inner = s[1:-1].strip()
        if inner:
            s = inner
    return s


# 按学科维护的显式别名表（旧标准名 / 常见简写 / 易错变体 -> 官方标准考点名）
# 注：所有目标值必须严格存在于 server/llm.py 对应学科的 knowledge_points 列表中，
# 由 server/tests/test_tag_normalizer.py 持续校验。
KNOWLEDGE_POINT_ALIASES: dict[str, dict[str, str]] = {
    "数学": {
        # 相似三角形：判定
        "相似三角形判定 1：两个角相等（AA）": "相似三角形判定（AA）",
        "相似三角形判定 1，两个角相等": "相似三角形判定（AA）",
        "相似判定1": "相似三角形判定（AA）",
        "相似三角形判定 2：夹角相等，夹边成比例（SAS）": "相似三角形判定（SAS）",
        "相似三角形判定 2，夹角，夹边成比例": "相似三角形判定（SAS）",
        "相似三角形判断2，等角，夹边成比例": "相似三角形判定（SAS）",
        "夹边成比例，相似判定2": "相似三角形判定（SAS）",
        "相似三角形判定 3：边边边成比例（SSS）": "相似三角形判定（SSS）",
        "相似三角形判定 3，边边边成比例": "相似三角形判定（SSS）",
        # 相似三角形：基础/进阶模型
        "相似三角形基础模型：A 字模型": "相似基础模型（A 字）",
        "相似三角形，A 字模型": "相似基础模型（A 字）",
        "相似三角形，A字模型": "相似基础模型（A 字）",
        "相似三角形基础模型：反 A 字模型": "相似基础模型（反 A 字）",
        "相似三角形，反 A 字模型": "相似基础模型（反 A 字）",
        "相似三角形，反A 字模型": "相似基础模型（反 A 字）",
        "相似三角形，反A相似": "相似基础模型（反 A 字）",
        "反A相似": "相似基础模型（反 A 字）",
        "相似三角形基础模型：8 字模型": "相似基础模型（8 字）",
        "相似三角形，8 字模型": "相似基础模型（8 字）",
        "相似，8字模型": "相似基础模型（8 字）",
        "相似三角形基础模型：角平分线模型": "相似基础模型（角平分线）",
        "相似三角形，角平分线模型": "相似基础模型（角平分线）",
        "相似模型，子母相似": "相似基础模型（子母）",
        "子母相似": "相似基础模型（子母）",
        "相似三角形，子母型相似": "相似基础模型（子母）",
        "反A子母型相似": "相似基础模型（子母）",
        "之母形相似": "相似基础模型（子母）",
        "相似三角形基础模型：射影定理": "射影定理",
        "相似三角形高阶模型：旋转相似（手拉手模型）": "相似进阶模型（旋转相似）",
        "相似三角形高阶模型：一线三等角（K 型图）": "相似进阶模型（一线三等角）",
        "相似三角形高阶模型：孤单直角做三垂直构造三角形相似": "相似进阶模型（三垂直）",
        "孤单直角，三垂直": "相似进阶模型（三垂直）",
        "一线三垂直": "相似进阶模型（三垂直）",
        # 几何基础、多边形与辅助线
        "菱形的判定与性质": "菱形的性质与判定",
        "中点辅助线：直角三角形斜边中线": "中点辅助线（直角三角形斜边中线）",
        "直角三角形斜中": "中点辅助线（直角三角形斜边中线）",
        "斜中": "中点辅助线（直角三角形斜边中线）",
        "中点辅助线：中线倍长": "中点辅助线（中线倍长）",
        "中点辅助线：中位线": "中点辅助线（中位线）",
        # 函数、代数与圆
        "韦达定理": "韦达定理：x1+x2=-b/a, x1*x2=c/a",
        "二次函数对称轴公式": "二次函数对称轴公式：x = -b/2a",
        "二次函数一般式化顶点式": "二次函数一般式化顶点式：配方法",
        "反比例函数": "反比例函数定义与图像",
        "锐角三角函数": "锐角三角函数定义",
        "胡不归": "胡不归模型",
        "圆切角": "弦切角定理：弦切角等于它所夹的弧所对的圆周角",
    },
    "物理": {
        "热平衡方程（不计热损失）": "热平衡方程",
        "Q放=Q吸": "热平衡方程",
        "物体的浮沉条件": "物体浮沉条件",
        "物态变化": "温度与物态变化",
        "家庭电路": "家庭电路与安全用电",
        "密度": "密度公式 ρ=m/V 及密度的应用",
        "固体压强": "压强",
        "电流表测谁": "电流表的使用与串并联电路电流规律",
        "串并联分析": "串联电路与并联电路的识别及规律",
    },
    "化学": {
        "物质的性质": "物质的性质（物理性质与化学性质）",
        "有关化学式的计算": "有关化学式的计算（元素质量比、质量分数）",
        "化学式书写与化学方程式的书写原则": "化学式书写与化学方程式的书写原则（客观事实、质量守恒）",
        "一氧化碳还原氧化铜（铁的冶炼）": "一氧化碳还原氧化铜",
        "化石燃料与新能源（氢能）": "化石燃料与新能源（氢能、太阳能等）",
    },
}

# 预建规范化索引：{subject: {canonical_key: target}}
_ALIAS_INDEX_BY_SUBJECT: dict[str, dict[str, str]] = {
    subj: {canonical_tag_key(alias): target for alias, target in aliases.items() if canonical_tag_key(alias)}
    for subj, aliases in KNOWLEDGE_POINT_ALIASES.items()
}


def resolve_alias(
    tag: str | None,
    subject: str = "",
    allowed_targets: set[str] | None = None,
) -> str | None:
    """按学科显式别名表解析标准考点名；若提供 allowed_targets 则要求目标值在其内。"""
    key = canonical_tag_key(tag)
    if not key:
        return None

    if subject:
        target = _ALIAS_INDEX_BY_SUBJECT.get(subject, {}).get(key)
        if target and (allowed_targets is None or target in allowed_targets):
            return target
        return None

    # 未传入 subject（兼容两参数调用）：仅当目标值属于 allowed_targets 时才采纳
    if allowed_targets is not None:
        for index in _ALIAS_INDEX_BY_SUBJECT.values():
            target = index.get(key)
            if target and target in allowed_targets:
                return target
    return None


def normalize_tags_for_save(
    tags: list[str] | None,
    standard_points: list[str],
    subject: str = "",
    existing_tags: list[str] | None = None,
) -> list[str]:
    """保存前统一规范化知识点标签，兼顾标准对齐与自定义标签灵活性。

    对齐优先级：
    1. 显式别名表（旧名 / 常见简写 -> 标准考点名）
    2. 标准考点库（忽略空格/大小写/全半角，修正为官方写法）
    3. 当前学科数据库已有标签（复用已有写法，避免仅差空格/标点分裂成多个标签）
    4. 新自定义标签（保留清洗后的原文本）
    """
    if not isinstance(tags, list):
        return []

    std_list = [p for p in (standard_points or []) if isinstance(p, str) and p.strip()]
    std_set = set(std_list)
    std_by_key: dict[str, str] = {}
    for point in std_list:
        k = canonical_tag_key(point)
        if k and k not in std_by_key:
            std_by_key[k] = point

    existing_by_key: dict[str, str] = {}
    for item in existing_tags or []:
        if not isinstance(item, str):
            continue
        cleaned_existing = clean_raw_tag(item)
        k = canonical_tag_key(cleaned_existing)
        if k and k not in existing_by_key:
            existing_by_key[k] = cleaned_existing

    result: list[str] = []
    seen_keys: set[str] = set()

    for raw in tags:
        cleaned = clean_raw_tag(raw)
        if not cleaned:
            continue
        key = canonical_tag_key(cleaned)
        if not key:
            continue

        resolved = resolve_alias(
            cleaned,
            subject=subject,
            allowed_targets=std_set if std_set else None,
        )
        if not resolved:
            resolved = std_by_key.get(key)
        if not resolved:
            resolved = existing_by_key.get(key)
        if not resolved:
            resolved = cleaned

        final_key = canonical_tag_key(resolved)
        if not final_key or final_key in seen_keys:
            continue
        seen_keys.add(final_key)
        result.append(resolved)

    return result
