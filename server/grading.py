"""
初中学科老师视角：多图作业卷联合批改引擎。

复用 llm.py 中的视觉模型配置（AiConfig.for_image_analysis）、三协议端点检测与 Token 统计。
支持：
- 1~4 页整卷一次多图联合批改（跨页大题连贯识别）；
- 超过 4 页自动按每批 4 页顺序分批批改并合并结果；
- 选择题 / 填空题 / 解答题（逐行核查步骤 + 扣分点 + 初中满分示范步骤）。
"""
import asyncio
import base64
import json
import mimetypes
import os
import re
from typing import Optional

import httpx

import db
from llm import (
    AiConfig,
    DEFAULT_SUBJECT_CONFIG,
    PROTOCOL_ANTHROPIC,
    PROTOCOL_OLLAMA,
    SUBJECT_CONFIG,
    _extract_json_from_tail,
    detect_protocol,
    extract_text_from_response,
    extract_usage_from_response,
    normalize_api_url,
    should_require_api_key,
)
from log import logger
from tag_normalizer import normalize_tags_for_save

MAX_PAGES_PER_BATCH = 4
VALID_QTYPES = ("choice", "blank", "solution")
VALID_VERDICTS = ("correct", "partial", "wrong", "blank")
VALID_STEP_STATUS = ("ok", "error", "missing")


def _subject_grading_hints(subject: str) -> str:
    clean = (subject or "").strip()
    if clean == "物理":
        return (
            "重点核查：已知条件单位换算（cm→m、g→kg、min→s 等）、"
            "公式写出是否规范、代入数值是否带单位、计算结果与物理单位是否齐全、"
            "电路/受力分析画图与文字阐述是否严谨。"
        )
    if clean == "化学":
        return (
            "重点核查：化学式与化合价书写、化学方程式是否配平、反应条件（点燃/加热/催化剂）、"
            "气体符号(↑)和沉淀符号(↓)、实验现象描述准确性、除杂与推断逻辑是否严密。"
        )
    if clean == "数学":
        return (
            "重点核查：解答题是否写「解：」「证明：」、移项变号与去分母符号、分式/根式方程是否检验、"
            "几何证明每步是否标明定理依据、分类讨论是否漏解、结果是否化为最简形式及是否带单位。"
        )
    return (
        "重点核查：审题角度与限定条件是否扣题、答题要点是否完整规范、"
        "专有名词与字词书写是否准确、论证或解答步骤逻辑是否清晰。"
    )


def _deduplicate_question_numbers(questions: list[dict]) -> list[dict]:
    """确保整卷题号唯一：保留 raw_question_no 供重批匹配，跨页重号展示追加「（第X页）」。"""
    seen_all: dict[str, int] = {}
    out: list[dict] = []
    for q in questions:
        item = dict(q)
        raw_no = str(item.get("raw_question_no") or item.get("question_no") or "").strip() or "未编号"
        item["raw_question_no"] = raw_no
        page_idx = int(item.get("page_index") or 1)
        if raw_no not in seen_all:
            seen_all[raw_no] = 1
            item["question_no"] = raw_no
        else:
            cnt = seen_all[raw_no] + 1
            seen_all[raw_no] = cnt
            page_candidate = f"{raw_no}（第{page_idx}页）"
            if page_candidate not in seen_all:
                seen_all[page_candidate] = 1
                item["question_no"] = page_candidate
            else:
                suffix_no = f"{raw_no} ({cnt})"
                while suffix_no in seen_all:
                    cnt += 1
                    suffix_no = f"{raw_no} ({cnt})"
                seen_all[suffix_no] = 1
                item["question_no"] = suffix_no
        out.append(item)
    return out


