"""知识点统一治理（规范化护栏、AI 映射纠偏、考点库体检、原子合并）回归测试。"""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

import db
import llm
import server
from tag_normalizer import (
    KNOWLEDGE_POINT_ALIASES,
    canonical_tag_key,
    clean_raw_tag,
    normalize_tags_for_save,
)


class TestKnowledgePointLibraryIntegrity(unittest.TestCase):
    """持续体检：确保标准考点库与别名表自身不产生重复或拼接错误。"""

    def test_standard_points_unique_under_canonical_key(self):
        for subj, cfg in llm.SUBJECT_CONFIG.items():
            points = cfg.get("knowledge_points") or []
            seen: dict[str, str] = {}
            for p in points:
                key = canonical_tag_key(p)
                with self.subTest(subject=subj, point=p):
                    self.assertTrue(key, f"{subj} 存在空考点")
                    self.assertNotIn(
                        key,
                        seen,
                        f"{subj} 存在规范化重复考点：{seen.get(key)!r} 与 {p!r}",
                    )
                    seen[key] = p

    def test_standard_points_clean_single_line_and_bounded_length(self):
        for subj, cfg in llm.SUBJECT_CONFIG.items():
            for p in cfg.get("knowledge_points") or []:
                with self.subTest(subject=subj, point=p):
                    self.assertEqual(p, p.strip())
                    self.assertNotIn("\n", p)
                    self.assertLessEqual(len(p), 80, f"{subj} 考点过长，疑似拼接：{p}")

    def test_all_alias_targets_exist_in_standard_points(self):
        for subj, aliases in KNOWLEDGE_POINT_ALIASES.items():
            std_set = set(llm.SUBJECT_CONFIG[subj]["knowledge_points"])
            for alias, target in aliases.items():
                with self.subTest(subject=subj, alias=alias, target=target):
                    self.assertIn(
                        target,
                        std_set,
                        f"别名 {alias!r} 的目标 {target!r} 不在 {subj} 标准考点库中",
                    )


class TestTagNormalizerForSave(unittest.TestCase):
    """入库保存前规范化护栏测试。"""

    def test_clean_raw_tag_strips_accidental_quotes(self):
        self.assertEqual(
            clean_raw_tag('  "串联电路比例关系",  '),
            "串联电路比例关系",
        )
        self.assertEqual(clean_raw_tag("  相似   基础模型 "), "相似 基础模型")
        self.assertEqual(clean_raw_tag("   "), "")

    def test_aligns_width_case_whitespace_and_aliases_to_standard(self):
        math_std = llm.SUBJECT_CONFIG["数学"]["knowledge_points"]
        raw = [
            "相似三角形判定(aa)",
            "相似基础模型（反A字）",
            "相似三角形判定 1：两个角相等（AA）",
            "菱形的判定与性质",
            "斜中",
            "相似三角形判定（AA）",  # 与前一项重复，应去重
        ]
        normalized = normalize_tags_for_save(raw, math_std, subject="数学")
        self.assertEqual(
            normalized,
            [
                "相似三角形判定（AA）",
                "相似基础模型（反 A 字）",
                "菱形的性质与判定",
                "中点辅助线（直角三角形斜边中线）",
            ],
        )

    def test_reuses_existing_custom_spelling_and_preserves_new_custom_tags(self):
        math_std = llm.SUBJECT_CONFIG["数学"]["knowledge_points"]
        existing = ["建系法（坐标法）", "捏软柿子原则（避开未知数）"]
        raw = [
            "建系法(坐标法)",  # 只差半角括号，应复用已有自定义写法
            "我的专属题型笔记",  # 全新自定义标签，应原样保留
            "建系法（坐标法）",  # 重复，应去重
        ]
        normalized = normalize_tags_for_save(
            raw, math_std, subject="数学", existing_tags=existing
        )
        self.assertEqual(normalized, ["建系法（坐标法）", "我的专属题型笔记"])


