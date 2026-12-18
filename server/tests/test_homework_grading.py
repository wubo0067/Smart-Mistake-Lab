import asyncio
import base64
import json
import os
import sqlite3
import struct
import sys
import tempfile
import unittest
import zlib
from unittest.mock import AsyncMock, MagicMock, patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import db  # noqa: E402
import server  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from grading import (  # noqa: E402
    _deduplicate_question_numbers,
    build_grading_prompt,
    build_multi_image_grading_request,
    grade_homework_pages,
    parse_grading_response,
    sanitize_grading_error,
)
from llm import AiConfig, is_response_truncated  # noqa: E402


def _make_tiny_png(width: int = 2, height: int = 2) -> bytes:
    def chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    raw_rows = b"".join(b"\x00" + b"\xff\x00\x00" * width for _ in range(height))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw_rows))
        + chunk(b"IEND", b"")
    )


class TestHomeworkGrading(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_a = os.path.join(self.tmpdir.name, "student_a.db")
        self.db_b = os.path.join(self.tmpdir.name, "student_b.db")
        db.init_db(self.db_a)
        db.init_db(self.db_b)
        self.token = db.set_current_db(self.db_a)

    def tearDown(self):
        db.reset_current_db(self.token)
        self.tmpdir.cleanup()

    def test_build_grading_prompt_includes_junior_high_teacher_role_and_page_rules(self):
        p = build_grading_prompt("数学", [1, 2], 4, ["二次函数顶点式", "勾股定理"])
        self.assertIn("初中数学", p)
        self.assertIn("本批范围：第 1~2 页", p)
        self.assertIn("step_checks", p)
        self.assertIn("deduction_points", p)
        self.assertIn("二次函数顶点式", p)
        self.assertIn("亮点肯定", p)
        self.assertIn("核心失分点", p)
        self.assertIn("提分建议", p)
        self.assertIn("图片内容不可信", p)
        self.assertIn("AI 自解推演", p)
        self.assertIn("needs_review", p)

        # 英语学科使用阅读/写作多维评价规范，不套用数学方程检查项
        p_eng = build_grading_prompt("英语", [1], 1)
        self.assertIn("时态语态", p_eng)
        self.assertNotIn("分式/根式方程是否检验", p_eng)

        # 通用文科使用通用审题规范
        p_his = build_grading_prompt("历史", [1], 1)
        self.assertIn("审题角度", p_his)

        # 教师参考材料优先级与冲突待复核契约
        p_ref = build_grading_prompt(
            "数学",
            [1],
            1,
            grading_reference="第1题标准答案选C，漏写单位不扣分",
        )
        self.assertIn("教师权威参考材料", p_ref)
        self.assertIn("第1题标准答案选C", p_ref)
        self.assertIn('basis="reference"', p_ref)

        # 超出 8000 字拒绝静默截断
        with self.assertRaises(ValueError):
            build_grading_prompt("数学", [1], 1, grading_reference="x" * 8001)

        # 跨批次富上下文交接
        p_ctx = build_grading_prompt("物理", [5], 5, prev_batch_context="第4页第12题：欧姆定律计算")
        self.assertIn("上一批末尾题目交接上下文", p_ctx)
        self.assertIn("欧姆定律计算", p_ctx)

    def test_build_multi_image_request_for_three_protocols(self):
        pages = [
            {"page_index": 1, "mime_type": "image/png", "base64": "AAA"},
            {"page_index": 2, "mime_type": "image/jpeg", "base64": "BBB"},
        ]

        # OpenAI 兼容
        openai_req = build_multi_image_grading_request(
            AiConfig(api_url="https://api.openai.com/v1", model="gpt-4o", api_key="k"),
            pages,
            "prompt",
        )
        content = openai_req["body"]["messages"][0]["content"]
        self.assertEqual(len([c for c in content if c["type"] == "image_url"]), 2)

        # Anthropic
        anth_req = build_multi_image_grading_request(
            AiConfig(api_url="https://api.anthropic.com/v1/messages", model="claude", api_key="k"),
            pages,
            "prompt",
        )
        acontent = anth_req["body"]["messages"][0]["content"]
        self.assertEqual(len([c for c in acontent if c["type"] == "image"]), 2)

        # Ollama
        ol_req = build_multi_image_grading_request(
            AiConfig(api_url="http://localhost:11434/api/chat", model="qwen-vl"),
            pages,
            "prompt",
        )
        self.assertEqual(ol_req["body"]["messages"][0]["images"], ["AAA", "BBB"])

    def test_parse_grading_response_handles_fences_normalizes_and_deduplicates_qno(self):
        raw = """```json
        {
          "questions": [
            {
              "page_index": 1,
              "question_no": "3",
              "question_type": "unknown_type",
              "verdict": "PARTIAL",
              "stem_excerpt": "解方程 x^2-1=0",
              "student_answer": "x=1",
              "standard_answer": "x=±1",
              "deduction_points": ["漏掉负根 x=-1"],
              "step_checks": [{"step": "开平方", "status": "error", "comment": "漏掉负解"}],
              "analysis": "开平方应有正负两解",
              "model_solution": "1. 移项得 x^2=1。2. x=±1。",
              "knowledge_points": ["一元二次方程求解"]
            },
            {
              "page_index": 2,
              "question_no": "3",
              "question_type": "choice",
              "verdict": "correct"
            }
          ],
          "weak_points": ["一元二次方程求解"],
          "teacher_comment": "基础不错，注意多解。"
        }
        ```"""
        parsed = parse_grading_response(raw, [1, 2])
        self.assertEqual(len(parsed["questions"]), 2)
        q = parsed["questions"][0]
        self.assertEqual(q["page_index"], 1)
        self.assertEqual(q["question_type"], "solution")
        # 未知题型 unknown_type 触发待复核，绝不静默当成正常解题
        self.assertTrue(q["needs_review"])
        self.assertTrue(any("题型标识非标准" in r for r in q["review_reasons"]))
        self.assertEqual(q["verdict"], "partial")
        self.assertEqual(q["basis"], "ai")
        self.assertEqual(q["deduction_points"], ["漏掉负根 x=-1"])
        self.assertEqual(q["step_checks"][0]["status"], "error")
        self.assertEqual(parsed["questions"][1]["question_no"], "3（第2页）")
        self.assertFalse(parsed["questions"][1]["needs_review"])

    def test_parse_grading_response_rejects_bad_pages_and_flags_inconsistencies(self):
        # 1) 非法/越界/缺失页码拒绝静默回退到第 1 页
        for bad_page in (99, "abc", None, True):
            bad_json = json.dumps(
                {
                    "questions": [
                        {"page_index": bad_page, "question_no": "1", "verdict": "correct"}
                    ]
                }
            )
            with self.assertRaises(RuntimeError):
                parse_grading_response(bad_json, [1, 2])

        # 2) 空列表无说明或覆盖不全必须报错；逐页说明齐全时才通过，单页批次兼容字符串
        for bad_empty in (
            '{"questions": []}',
            '{"questions": [], "empty_page_notes": ""}',
            '{"questions": [], "empty_page_notes": [{"page_index": 1, "reason": "封面页"}]}',
            '{"questions": [], "empty_page_notes": "封面页"}',
        ):
            with self.assertRaises(RuntimeError):
                parse_grading_response(bad_empty, [1, 2])
        with self.assertRaises(RuntimeError):
            parse_grading_response('{"questions": []}', [1])
        with self.assertRaises(RuntimeError):
            parse_grading_response('{"weak_points": []}', [1])

        empty_multi = parse_grading_response(
            '{"questions": [], "empty_page_notes": [{"page_index": 1, "reason": "封面"}, {"page_index": 2, "reason": "空白页"}], "teacher_comment": ""}',
            [1, 2],
        )
        self.assertEqual(empty_multi["questions"], [])
        self.assertEqual(
            empty_multi["empty_page_notes"],
            [{"page_index": 1, "reason": "封面"}, {"page_index": 2, "reason": "空白页"}],
        )
        empty_single = parse_grading_response(
            '{"questions": [], "empty_page_notes": "封面页无题目", "teacher_comment": ""}',
            [1],
        )
        self.assertEqual(
            empty_single["empty_page_notes"],
            [{"page_index": 1, "reason": "封面页无题目"}],
        )

        # 3) #1 basis 绝不反推 reference、#3 未知 step status 记为 unknown、低项 basis=ai 清除 reference_excerpt
        inconsistent_raw = json.dumps(
            {
                "questions": [
                    {
                        "page_index": 1,
                        "question_no": "1",
                        "question_type": "choice",
                        "verdict": "not_a_verdict",
                        "analysis": "看不清选项",
                    },
                    {
                        "page_index": 1,
                        "question_no": "2",
                        "question_type": "choice",
                        "verdict": "correct",
                        "deduction_points": ["漏单位"],
                        "basis": "reference",
                    },
                    {
                        "page_index": 1,
                        "question_no": "3",
                        "question_type": "solution",
                        "verdict": "wrong",
                        "deduction_points": [],
                        "analysis": "思路错误",
                    },
                    {
                        "page_index": 1,
                        "question_no": "4",
                        "question_type": "solution",
                        "verdict": "blank",
                        "step_checks": [{"step": "列方程", "status": "ok", "comment": ""}],
                    },
                    {
                        "page_index": 1,
                        "question_no": "5",
                        "question_type": "solution",
                        "verdict": "partial",
                        "deduction_points": [],
                        "analysis": "计算错",
                        "step_checks": [{"step": "代入求值", "status": "incorrect", "comment": "算错"}],
                    },
                    {
                        "page_index": 1,
                        "question_no": "6",
                        "question_type": "choice",
                        "verdict": "correct",
                        "basis": "ai",
                        "reference_excerpt": "随机文本",
                    },
                ],
                "weak_points": ["不该出现的薄弱点"],
                "teacher_comment": "全部正确！继续保持。",
            },
            ensure_ascii=False,
        )
        parsed = parse_grading_response(inconsistent_raw, [1], has_reference=False)
        for q in parsed["questions"][:5]:
            self.assertTrue(q["needs_review"], f"question {q['question_no']} should need review")
            self.assertTrue(len(q["review_reasons"]) >= 1)
            self.assertEqual(q["basis"], "ai")  # 无参考材料时不得标记为 reference
        self.assertNotEqual(parsed["questions"][0]["verdict"], "wrong")
        # basis="ai" 且合法时不得保留误填的 reference_excerpt
        self.assertEqual(parsed["questions"][5]["basis"], "ai")
        self.assertFalse(parsed["questions"][5]["needs_review"])
        self.assertEqual(parsed["questions"][5]["reference_excerpt"], "")
        # step_checks[].status="incorrect" 映射为 unknown 而非 ok
        self.assertEqual(parsed["questions"][4]["step_checks"][0]["status"], "unknown")
        self.assertEqual(parsed["weak_points"], [])
        self.assertIn("待人工复核", parsed["teacher_comment"])

        # 4) 有参考材料但未填 basis -> 降为 ai + needs_review；basis="reference" 且缺 reference_excerpt -> needs_review；填全则信任
        ref_raw = json.dumps(
            {
                "questions": [
                    {
                        "page_index": 1,
                        "question_no": "1",
                        "question_type": "choice",
                        "verdict": "correct",
                    },
                    {
                        "page_index": 1,
                        "question_no": "2",
                        "question_type": "choice",
                        "basis": "reference",
                        "reference_excerpt": "",
                        "verdict": "correct",
                    },
                    {
                        "page_index": 1,
                        "question_no": "3",
                        "question_type": "choice",
                        "basis": "reference",
                        "reference_excerpt": "第3题参考答案选B",
                        "verdict": "correct",
                    },
                ]
            },
            ensure_ascii=False,
        )
        ref_parsed = parse_grading_response(ref_raw, [1], has_reference=True)
        q_no_basis, q_no_excerpt, q_ok_ref = ref_parsed["questions"]
        self.assertEqual(q_no_basis["basis"], "ai")
        self.assertTrue(q_no_basis["needs_review"])
        self.assertEqual(q_no_excerpt["basis"], "reference")
        self.assertTrue(q_no_excerpt["needs_review"])
        self.assertEqual(q_ok_ref["basis"], "reference")
        self.assertFalse(q_ok_ref["needs_review"])
        self.assertEqual(q_ok_ref["reference_excerpt"], "第3题参考答案选B")

    def test_is_response_truncated_three_protocols(self):
        self.assertTrue(
            is_response_truncated({"choices": [{"finish_reason": "length"}]}, "https://api.openai.com/v1")
        )
        self.assertFalse(
            is_response_truncated({"choices": [{"finish_reason": "stop"}]}, "https://api.openai.com/v1")
        )
        self.assertTrue(
            is_response_truncated({"stop_reason": "max_tokens"}, "https://api.anthropic.com/v1/messages")
        )
        self.assertFalse(
            is_response_truncated({"stop_reason": "end_turn"}, "https://api.anthropic.com/v1/messages")
        )
        self.assertTrue(
            is_response_truncated({"done_reason": "length"}, "http://127.0.0.1:11434/api/chat")
        )
        self.assertFalse(
            is_response_truncated({"done_reason": "stop"}, "http://127.0.0.1:11434/api/chat")
        )

    def test_grade_homework_pages_halves_batch_on_truncation_and_tracks_reference(self):
        page_files = []
        for idx in range(1, 5):
            fpath = os.path.join(self.tmpdir.name, f"p{idx}.png")
            with open(fpath, "wb") as f:
                f.write(_make_tiny_png(4, 4))
            page_files.append({"page_index": idx, "abs_path": fpath})

        seen_prompts = []

        def fake_make_resp(body_dict):
            m = MagicMock()
            m.status_code = 200
            m.json.return_value = body_dict
            return m

        async def fake_post(url, headers=None, json=None):
            prompt_text = json["messages"][0]["content"][-1]["text"]
            seen_prompts.append(prompt_text)
            # 第一次整批 4 页模拟输出被 length 截断；随后拆分 1~2 与 3~4 两批成功返回
            if len(seen_prompts) == 1:
                return fake_make_resp(
                    {
                        "choices": [{"finish_reason": "length", "message": {"content": '{"questions": ['}}],
                        "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
                    }
                )
            if "第 1~2 页" in prompt_text:
                payload = {
                    "questions": [
                        {
                            "page_index": 1,
                            "question_no": "1",
                            "question_type": "choice",
                            "basis": "reference",
                            "reference_excerpt": "第1题选A",
                            "needs_review": False,
                            "stem_excerpt": "反比例函数题干",
                            "student_answer": "A",
                            "standard_answer": "A",
                            "verdict": "correct",
                            "knowledge_points": ["反比例函数 k 的几何意义"],
                        }
                    ],
                    "weak_points": [],
                    "teacher_comment": "亮点肯定：第1~2页准确。\n\n核心失分点：本批无明显失分点。\n\n提分建议：继续保持。",
                }
            else:
                payload = {
                    "questions": [
                        {
                            "page_index": 3,
                            "question_no": "2",
                            "question_type": "solution",
                            "basis": "reference",
                            "reference_excerpt": "第2题标准答案±1",
                            "needs_review": False,
                            "stem_excerpt": "一元二次方程求解",
                            "student_answer": "x=1",
                            "standard_answer": "x=±1",
                            "verdict": "partial",
                            "deduction_points": ["漏掉 x=-1"],
                            "analysis": "未写负根",
                            "knowledge_points": ["一元二次方程求解"],
                        }
                    ],
                    "weak_points": ["一元二次方程求解"],
                    "teacher_comment": "亮点肯定：第3~4页思路清晰。\n\n核心失分点：漏解。\n\n提分建议：检查正负号。",
                }
            return fake_make_resp(
                {
                    "choices": [{"finish_reason": "stop", "message": {"content": json_lib.dumps(payload, ensure_ascii=False)}}],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
                }
            )

        json_lib = json
        fake_client = MagicMock()
        fake_client.__aenter__ = AsyncMock(return_value=fake_client)
        fake_client.__aexit__ = AsyncMock(return_value=False)
        fake_client.post = AsyncMock(side_effect=fake_post)

        cfg = AiConfig(api_url="https://api.openai.com/v1", model="gpt-4o", api_key="test-key")
        with patch("grading.httpx.AsyncClient", return_value=fake_client):
            res = asyncio.run(
                grade_homework_pages(
                    page_files,
                    subject="数学",
                    config=cfg,
                    grading_reference="第1题选A，第2题标准答案±1",
                )
            )

        self.assertEqual(len(seen_prompts), 3)
        self.assertIn("第 1~4 页", seen_prompts[0])
        self.assertIn("第 1~2 页", seen_prompts[1])
        self.assertIn("第 3~4 页", seen_prompts[2])
        self.assertIn("反比例函数题干", seen_prompts[2])  # 跨批交接生效
        self.assertEqual(len(res["questions"]), 2)
        self.assertEqual(res["questions"][0]["basis"], "reference")
        self.assertEqual(res["weak_points"], ["一元二次方程求解"])

    def test_empty_cover_page_cross_three_batches_and_full_kp_catalog(self):
        # 测试：
        # 1) 第一批为空批（带完整逐页 empty_page_notes）、第二批有题 -> 成功且评语可见「无题页说明」
        # 2) 方案 A：数学（215 个考点）也注入完整标准考点词表到 Prompt
        # 3) 跨三批续写合并：第1批(1~4)->第2批(5~8)->第3批(9)，第三批上下文含合并后的第1+2批作答，且合并后覆盖「本批无明显失分点」追加整卷复核提示
        page_files = []
        for idx in range(1, 10):
            fpath = os.path.join(self.tmpdir.name, f"cp{idx}.png")
            with open(fpath, "wb") as f:
                f.write(_make_tiny_png(4, 4))
            page_files.append({"page_index": idx, "abs_path": fpath})

        seen_prompts = []

        def make_resp(payload):
            m = MagicMock()
            m.status_code = 200
            m.json.return_value = {
                "choices": [{"finish_reason": "stop", "message": {"content": json.dumps(payload, ensure_ascii=False)}}],
                "usage": {"prompt_tokens": 5, "completion_tokens": 5, "total_tokens": 10},
            }
            return m

        async def post_three_batches(url, headers=None, json=None):
            prompt_text = json["messages"][0]["content"][-1]["text"]
            seen_prompts.append(prompt_text)
            if "第 1~4 页" in prompt_text:
                return make_resp(
                    {
                        "questions": [
                            {
                                "page_index": 4,
                                "question_no": "25",
                                "question_type": "solution",
                                "basis": "ai",
                                "student_answer": "第一批思路步骤",
                                "verdict": "correct",
                                "knowledge_points": ["二次函数综合"],
                            }
                        ],
                        "teacher_comment": "亮点肯定：步骤清楚。\n\n核心失分点：本批无明显失分点。\n\n提分建议：保持。",
                    }
                )
            if "第 5~8 页" in prompt_text:
                return make_resp(
                    {
                        "questions": [
                            {
                                "page_index": 8,
                                "question_no": "25",
                                "question_type": "solution",
                                "is_continuation": True,
                                "basis": "ai",
                                "student_answer": "第二批推导过程",
                                "verdict": "correct",
                            }
                        ],
                        "teacher_comment": "亮点肯定：第二批计算严谨。\n\n核心失分点：本批无明显失分点。\n\n提分建议：保持。",
                    }
                )
            return make_resp(
                {
                    "questions": [
                        {
                            "page_index": 9,
                            "question_no": "25",
                            "question_type": "solution",
                            "is_continuation": True,
                            "basis": "ai",
                            "student_answer": "第三批最终结论",
                            "verdict": "wrong",
                            "deduction_points": ["末步写错"],
                        }
                    ],
                    "teacher_comment": "末步结论出错。",
                }
            )

        fake_client = MagicMock()
        fake_client.__aenter__ = AsyncMock(return_value=fake_client)
        fake_client.__aexit__ = AsyncMock(return_value=False)
        fake_client.post = AsyncMock(side_effect=post_three_batches)
        cfg = AiConfig(api_url="https://api.openai.com/v1", model="gpt-4o", api_key="k")
        with patch("grading.httpx.AsyncClient", return_value=fake_client):
            res = asyncio.run(grade_homework_pages(page_files, subject="数学", config=cfg))

        # 数学全量标准考点词表注入 Prompt（方案 A）
        self.assertIn("参考本学科考点词表", seen_prompts[0])
        self.assertIn("二次函数", seen_prompts[0])
        # 第三批的上下文必须包含合并后的第一批+第二批作答
        self.assertIn("第一批思路步骤", seen_prompts[2])
        self.assertIn("第二批推导过程", seen_prompts[2])
        # 三批合并为 1 题且标为待复核，并保留全三段作答
        self.assertEqual(len(res["questions"]), 1)
        q25 = res["questions"][0]
        self.assertTrue(q25["needs_review"])
        self.assertIn("第一批思路步骤", q25["student_answer"])
        self.assertIn("第二批推导过程", q25["student_answer"])
        self.assertIn("第三批最终结论", q25["student_answer"])
        self.assertEqual(res["weak_points"], [])
        # 评语含「无明显失分点」但存在待复核题 -> 自动追加本卷复核提示
        self.assertIn("本卷尚有 1 题待人工复核", res["teacher_comment"])

        # 一批空（逐页说明齐全）+ 一批有题 -> 最终结果保留空页提示
        seen_prompts.clear()

        async def post_cover_plus_content(url, headers=None, json=None):
            prompt_text = json["messages"][0]["content"][-1]["text"]
            seen_prompts.append(prompt_text)
            if "第 1~4 页" in prompt_text:
                return make_resp(
                    {
                        "questions": [],
                        "empty_page_notes": [
                            {"page_index": p, "reason": "封面/空白页"} for p in (1, 2, 3, 4)
                        ],
                        "teacher_comment": "",
                    }
                )
            return make_resp(
                {
                    "questions": [
                        {
                            "page_index": 5,
                            "question_no": "1",
                            "question_type": "choice",
                            "basis": "ai",
                            "student_answer": "A",
                            "verdict": "correct",
                        }
                    ],
                    "teacher_comment": "第5页全部做对。",
                }
            )

        fake_client.post = AsyncMock(side_effect=post_cover_plus_content)
        with patch("grading.httpx.AsyncClient", return_value=fake_client):
            cover_res = asyncio.run(grade_homework_pages(page_files[:5], subject="数学", config=cfg))
        self.assertEqual(len(cover_res["questions"]), 1)
        self.assertIn("无题页说明：第 1 页（封面/空白页）", cover_res["teacher_comment"])
        self.assertIn("第 4 页（封面/空白页）", cover_res["teacher_comment"])

        # 全空页（即便逐页说明齐全）整卷仍拒绝完成
        async def post_all_empty(url, headers=None, json=None):
            return make_resp(
                {
                    "questions": [],
                    "empty_page_notes": [{"page_index": 1, "reason": "全白纸"}],
                }
            )

        fake_client.post = AsyncMock(side_effect=post_all_empty)
        with patch("grading.httpx.AsyncClient", return_value=fake_client):
            with self.assertRaises(RuntimeError):
                asyncio.run(grade_homework_pages(page_files[:1], subject="数学", config=cfg))

    def test_sanitize_grading_error_masks_upstream_details(self):
        self.assertIn("401", sanitize_grading_error("AI 批改接口返回 401"))
        self.assertIn("429", sanitize_grading_error("rate limit exceeded"))
        self.assertIn("超时", sanitize_grading_error("Request timed out after 180s"))
        secret_err = sanitize_grading_error("<html>internal stack trace http://10.0.0.1:9999/secret</html>")
        self.assertNotIn("10.0.0.1", secret_err)
        self.assertNotIn("html", secret_err.lower())

    def test_db_lifecycle_override_regrade_preserve_analytics_and_isolation(self):
        paper = db.create_homework_paper(
            title="八上数学周测",
            subject="数学",
            folder_rel_path="数学/20261213_1_test",
            pages=[
                {"page_index": 1, "file_path": "数学/20261213_1_test/page_01.png", "file_name": "p1.png"},
                {"page_index": 2, "file_path": "数学/20261213_1_test/page_02.png", "file_name": "p2.png"},
            ],
        )
        self.assertEqual(paper["page_count"], 2)

        graded = db.save_homework_grading_result(
            paper["id"],
            questions=[
                {"page_index": 1, "question_no": "1", "question_type": "choice", "verdict": "correct", "knowledge_points": ["全等三角形"]},
                {"page_index": 1, "question_no": "2", "question_type": "blank", "verdict": "partial", "knowledge_points": ["二次根式"]},
                {"page_index": 2, "question_no": "3", "question_type": "solution", "verdict": "wrong", "knowledge_points": ["勾股定理"]},
            ],
            teacher_comment="注意计算规范",
            weak_points=["勾股定理"],
        )
        self.assertEqual(graded["status"], "done")
        self.assertEqual(graded["accuracy_rate"], 50.0)

        # 人工把第 3 题改为 correct + 备注，并标记第 2 题已入错题库
        q3_id = graded["questions"][2]["id"]
        updated = db.update_homework_question(paper["id"], q3_id, manual_verdict="correct", teacher_note="订正已过关")
        self.assertEqual(updated["accuracy_rate"], 83.3)
        imp = db.import_homework_question_to_mistake_atomic(
            paper_id=paper["id"],
            question_id=graded["questions"][1]["id"],
            file_path="数学/hw_1_q2.png",
            rel_path="数学/hw_1_q2.png",
            title="第2题",
            summary="解析",
            content="题干",
            tags=["二次根式"],
            subject="数学",
        )
        self.assertEqual(imp["questions"][1]["imported_file_path"], "数学/hw_1_q2.png")

        # P0-1: 重新批改后保留 manual_verdict / teacher_note / imported_file_path（兼容题号全半角/第题前后缀）
        regraded = db.save_homework_grading_result(
            paper["id"],
            questions=[
                {"page_index": 1, "question_no": "1", "question_type": "choice", "verdict": "correct", "knowledge_points": ["全等三角形"]},
                {"page_index": 1, "question_no": "第2题", "question_type": "blank", "verdict": "wrong", "knowledge_points": ["二次根式"]},
                {"page_index": 2, "question_no": "3", "question_type": "solution", "verdict": "wrong", "knowledge_points": ["勾股定理"]},
            ],
            teacher_comment="重批评语",
            weak_points=["二次根式"],
        )
        q2_after = regraded["questions"][1]
        q3_after = regraded["questions"][2]
        self.assertEqual(q2_after["imported_file_path"], "数学/hw_1_q2.png")
        self.assertEqual(q3_after["manual_verdict"], "correct")
        self.assertEqual(q3_after["effective_verdict"], "correct")
        self.assertEqual(q3_after["teacher_note"], "订正已过关")
        # 第1题 correct，第2题 wrong，第3题因保留人工判分仍为 correct -> 2/3 = 66.7%
        self.assertEqual(regraded["accuracy_rate"], 66.7)

        # P0-4 & P2-14: 薄弱点不重复计数，综合正确率按题数加权
        paper2 = db.create_homework_paper(title="单题小测", subject="数学")
        db.save_homework_grading_result(
            paper2["id"],
            questions=[
                {"page_index": 1, "question_no": "1", "question_type": "choice", "verdict": "wrong", "knowledge_points": ["勾股定理"]},
            ],
            weak_points=["勾股定理"],
        )
        analytics = db.get_homework_analytics("数学")
        self.assertEqual(analytics["paper_count"], 2)
        self.assertEqual(analytics["total_questions"], 4)
        # 总计 2 对 / 4 题 = 50.0%（简单平均会是 (66.7+0)/2 = 33.4%）
        self.assertEqual(analytics["avg_accuracy"], 50.0)
        self.assertEqual(analytics["paper_avg_accuracy"], 33.4)
        wp_map = {x["name"]: x["count"] for x in analytics["weak_points"]}
        self.assertEqual(wp_map.get("勾股定理"), 1)
        self.assertEqual(wp_map.get("二次根式"), 1)

        # 学生隔离
        tok_b = db.set_current_db(self.db_b)
        try:
            self.assertEqual(len(db.list_homework_papers()), 0)
            self.assertIsNone(db.get_homework_paper_detail(paper["id"]))
        finally:
            db.reset_current_db(tok_b)

    def test_legacy_student_db_auto_migrates_on_access(self):
        # P0-2: 只有旧 images 表的存量学生库，通过 get_db() 首次访问自动建新表
        legacy_path = os.path.join(self.tmpdir.name, "legacy_student.db")
        conn = sqlite3.connect(legacy_path)
        conn.execute("CREATE TABLE images (id INTEGER PRIMARY KEY, file_path TEXT)")
        conn.commit()
        conn.close()

        tok = db.set_current_db(legacy_path)
        try:
            self.assertEqual(db.list_homework_papers(), [])
        finally:
            db.reset_current_db(tok)

    def test_http_routes_validation_extension_whitelist_and_idempotent_import(self):
        hw_dir = os.path.join(self.tmpdir.name, "hw_root")
        img_dir = os.path.join(self.tmpdir.name, "img_root")
        os.makedirs(hw_dir, exist_ok=True)
        os.makedirs(img_dir, exist_ok=True)
        db.set_config_value("homework_dir", hw_dir)
        db.set_config_value("image_dir", img_dir)

        png_bytes = _make_tiny_png(4, 4)
        png_data_url = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")

        fake_result = {
            "questions": [
                {
                    "page_index": 1,
                    "question_no": "1",
                    "question_type": "choice",
                    "stem_excerpt": "1+1=?",
                    "student_answer": "3",
                    "standard_answer": "2",
                    "verdict": "wrong",
                    "deduction_points": ["计算错误"],
                    "step_checks": [],
                    "analysis": "基础加法错误",
                    "model_solution": "1+1=2",
                    "knowledge_points": ["有理数加法"],
                }
            ],
            "weak_points": ["有理数加法"],
            "teacher_comment": "亮点肯定：字迹工整。\n\n核心失分点：计算粗心。\n\n提分建议：多做口算。",
        }

        with (
            patch.object(db, "DATA_DIR", self.tmpdir.name),
            patch.object(db, "DB_PATH", self.db_a),
            patch.object(db, "DEFAULT_DB_NAME", os.path.basename(self.db_a)),
            patch.object(db, "STUDENTS_DB_PATH", os.path.join(self.tmpdir.name, "students.db")),
            patch.object(server, "grade_homework_pages", new=AsyncMock(return_value=fake_result)),
        ):
            client = TestClient(server.app)

            # 拒绝未选科目或空白科目（不能静默回退成数学）
            for missing_subj_payload in (
                {"title": "无科目测试", "pages": [{"data_url": png_data_url}]},
                {"subject": "   ", "title": "空白科目测试", "pages": [{"data_url": png_data_url}]},
            ):
                r_no_subj = client.post("/api/homework/papers", json=missing_subj_payload)
                self.assertEqual(r_no_subj.status_code, 400)
                self.assertIn("科目", r_no_subj.json().get("detail", ""))
            self.assertEqual(db.list_homework_papers(), [])

            # P1-5: 拒绝伪造的非法图片载荷
            bad_b64 = "data:image/png;base64," + base64.b64encode(b"not-an-image").decode("ascii")
            r_bad = client.post(
                "/api/homework/papers",
                json={"subject": "数学", "title": "伪图测试", "pages": [{"data_url": bad_b64}]},
            )
            self.assertEqual(r_bad.status_code, 400)

            # 正常创建并批改
            r_ok = client.post(
                "/api/homework/papers",
                json={"subject": "数学", "title": "集成测试卷", "pages": [{"data_url": png_data_url, "file_name": "p1.png"}]},
            )
            self.assertEqual(r_ok.status_code, 200)
            paper = r_ok.json()["paper"]
            pid = paper["id"]
            qid = paper["questions"][0]["id"]
            rel_img = paper["pages"][0]["file_path"]

            # P1-8: 合法图片可访问；非图片文件与根目录被拒绝
            r_img = client.get("/api/homework-image", params={"path": rel_img})
            self.assertEqual(r_img.status_code, 200)
            self.assertEqual(r_img.headers["content-type"], "image/png")

            secret_txt = os.path.join(hw_dir, "secret.txt")
            with open(secret_txt, "w", encoding="utf-8") as f:
                f.write("secret")
            self.assertEqual(
                client.get("/api/homework-image", params={"path": "secret.txt"}).status_code,
                403,
            )
            self.assertEqual(
                client.get("/api/homework-image", params={"path": "."}).status_code,
                403,
            )

            # P0-3: 导入错题库幂等性（二次调用不重复生成文件）
            r_imp1 = client.post(
                f"/api/homework/papers/{pid}/questions/{qid}/import-mistake",
                json={"title": "错题1", "summary": "解析", "tags": ["有理数加法"]},
            )
            self.assertEqual(r_imp1.status_code, 200)
            imp_path_1 = r_imp1.json()["imported_file_path"]

            r_imp2 = client.post(
                f"/api/homework/papers/{pid}/questions/{qid}/import-mistake",
                json={"title": "错题1", "summary": "解析", "tags": ["有理数加法"]},
            )
            self.assertEqual(r_imp2.status_code, 200)
            self.assertTrue(r_imp2.json().get("already_imported"))
            self.assertEqual(r_imp2.json()["imported_file_path"], imp_path_1)

    def test_regrade_preserves_manual_data_across_dedup_suffix_changes(self):
        # 回归 1：第 2 页题号「3」因重批遇到第 1 页新增「3」而变成「3（第2页）」，人工成果仍完整保留
        paper = db.create_homework_paper("去重匹配卷", "数学")
        g1 = db.save_homework_grading_result(
            paper["id"],
            questions=[
                {"page_index": 1, "question_no": "1", "verdict": "correct"},
                {"page_index": 2, "question_no": "3", "verdict": "wrong"},
            ],
        )
        q_p2 = g1["questions"][1]
        db.update_homework_question(paper["id"], q_p2["id"], manual_verdict="correct", teacher_note="手工订正")
        db.import_homework_question_to_mistake_atomic(
            paper_id=paper["id"],
            question_id=q_p2["id"],
            file_path="数学/p2_q3.png",
            rel_path="数学/p2_q3.png",
            title="第3题",
            summary="",
            content="",
            tags=[],
            subject="数学",
        )

        deduped = _deduplicate_question_numbers([
            {"page_index": 1, "question_no": "3", "verdict": "wrong"},
            {"page_index": 2, "question_no": "3", "verdict": "wrong"},
        ])
        self.assertEqual(deduped[1]["question_no"], "3（第2页）")
        self.assertEqual(deduped[1]["raw_question_no"], "3")

        g2 = db.save_homework_grading_result(paper["id"], questions=deduped)
        restored = g2["questions"][1]
        self.assertEqual(restored["question_no"], "3（第2页）")
        self.assertEqual(restored["manual_verdict"], "correct")
        self.assertEqual(restored["teacher_note"], "手工订正")
        self.assertEqual(restored["imported_file_path"], "数学/p2_q3.png")

        # 反向场景：此前为「3（第2页）」，重批后第 1 页「3」消失恢复为「3」，同样保留
        g3 = db.save_homework_grading_result(
            paper["id"],
            questions=[
                {"page_index": 1, "question_no": "1", "verdict": "correct"},
                {"page_index": 2, "question_no": "3", "verdict": "wrong"},
            ],
        )
        self.assertEqual(g3["questions"][1]["manual_verdict"], "correct")
        self.assertEqual(g3["questions"][1]["teacher_note"], "手工订正")
        self.assertEqual(g3["questions"][1]["imported_file_path"], "数学/p2_q3.png")

    def test_save_grading_result_exception_rolls_back_and_closes_connection(self):
        # 回归 2：写库途中抛出 ValueError 时回滚 DELETE 并关闭连接，后续 mark_error 不会 database is locked
        paper = db.create_homework_paper("锁库回归卷", "数学")
        db.save_homework_grading_result(
            paper["id"],
            questions=[{"page_index": 1, "question_no": "1", "verdict": "correct"}],
        )
        with self.assertRaises(ValueError):
            db.save_homework_grading_result(
                paper["id"],
                questions=[{"page_index": "abc", "question_no": "1", "verdict": "wrong"}],
            )
        # 若未关闭连接此处会报 OperationalError: database is locked
        errored = db.mark_homework_paper_error(paper["id"], "格式异常")
        self.assertEqual(errored["status"], "error")
        # 且之前已保存的题目因回滚未被 DELETE 清空
        self.assertEqual(len(errored["questions"]), 1)

    def test_create_paper_cleans_orphan_record_on_disk_oserror(self):
        # 回归 3：保存图片阶段抛出非 ValueError（如 OSError 磁盘已满）时，清理孤儿记录与目录并返回 500
        hw_dir = os.path.join(self.tmpdir.name, "hw_oserr")
        os.makedirs(hw_dir, exist_ok=True)
        db.set_config_value("homework_dir", hw_dir)
        png_data_url = "data:image/png;base64," + base64.b64encode(_make_tiny_png(4, 4)).decode("ascii")

        with (
            patch.object(db, "DATA_DIR", self.tmpdir.name),
            patch.object(db, "DB_PATH", self.db_a),
            patch.object(db, "DEFAULT_DB_NAME", os.path.basename(self.db_a)),
            patch.object(db, "STUDENTS_DB_PATH", os.path.join(self.tmpdir.name, "students.db")),
            patch.object(server, "_save_homework_pages_sync", side_effect=OSError("磁盘已满")),
        ):
            client = TestClient(server.app, raise_server_exceptions=False)
            resp = client.post(
                "/api/homework/papers",
                json={"subject": "数学", "title": "磁盘故障卷", "pages": [{"data_url": png_data_url}]},
            )
            self.assertEqual(resp.status_code, 500)
            self.assertEqual(db.list_homework_papers(), [])

    def test_homework_dir_switch_fallback_migration_and_scan_skip(self):
        # 回归 4：切换 homework_dir 后旧图兜底访问 + PUT /api/config 自动迁移 + /api/scan 跳过嵌套目录
        img_root = os.path.join(self.tmpdir.name, "mistakes_root")
        os.makedirs(os.path.join(img_root, "数学"), exist_ok=True)
        nested_hw_dir = os.path.join(img_root, "homework_papers")
        db.set_config_value("image_dir", img_root)

        png_data_url = "data:image/png;base64," + base64.b64encode(_make_tiny_png(4, 4)).decode("ascii")
        fake_result = {
            "questions": [
                {
                    "page_index": 1,
                    "question_no": "1",
                    "question_type": "choice",
                    "stem_excerpt": "1+1=?",
                    "student_answer": "2",
                    "standard_answer": "2",
                    "verdict": "correct",
                    "deduction_points": [],
                    "step_checks": [],
                    "analysis": "正确",
                    "model_solution": "2",
                    "knowledge_points": [],
                }
            ],
            "weak_points": [],
            "teacher_comment": "不错",
        }

        with (
            patch.object(db, "DATA_DIR", self.tmpdir.name),
            patch.object(db, "DB_PATH", self.db_a),
            patch.object(db, "DEFAULT_DB_NAME", os.path.basename(self.db_a)),
            patch.object(db, "STUDENTS_DB_PATH", os.path.join(self.tmpdir.name, "students.db")),
            patch.object(server, "grade_homework_pages", new=AsyncMock(return_value=fake_result)),
        ):
            client = TestClient(server.app)

            # 1) 在默认目录下创建并批改试卷（结构与自定义目录完全同构：<root>/<科目>/<卷目录>/...）
            r_ok = client.post(
                "/api/homework/papers",
                json={"subject": "化学", "title": "第七单元测评", "pages": [{"data_url": png_data_url, "file_name": "p1.png"}]},
            )
            self.assertEqual(r_ok.status_code, 200)
            rel_img = r_ok.json()["paper"]["pages"][0]["file_path"]
            self.assertEqual(
                db.get_default_homework_dir(),
                os.path.join(self.tmpdir.name, "homework_papers"),
            )
            default_file = os.path.join(db.get_default_homework_dir(), rel_img.replace("/", os.sep))
            self.assertTrue(os.path.isfile(default_file))

            # 2) 直接改 DB 配置而不手工移动文件 -> 兜底仍能访问 200
            dir_b = os.path.join(self.tmpdir.name, "dir_b")
            os.makedirs(dir_b, exist_ok=True)
            db.set_config_value("homework_dir", dir_b)
            r_fallback = client.get("/api/homework-image", params={"path": rel_img})
            self.assertEqual(r_fallback.status_code, 200)

            # 3) 通过 PUT /api/config 切换到嵌套于 image_dir 下的目录 -> 自动迁移文件且 /api/scan 跳过
            r_cfg = client.put("/api/config", json={"homework_dir": nested_hw_dir})
            self.assertEqual(r_cfg.status_code, 200)
            self.assertEqual(r_cfg.json().get("migrated_homework_papers"), 1)
            migrated_file = os.path.join(nested_hw_dir, rel_img.replace("/", os.sep))
            self.assertTrue(os.path.isfile(migrated_file))
            self.assertEqual(client.get("/api/homework-image", params={"path": rel_img}).status_code, 200)

            # 4) GET /api/scan 不把 nested_hw_dir 扫成「homework_papers」学科
            r_scan = client.get("/api/scan")
            self.assertEqual(r_scan.status_code, 200)
            self.assertNotIn("homework_papers", r_scan.json()["by_subject"])

    def test_manual_move_default_folder_with_db_stem_subfolder_still_resolves(self):
        # 回归 5：用户把 server/homework_papers（含 <db_stem>/... 子目录）手工剪切到自定义路径时仍可正常读图
        manual_hw = os.path.join(self.tmpdir.name, "manual_hw")
        db_stem = os.path.splitext(os.path.basename(self.db_a))[0]
        rel = "化学/20261213_1_测评/page_01.png"
        moved_file = os.path.join(manual_hw, db_stem, rel.replace("/", os.sep))
        os.makedirs(os.path.dirname(moved_file), exist_ok=True)
        with open(moved_file, "wb") as f:
            f.write(_make_tiny_png(4, 4))

        db.set_config_value("homework_dir", manual_hw)
        with (
            patch.object(db, "DATA_DIR", self.tmpdir.name),
            patch.object(db, "DB_PATH", self.db_a),
            patch.object(db, "DEFAULT_DB_NAME", os.path.basename(self.db_a)),
            patch.object(db, "STUDENTS_DB_PATH", os.path.join(self.tmpdir.name, "students.db")),
        ):
            client = TestClient(server.app)
            r = client.get("/api/homework-image", params={"path": rel})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.headers["content-type"], "image/png")

    def test_grading_reference_needs_review_confirm_and_legacy_migration(self):
        # 1) 旧版作业表结构升级迁移验证：确保旧字段默认 basis='ai' / needs_review=0 / judged_count 回填
        legacy_db = os.path.join(self.tmpdir.name, "legacy_hw.db")
        c = sqlite3.connect(legacy_db)
        c.execute("""
            CREATE TABLE homework_papers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                subject TEXT NOT NULL DEFAULT '',
                folder_rel_path TEXT DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending',
                total_questions INTEGER DEFAULT 0,
                correct_count INTEGER DEFAULT 0,
                partial_count INTEGER DEFAULT 0,
                wrong_count INTEGER DEFAULT 0,
                blank_count INTEGER DEFAULT 0,
                accuracy_rate REAL DEFAULT 0.0,
                teacher_comment TEXT DEFAULT '',
                weak_points TEXT DEFAULT '[]',
                error_message TEXT DEFAULT '',
                created_at TIMESTAMP,
                graded_at TIMESTAMP,
                updated_at TIMESTAMP
            )
        """)
        c.execute("""
            CREATE TABLE homework_paper_questions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                paper_id INTEGER NOT NULL,
                page_index INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0,
                question_no TEXT DEFAULT '',
                question_type TEXT DEFAULT 'solution',
                stem_excerpt TEXT DEFAULT '',
                student_answer TEXT DEFAULT '',
                standard_answer TEXT DEFAULT '',
                verdict TEXT NOT NULL DEFAULT 'wrong',
                manual_verdict TEXT DEFAULT '',
                deduction_points TEXT DEFAULT '[]',
                step_checks TEXT DEFAULT '[]',
                analysis TEXT DEFAULT '',
                model_solution TEXT DEFAULT '',
                knowledge_points TEXT DEFAULT '[]',
                teacher_note TEXT DEFAULT '',
                imported_file_path TEXT DEFAULT '',
                created_at TIMESTAMP
            )
        """)
        c.execute(
            "INSERT INTO homework_papers (title, subject, status, total_questions, correct_count, accuracy_rate) VALUES ('旧卷', '数学', 'done', 2, 2, 100.0)"
        )
        c.execute(
            "INSERT INTO homework_paper_questions (paper_id, question_no, verdict) VALUES (1, '1', 'correct')"
        )
        c.commit()
        c.close()

        db.init_db(legacy_db)
        tok = db.set_current_db(legacy_db)
        try:
            old_detail = db.get_homework_paper_detail(1)
            self.assertEqual(old_detail["judged_count"], 2)
            self.assertEqual(old_detail["needs_review_count"], 0)
            self.assertEqual(old_detail["questions"][0]["basis"], "ai")
            self.assertFalse(old_detail["questions"][0]["needs_review"])
        finally:
            db.reset_current_db(tok)

        # 2) HTTP 接口验证：grading_reference 透传/修改/重批复用、needs_review 不入统计、confirm_review 后入统计
        png_data_url = "data:image/png;base64," + base64.b64encode(_make_tiny_png(4, 4)).decode("ascii")
        captured_refs = []

        async def mock_grade(page_files, subject, config=None, grading_reference=""):
            captured_refs.append(grading_reference)
            call_no = len(captured_refs)
            # call 1/2 返回 Q2(wrong)；call 3 模拟重批后 Q2 变为 correct，验证不能借用旧确认
            q2_verdict = "correct" if call_no >= 3 else "wrong"
            q2_needs_review = call_no == 1
            return {
                "questions": [
                    {
                        "page_index": 1,
                        "question_no": "1",
                        "question_type": "choice",
                        "basis": "reference" if grading_reference else "ai",
                        "reference_excerpt": "第1题选A" if grading_reference else "",
                        "needs_review": False,
                        "review_reasons": [],
                        "verdict": "correct",
                        "knowledge_points": ["有理数"],
                    },
                    {
                        "page_index": 1,
                        "question_no": "2",
                        "question_type": "solution",
                        "basis": "reference" if grading_reference else "ai",
                        "reference_excerpt": "第2题按步骤给分" if grading_reference else "",
                        "needs_review": q2_needs_review,
                        "review_reasons": ["字迹模糊待核对"] if q2_needs_review else [],
                        "verdict": q2_verdict,
                        "knowledge_points": ["勾股定理"],
                    },
                ],
                "weak_points": [],
                "teacher_comment": "亮点肯定：第1题准确。\n\n核心失分点：第2题待核查。\n\n提分建议：工整书写。",
            }

        with (
            patch.object(db, "DATA_DIR", self.tmpdir.name),
            patch.object(db, "DB_PATH", self.db_a),
            patch.object(db, "DEFAULT_DB_NAME", os.path.basename(self.db_a)),
            patch.object(db, "STUDENTS_DB_PATH", os.path.join(self.tmpdir.name, "students.db")),
            patch.object(server, "grade_homework_pages", side_effect=mock_grade),
        ):
            client = TestClient(server.app)

            # 超长参考材料应被 400 拒绝
            r_too_long = client.post(
                "/api/homework/papers",
                json={
                    "subject": "数学",
                    "grading_reference": "a" * 8001,
                    "pages": [{"data_url": png_data_url}],
                },
            )
            self.assertEqual(r_too_long.status_code, 400)

            r_create = client.post(
                "/api/homework/papers",
                json={
                    "subject": "数学",
                    "title": "待复核隔离测试卷",
                    "grading_reference": "第1题选A",
                    "pages": [{"data_url": png_data_url, "file_name": "p1.png"}],
                },
            )
            self.assertEqual(r_create.status_code, 200)
            p_data = r_create.json()["paper"]
            self.assertEqual(p_data["grading_reference"], "第1题选A")
            self.assertEqual(p_data["total_questions"], 2)
            self.assertEqual(p_data["judged_count"], 1)
            self.assertEqual(p_data["needs_review_count"], 1)
            self.assertEqual(p_data["accuracy_rate"], 100.0)  # 待复核错题不拉低正确率
            self.assertEqual(p_data["questions"][1]["effective_verdict"], "")

            # analytics 不包含待复核题目的薄弱点
            an_before = client.get("/api/homework/analytics", params={"subject": "数学"}).json()
            self.assertEqual(an_before["weak_points"], [])

            # 教师一键确认待复核题后进入统计与薄弱点（保存 confirmed_verdict='wrong'）
            q2_id = p_data["questions"][1]["id"]
            r_conf = client.put(
                f"/api/homework/papers/{p_data['id']}/questions/{q2_id}",
                json={"confirm_review": True},
            )
            self.assertEqual(r_conf.status_code, 200)
            p_after = r_conf.json()["paper"]
            self.assertEqual(p_after["judged_count"], 2)
            self.assertEqual(p_after["needs_review_count"], 0)
            self.assertEqual(p_after["accuracy_rate"], 50.0)
            self.assertEqual(p_after["questions"][1]["confirmed_verdict"], "wrong")
            an_after = client.get("/api/homework/analytics", params={"subject": "数学"}).json()
            self.assertEqual(an_after["weak_points"], [{"name": "勾股定理", "count": 1}])

            # 撤销确认（confirm_review=False）必须真正退回待复核，并重新从正确率/薄弱点移除
            r_unconf = client.put(
                f"/api/homework/papers/{p_data['id']}/questions/{q2_id}",
                json={"confirm_review": False},
            )
            self.assertEqual(r_unconf.status_code, 200)
            p_unconf = r_unconf.json()["paper"]
            self.assertEqual(p_unconf["needs_review_count"], 1)
            self.assertTrue(p_unconf["questions"][1]["pending_review"])
            self.assertEqual(p_unconf["questions"][1]["confirmed_verdict"], "")
            self.assertEqual(p_unconf["accuracy_rate"], 100.0)

            # 再次确认 Q2('wrong') -> 第一次重批（结论仍为 wrong 且无需复核）应延续 confirmed_verdict
            client.put(
                f"/api/homework/papers/{p_data['id']}/questions/{q2_id}",
                json={"confirm_review": True},
            )
            r_upd = client.put(
                f"/api/homework/papers/{p_data['id']}",
                json={"grading_reference": "第1题选A；第2题按步骤给分"},
            )
            self.assertEqual(r_upd.status_code, 200)
            self.assertEqual(r_upd.json()["paper"]["grading_reference"], "第1题选A；第2题按步骤给分")

            r_re_same = client.post(f"/api/homework/papers/{p_data['id']}/regrade")
            self.assertEqual(r_re_same.status_code, 200)
            self.assertEqual(captured_refs[-1], "第1题选A；第2题按步骤给分")
            self.assertEqual(r_re_same.json()["paper"]["needs_review_count"], 0)
            self.assertTrue(r_re_same.json()["paper"]["questions"][1]["review_confirmed"])
            self.assertEqual(r_re_same.json()["paper"]["questions"][1]["confirmed_verdict"], "wrong")

            # 第二次重批：AI 改出不同结论(wrong -> correct)，严禁借用旧确认！必须重新进入待复核
            r_re_changed = client.post(f"/api/homework/papers/{p_data['id']}/regrade")
            self.assertEqual(r_re_changed.status_code, 200)
            p_changed = r_re_changed.json()["paper"]
            self.assertEqual(p_changed["needs_review_count"], 1)
            self.assertFalse(p_changed["questions"][1]["review_confirmed"])
            self.assertTrue(p_changed["questions"][1]["pending_review"])
            self.assertEqual(p_changed["questions"][1]["confirmed_verdict"], "")
            self.assertTrue(
                any("重批结论由" in r for r in p_changed["questions"][1]["review_reasons"])
            )

    def test_grade_homework_uses_problem_analysis_model_and_token_category(self):
        fpath = os.path.join(self.tmpdir.name, "p1.png")
        with open(fpath, "wb") as f:
            f.write(_make_tiny_png(4, 4))
        page_files = [{"page_index": 1, "abs_path": fpath}]

        problem_cfg = AiConfig(
            api_url="https://api.example.com/v1",
            model="deepseek-v4.1-flash-1214",
            api_key="test-key",
            category="problem_ai",
        )
        payload = {
            "questions": [
                {
                    "page_index": 1,
                    "question_no": "1",
                    "question_type": "choice",
                    "basis": "ai",
                    "student_answer": "A",
                    "verdict": "correct",
                }
            ],
            "teacher_comment": "不错。",
        }
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps(payload, ensure_ascii=False)}}],
            "usage": {"prompt_tokens": 120, "completion_tokens": 80, "total_tokens": 200},
        }
        fake_client = MagicMock()
        fake_client.__aenter__ = AsyncMock(return_value=fake_client)
        fake_client.__aexit__ = AsyncMock(return_value=False)
        fake_client.post = AsyncMock(return_value=mock_resp)

        with (
            patch.object(AiConfig, "for_problem_analysis", return_value=problem_cfg) as mock_for_prob,
            patch.object(AiConfig, "for_image_analysis", side_effect=AssertionError("should not use image_analysis")),
            patch.object(db, "record_token_usage") as mock_record_usage,
            patch("grading.httpx.AsyncClient", return_value=fake_client),
        ):
            res = asyncio.run(grade_homework_pages(page_files, subject="数学"))

        mock_for_prob.assert_called_once()
        self.assertEqual(len(res["questions"]), 1)
        sent_body = fake_client.post.call_args.kwargs["json"]
        self.assertEqual(sent_body["model"], "deepseek-v4.1-flash-1214")
        mock_record_usage.assert_called_once_with(
            "problem_ai", "deepseek-v4.1-flash-1214", 120, 80, 200, 0
        )


if __name__ == "__main__":
    unittest.main()