def sanitize_grading_error(exc: Exception | str) -> str:
    """将上游 AI 异常映射为对用户友好、不泄露内部 URL/HTML/堆栈的中文提示。"""
    msg = str(exc or "").strip()
    lower = msg.lower()
    if not msg:
        return "AI 批改失败，请稍后重试"
    if isinstance(exc, ValueError) or "配置不完整" in msg or "API Key" in msg:
        return msg[:200]
    if isinstance(exc, httpx.TimeoutException) or "timeout" in lower or "timed out" in lower:
        return "AI 批改请求超时，请检查网络或减少单批页数后重试"
    if isinstance(exc, httpx.ConnectError) or "connection" in lower:
        return "无法连接到 AI 服务，请检查网络与 API 地址配置"
    if "401" in msg or "unauthorized" in lower:
        return "AI 服务认证失败 (401)，请检查 API Key 是否正确"
    if "403" in msg or "forbidden" in lower:
        return "AI 服务拒绝访问 (403)，请检查 API Key 权限或配额"
    if "404" in msg:
        return "AI 接口地址或模型不存在 (404)，请检查模型名称与 API URL"
    if "413" in msg or "payload too large" in lower:
        return "上传的作业卷图片体积过大 (413)，请减少页数或重新上传"
    if "429" in msg or "rate limit" in lower:
        return "AI 服务触发限流或配额不足 (429)，请稍后重试"
    m_code = re.search(r"返回\s*(5\d\d)\b", msg)
    if m_code:
        return f"AI 服务暂时异常 ({m_code.group(1)})，请稍后重试"
    if "无法解析为合法 JSON" in msg or "未返回有效批改内容" in msg:
        return msg[:200]
    return "AI 批改失败，请检查视觉模型配置后重试"


def build_grading_prompt(
    subject: str,
    page_numbers: list[int],
    total_pages: int,
    knowledge_points: list[str] | None = None,
    prev_batch_context: str = "",
) -> str:
    clean_subj = (subject or "数学").strip()
    page_desc = "、".join(f"第 {p} 页" for p in page_numbers)
    kp_block = ""
    if knowledge_points:
        trimmed = [str(k).strip() for k in knowledge_points[:80] if str(k).strip()]
        if trimmed:
            kp_block = f"\n参考本学科初中标准考点（knowledge_points 优先从中选取 1~3 个）：\n{'、'.join(trimmed)}\n"

    ctx_block = ""
    if prev_batch_context and prev_batch_context.strip():
        ctx_block = (
            "\n【前序页码上下文（避免跨页大题断裂或重复编号）】\n"
            f"{prev_batch_context.strip()}\n"
            "若本页顶部是上一批最后一题的延续作答，请结合上文连贯判断，不要重复拆出相同题号。\n"
        )

    hints = _subject_grading_hints(clean_subj)

    return f"""你是一位经验丰富的初中{clean_subj}一线骨干阅卷老师，熟悉中考评分细则与学生常见失分陷阱。
现在请按页码顺序仔细审阅这批学生作业卷照片（本次包含：{page_desc}；整份作业卷共 {total_pages} 页），对每一道题进行认真、细致的批改。
{ctx_block}
【批改要求】
1. 尽量识别本次图片中的每一道题（含已作答、半途而废和空白未作答的题目），标注每题所在页码 `page_index`（必须为 {page_numbers} 中的数字）。
2. 四态判定 `verdict`：
   - `correct`：答案与关键步骤均正确；
   - `partial`：思路/答案部分正确，但存在步骤缺失、格式扣分、漏单位、漏检验、漏一种情况等（必须给出扣分点）；
   - `wrong`：核心结论错误或关键步骤出错；
   - `blank`：空白未作答。
3. 题型 `question_type` 区分与批改重点：
   - 选择题 `choice`：核对题号、学生选项与标准答案，简明说明错因与干扰项陷阱；
   - 填空题 `blank`：核对最简形式、单位、多解漏解与不等号开闭；
   - 解答/计算/证明题 `solution`：**逐行核查学生所写步骤**，填入 `step_checks`，每项含 `{{"step": "...", "status": "ok | error | missing", "comment": "..."}}`；并在 `deduction_points` 明确列出每一个扣分点，在 `model_solution` 给出规范的初中满分步骤示范。
4. 学科专项批改注意点：{hints}
5. 无法辨认的字迹请如实说明“字迹模糊/难以辨认”，切忌瞎猜。
6. 整卷评语 `teacher_comment`：用温和而严谨的初中老师口吻，**必须用空行分成 3 个清晰短段**：
   - `亮点肯定：...`
   - `核心失分点：...`（若全部做对，写“本页无明显失分点”）
   - `提分建议：...`（给出 1~2 条具体可执行建议）
{kp_block}
【严格输出格式】
只输出一个合法 JSON 对象（不要包含多余解释文字）：
{{
  "questions": [
    {{
      "page_index": {page_numbers[0]},
      "question_no": "1",
      "question_type": "choice",
      "stem_excerpt": "简明题干摘录（可含 $LaTeX$ 公式）",
      "student_answer": "学生作答摘录（未写填「未作答」）",
      "standard_answer": "标准答案",
      "verdict": "correct",
      "deduction_points": [],
      "step_checks": [
        {{"step": "步骤描述", "status": "ok", "comment": "批注"}}
      ],
      "analysis": "老师错因分析与思路点拨",
      "model_solution": "规范步骤示范（选择/填空可简写理由）",
      "knowledge_points": ["考点名"]
    }}
  ],
  "weak_points": ["高频薄弱考点"],
  "teacher_comment": "亮点肯定：...\\n\\n核心失分点：...\\n\\n提分建议：..."
}}"""