class TestAiTagMappingRegressions(unittest.TestCase):
    """AI 标签映射纠偏回归测试（固化历史干跑中暴露的误映射）。"""

    def test_math_mismapping_regressions(self):
        kps = llm.MATH_KNOWLEDGE_POINTS
        cases = {
            "菱形的判定与性质": "菱形的性质与判定",
            "相似三角形，A 字模型": "相似基础模型（A 字）",
            "相似三角形，8 字模型": "相似基础模型（8 字）",
            "相似三角形，反A相似": "相似基础模型（反 A 字）",
            "相似三角形判定 2，夹角，夹边成比例": "相似三角形判定（SAS）",
            "相似三角形判定 3，边边边成比例": "相似三角形判定（SSS）",
            "矩形的性质与判定": "矩形的性质与判定",
            "相似三角形（A 字）": "相似基础模型（A 字）",
        }
        for raw_tag, expected in cases.items():
            with self.subTest(raw_tag=raw_tag):
                mapped = llm._map_tags_to_knowledge_points([raw_tag], kps, subject="数学")
                self.assertEqual(mapped, [expected])

    def test_physics_mismapping_regressions(self):
        kps = llm.PHYSICS_KNOWLEDGE_POINTS
        cases = {
            "家庭电路：开关接火线，螺丝口灯泡螺旋套接零线": "家庭电路与安全用电",
            "电路故障判断逻辑 1：电流表无示数且灯不亮为断路": "电路故障分析（短路与断路）",
            "Q放=Q吸": "热平衡方程",
        }
        for raw_tag, expected in cases.items():
            with self.subTest(raw_tag=raw_tag):
                mapped = llm._map_tags_to_knowledge_points([raw_tag], kps, subject="物理")
                self.assertEqual(mapped, [expected])


class TestTagDbAndMergeIntegration(unittest.TestCase):
    """使用临时 SQLite 数据库测试标签统计、入库规范化与原子合并接口。"""

    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.temp_db = str(Path(self.tmpdir.name) / "test_data.db")
        db.init_db(self.temp_db)
        self.token = db.set_current_db(self.temp_db)
        db.set_config_value("image_dir", self.tmpdir.name)

    def tearDown(self):
        db.reset_current_db(self.token)
        self.tmpdir.cleanup()

    def test_index_update_normalizes_and_merge_deduplicates_per_subject(self):
        # 1. 入库时自动规范化：全半角/别名直接对齐，自定义标签保留
        res1 = server.index_image(
            {
                "file_path": "数学/p1.png",
                "title": "题1",
                "tags": ["相似三角形判定(aa)", "自定义笔记 A"],
            }
        )
        self.assertEqual(res1["tags"], ["相似三角形判定（AA）", "自定义笔记 A"])

        res2 = server.index_image(
            {
                "file_path": "数学/p2.png",
                "title": "题2",
                "tags": ["相似三角形判定（AA）", "自定义笔记A", "另一个自定义"],
            }
        )
        # '自定义笔记A' 仅差空格，自动复用 p1 已存的 '自定义笔记 A'
        self.assertEqual(
            res2["tags"],
            ["相似三角形判定（AA）", "自定义笔记 A", "另一个自定义"],
        )

        # 物理同标签名不应受数学合并影响
        server.index_image(
            {
                "file_path": "物理/ph1.png",
                "title": "物理题1",
                "tags": ["另一个自定义", "热平衡方程"],
            }
        )

        # 2. 更新时也自动规范化
        upd = server.update_image(
            {
                "file_path": "数学/p2.png",
                "tags": ["相似三角形判定（AA）", "自定义笔记 A", "斜中", "另一个自定义"],
                "source": "skip",
            }
        )
        self.assertEqual(
            upd["tags"],
            [
                "相似三角形判定（AA）",
                "自定义笔记 A",
                "中点辅助线（直角三角形斜边中线）",
                "另一个自定义",
            ],
        )

        # 3. 查询学科知识点统计接口
        kp_info = server.get_knowledge_points(subject="数学")
        self.assertIn("勾股定理", kp_info["standard"])
        by_name = {item["name"]: item for item in kp_info["existing"]}
        self.assertTrue(by_name["相似三角形判定（AA）"]["is_standard"])
        self.assertEqual(by_name["相似三角形判定（AA）"]["count"], 2)
        self.assertFalse(by_name["自定义笔记 A"]["is_standard"])

        # 4. 合并数学下多个自定义标签到标准考点，应原子替换并去重，且不影响物理
        merged = server.merge_tags(
            {
                "subject": "数学",
                "source_tags": ["自定义笔记 A", "另一个自定义"],
                "target_tag": "相似三角形判定(aa)",  # 刻意传半角，接口应一并规范化
            }
        )
        self.assertEqual(merged["target_tag"], "相似三角形判定（AA）")
        self.assertEqual(merged["updated_count"], 2)

        math_items = db.get_all_images(subject="数学")
        for item in math_items:
            self.assertNotIn("自定义笔记 A", item["tags"])
            self.assertNotIn("另一个自定义", item["tags"])
            self.assertEqual(item["tags"].count("相似三角形判定（AA）"), 1)

        physics_items = db.get_all_images(subject="物理")
        self.assertEqual(physics_items[0]["tags"], ["另一个自定义", "热平衡方程"])


if __name__ == "__main__":
    unittest.main()
