"""AI 解题思路（summary）三段式分步输出规范与解析测试。"""

from __future__ import annotations

import json
import re
import unittest

from llm import build_analysis_prompt, parse_analysis_result


class TestSummaryFormatPromptAndParser(unittest.TestCase):
    """校验 build_analysis_prompt 的三段式指令、示例合法性及 parse_analysis_result 换行保留。"""

    def test_prompt_contains_three_part_step_instructions(self):
        prompt = build_analysis_prompt(subject="数学", content="已知抛物线过两点求解析式")
        self.assertIn("思路：", prompt)
        self.assertIn("结论：", prompt)
        self.assertIn("1. ", prompt)
        self.assertIn(r"\n\n", prompt)
        self.assertNotIn("若只有一问，则无需分段", prompt)

    def test_prompt_examples_are_valid_json_with_structured_summary(self):
        prompt = build_analysis_prompt(subject="数学", content="测试题目")
        json_lines = [
            line.strip()
            for line in prompt.splitlines()
            if line.strip().startswith('{"content":')
        ]
        self.assertEqual(len(json_lines), 2, "Prompt 应包含单问与多问两个 JSON 示例")

        # 1. 单问示例
        single = parse_analysis_result(json_lines[0])
        self.assertTrue(single["summary"])
        self.assertEqual(single["difficulty"], 3)
        self.assertGreaterEqual(len(single["tags"]), 1)
        self.assertIn("思路：", single["summary"])
        self.assertIn("\n1. ", single["summary"])
        self.assertIn("\n2. ", single["summary"])
        self.assertIn("\n结论：", single["summary"])

        # 2. 多问示例
        multi = parse_analysis_result(json_lines[1])
        self.assertIn("\n\n", multi["summary"])
        parts = multi["summary"].split("\n\n")
        self.assertEqual(len(parts), 2)
        self.assertTrue(parts[0].startswith("(1)"))
        self.assertTrue(parts[1].startswith("(2)"))
        for idx, part in enumerate(parts, 1):
            with self.subTest(sub_question=idx):
                self.assertIn("思路：", part)
                self.assertIn("\n1. ", part)
                self.assertIn("\n结论：", part)

    def test_parse_analysis_result_normalizes_crlf_and_preserves_breaks(self):
        raw = json.dumps(
            {
                "content": "（同上方题目内容）",
                "summary": "(1)\r\n思路：导角。\r\n1. **第一步**：推理。\r\n结论：证毕。\r\n\r\n(2)\r\n思路：计算。\r\n1. **求解**：得出结果。\r\n结论：x=2。",
                "tags": ["勾股定理"],
                "difficulty": 4,
            },
            ensure_ascii=False,
        )
        res = parse_analysis_result(raw)
        self.assertNotIn("\r", res["summary"])
        self.assertIn("\n\n(2)\n思路：计算。", res["summary"])
        self.assertEqual(res["difficulty"], 4)

    def test_prompt_with_blacklist_retains_summary_format_instructions(self):
        prompt = build_analysis_prompt(
            subject="数学",
            content="已知直角三角形两直角边为 3 和 4",
            blacklist_knowledges=["相似三角形判定（AA）"],
        )
        self.assertIn("【禁止使用的知识点（硬性约束）】", prompt)
        self.assertIn("思路：", prompt)
        self.assertIn("结论：", prompt)


if __name__ == "__main__":
    unittest.main()