def build_multi_image_grading_request(
    config: AiConfig,
    page_images: list[dict],
    prompt: str,
) -> dict:
    """构造支持多张图片输入的三协议请求（OpenAI / Anthropic / Ollama）。"""
    api_url = normalize_api_url(config.api_url)
    protocol = detect_protocol(api_url)

    if protocol == PROTOCOL_ANTHROPIC:
        content = []
        for pg in page_images:
            content.append({"type": "text", "text": f"【第 {pg['page_index']} 页】"})
            content.append(
                {
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": pg.get("mime_type") or "image/png",
                        "data": pg["base64"],
                    },
                }
            )
        content.append({"type": "text", "text": prompt})
        headers = {
            "Content-Type": "application/json",
            "anthropic-version": "2023-06-01",
        }
        if config.api_key:
            headers["x-api-key"] = config.api_key
        return {
            "url": api_url,
            "headers": headers,
            "body": {
                "model": config.model,
                "max_tokens": config.max_tokens,
                "messages": [{"role": "user", "content": content}],
            },
        }

    if protocol == PROTOCOL_OLLAMA:
        return {
            "url": api_url,
            "headers": {"Content-Type": "application/json"},
            "body": {
                "model": config.model,
                "stream": False,
                "messages": [
                    {
                        "role": "user",
                        "content": prompt,
                        "images": [pg["base64"] for pg in page_images],
                    }
                ],
            },
        }

    # OpenAI 兼容协议
    content = []
    for pg in page_images:
        mime = pg.get("mime_type") or "image/png"
        content.append({"type": "text", "text": f"【第 {pg['page_index']} 页】"})
        content.append(
            {
                "type": "image_url",
                "image_url": {"url": f"data:{mime};base64,{pg['base64']}"},
            }
        )
    content.append({"type": "text", "text": prompt})
    headers = {"Content-Type": "application/json"}
    if config.api_key:
        headers["Authorization"] = f"Bearer {config.api_key}"
    return {
        "url": api_url,
        "headers": headers,
        "body": {
            "model": config.model,
            "max_tokens": config.max_tokens,
            "messages": [{"role": "user", "content": content}],
        },
    }


def _strip_json_fences(text: str) -> str:
    s = (text or "").strip()
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", s, flags=re.IGNORECASE)
    if m:
        return m.group(1).strip()
    return s


def parse_grading_response(raw_text: str, allowed_pages: list[int]) -> dict:
    """容错解析模型返回的批改 JSON 并规范化所有字段。"""
    if not raw_text or not str(raw_text).strip():
        raise RuntimeError("AI 未返回有效批改内容")

    cleaned = _strip_json_fences(raw_text)
    data = None
    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        tail = _extract_json_from_tail(raw_text)
        if tail:
            try:
                data = json.loads(tail)
            except json.JSONDecodeError:
                data = None

    if not isinstance(data, dict):
        raise RuntimeError("AI 批改输出无法解析为合法 JSON，请重试")

    allowed = sorted(set(int(p) for p in allowed_pages)) if allowed_pages else [1]
    default_page = allowed[0]

    raw_questions = data.get("questions")
    if not isinstance(raw_questions, list):
        raw_questions = []

    norm_questions = []
    for idx, q in enumerate(raw_questions):
        if not isinstance(q, dict):
            continue
        try:
            page_idx = int(q.get("page_index") or default_page)
        except (TypeError, ValueError):
            page_idx = default_page
        if page_idx not in allowed:
            page_idx = default_page

        qtype = str(q.get("question_type") or "solution").strip().lower()
        if qtype not in VALID_QTYPES:
            qtype = "solution"

        verdict = str(q.get("verdict") or "wrong").strip().lower()
        if verdict not in VALID_VERDICTS:
            verdict = "wrong"

        deductions = q.get("deduction_points")
        if isinstance(deductions, list):
            norm_deductions = [str(x).strip() for x in deductions if str(x).strip()]
        elif isinstance(deductions, str) and deductions.strip():
            norm_deductions = [deductions.strip()]
        else:
            norm_deductions = []

        step_checks_raw = q.get("step_checks")
        norm_steps = []
        if isinstance(step_checks_raw, list):
            for sc in step_checks_raw:
                if not isinstance(sc, dict):
                    continue
                st = str(sc.get("status") or "ok").strip().lower()
                if st not in VALID_STEP_STATUS:
                    st = "ok"
                step_text = str(sc.get("step") or "").strip()
                if not step_text:
                    continue
                norm_steps.append(
                    {
                        "step": step_text,
                        "status": st,
                        "comment": str(sc.get("comment") or "").strip(),
                    }
                )

        kps = q.get("knowledge_points")
        norm_kps = (
            [str(x).strip() for x in kps if str(x).strip()]
            if isinstance(kps, list)
            else []
        )

        norm_questions.append(
            {
                "page_index": page_idx,
                "question_no": str(q.get("question_no") or (idx + 1)).strip(),
                "question_type": qtype,
                "stem_excerpt": str(q.get("stem_excerpt") or "").strip(),
                "student_answer": str(q.get("student_answer") or "").strip(),
                "standard_answer": str(q.get("standard_answer") or "").strip(),
                "verdict": verdict,
                "deduction_points": norm_deductions,
                "step_checks": norm_steps,
                "analysis": str(q.get("analysis") or "").strip(),
                "model_solution": str(q.get("model_solution") or "").strip(),
                "knowledge_points": norm_kps,
            }
        )

    weak_raw = data.get("weak_points")
    weak_points = (
        [str(x).strip() for x in weak_raw if str(x).strip()]
        if isinstance(weak_raw, list)
        else []
    )
    return {
        "questions": _deduplicate_question_numbers(norm_questions),
        "weak_points": weak_points,
        "teacher_comment": str(data.get("teacher_comment") or "").strip(),
    }


def _load_page_image_payload(page_info: dict) -> dict:
    abs_path = page_info["abs_path"]
    if not os.path.isfile(abs_path):
        raise FileNotFoundError(f"作业卷图片不存在：{abs_path}")
    mime_type, _ = mimetypes.guess_type(abs_path)
    if not mime_type or not mime_type.startswith("image/"):
        mime_type = "image/png"
    with open(abs_path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return {
        "page_index": int(page_info["page_index"]),
        "mime_type": mime_type,
        "base64": b64,
    }


async def grade_homework_pages(
    page_files: list[dict],
    subject: str,
    config: Optional[AiConfig] = None,
) -> dict:
    """对整份作业卷的多张图片执行初中老师视角 AI 联合批改（超 4 页自动分批汇总）。"""
    if not page_files:
        raise ValueError("作业卷没有可批改的图片")

    cfg = config or AiConfig.for_image_analysis()
    api_url = normalize_api_url(cfg.api_url)
    if not api_url or not cfg.model.strip():
        raise ValueError("AI 视觉模型配置不完整：请先在「配置&统计」设置图片识别模型的 API URL 和模型名")
    if should_require_api_key(api_url) and not cfg.api_key:
        raise ValueError("该视觉模型端点需要 API Key，请先在「配置&统计」配置")

    # 改卷输出 JSON 较长，保障足够 max_tokens 与 timeout
    run_cfg = AiConfig(
        api_url=api_url,
        model=cfg.model,
        api_key=cfg.api_key,
        timeout=max(float(cfg.timeout or 120.0), 180.0),
        max_tokens=max(int(cfg.max_tokens or 4096), 6144),
        category="image_analysis",
    )

    subj_cfg = SUBJECT_CONFIG.get(subject, DEFAULT_SUBJECT_CONFIG)
    std_kps = subj_cfg.get("knowledge_points") or []
    existing_tags = (
        await asyncio.to_thread(
            lambda: [item["name"] for item in db.get_subject_tag_stats(subject)]
        )
        if subject
        else []
    )

    total_pages = len(page_files)
    all_questions: list[dict] = []
    all_weak: list[str] = []
    batch_comments: list[tuple[list[int], str]] = []
    prev_batch_context = ""

    async with httpx.AsyncClient(timeout=run_cfg.timeout, trust_env=False) as client:
        for start in range(0, total_pages, MAX_PAGES_PER_BATCH):
            batch = page_files[start : start + MAX_PAGES_PER_BATCH]
            page_nums = [int(p["page_index"]) for p in batch]
            page_images = await asyncio.to_thread(
                lambda b=batch: [_load_page_image_payload(p) for p in b]
            )
            prompt = build_grading_prompt(
                subject=subject,
                page_numbers=page_nums,
                total_pages=total_pages,
                knowledge_points=std_kps,
                prev_batch_context=prev_batch_context,
            )
            req = build_multi_image_grading_request(run_cfg, page_images, prompt)
            logger.info(
                f"[grading] 批改作业卷：{subject}，页码={page_nums}，模型={run_cfg.model}"
            )
            resp = await client.post(req["url"], headers=req["headers"], json=req["body"])
            if resp.status_code >= 400:
                logger.error(
                    f"[grading] 上游返回错误 status={resp.status_code}: {resp.text[:500]}"
                )
                raise RuntimeError(f"AI 批改接口返回 {resp.status_code}")
            data = resp.json()
            usage = extract_usage_from_response(data, run_cfg.api_url)
            if usage["total"] > 0:
                db.record_token_usage(
                    "image_analysis",
                    run_cfg.model,
                    usage["prompt"],
                    usage["completion"],
                    usage["total"],
                    usage["cached"],
                )
            raw_text = extract_text_from_response(data, run_cfg.api_url)
            parsed = parse_grading_response(raw_text, page_nums)

            for q in parsed["questions"]:
                q["knowledge_points"] = normalize_tags_for_save(
                    q.get("knowledge_points") or [],
                    std_kps,
                    subject=subject,
                    existing_tags=existing_tags,
                )
                all_questions.append(q)
            if parsed["questions"]:
                tail_qs = parsed["questions"][-2:]
                prev_batch_context = "；".join(
                    f"第{q['page_index']}页第{q['question_no']}题：{str(q.get('stem_excerpt') or '')[:40]}"
                    for q in tail_qs
                )
            for wp in parsed["weak_points"]:
                if wp not in all_weak:
                    all_weak.append(wp)
            if parsed["teacher_comment"]:
                batch_comments.append((page_nums, parsed["teacher_comment"]))

    if len(batch_comments) <= 1:
        merged_comment = batch_comments[0][1] if batch_comments else ""
    else:
        parts = []
        for pnums, comment in batch_comments:
            label = (
                f"第 {pnums[0]}~{pnums[-1]} 页"
                if len(pnums) > 1 and pnums[0] != pnums[-1]
                else f"第 {pnums[0]} 页"
            )
            parts.append(f"【{label}】{comment}")
        merged_comment = "\n\n".join(parts)

    return {
        "questions": _deduplicate_question_numbers(all_questions),
        "weak_points": all_weak,
        "teacher_comment": merged_comment,
    }
