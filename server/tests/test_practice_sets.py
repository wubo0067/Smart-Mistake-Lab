import os
import sqlite3
import tempfile
import unittest

import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import db  # noqa: E402


class TestPracticeSetsDB(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_a = os.path.join(self.tmpdir.name, "student_a.db")
        self.db_b = os.path.join(self.tmpdir.name, "student_b.db")
        db.init_db(self.db_a)
        db.init_db(self.db_b)
        self.token = db.set_current_db(self.db_a)

        # 预置 3 道数学错题
        conn = sqlite3.connect(self.db_a)
        rows = [
            ("数学/q1.png", "q1.png", "数学", "题 1", "思路：构造相似。\n1. 解法。\n结论：x=1", '["相似三角形"]', "unfamiliar", 0, 3),
            ("数学/q2.png", "q2.png", "数学", "题 2", "思路：配方法。", '["二次函数"]', "mastered", 2, 4),
            ("数学/q3.png", "q3.png", "数学", "题 3", "思路：分类讨论。", '["函数综合"]', "practice", 1, 5),
        ]
        for r in rows:
            conn.execute(
                """
                INSERT INTO images (file_path, file_name, subject, title, summary, tags, mastery, practice_count, difficulty, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-12-01 10:00:00')
                """,
                r,
            )
        conn.commit()
        conn.close()

    def tearDown(self):
        db.reset_current_db(self.token)
        self.tmpdir.cleanup()

    def test_create_list_append_reorder_remove_and_cleanup(self):
        pset = db.create_practice_set(
            name="二次函数冲刺",
            subject="数学",
            file_paths=["数学/q1.png", "数学/q2.png", "数学/q1.png"],
            description="考前巩固",
        )
        self.assertEqual(pset["item_count"], 2)
        self.assertEqual([it["file_path"] for it in pset["items"]], ["数学/q1.png", "数学/q2.png"])

        # 追加去重
        added = db.add_practice_set_items(pset["id"], ["数学/q2.png", "数学/q3.png"])
        self.assertEqual(added["added_count"], 1)
        self.assertEqual(added["skipped_count"], 1)
        self.assertEqual(added["set"]["item_count"], 3)

        # 重排
        reordered = db.update_practice_set(
            pset["id"],
            name="二次函数冲刺 v2",
            file_paths=["数学/q3.png", "数学/q1.png", "数学/q2.png"],
        )
        self.assertEqual(reordered["name"], "二次函数冲刺 v2")
        self.assertEqual(
            [it["file_path"] for it in reordered["items"]],
            ["数学/q3.png", "数学/q1.png", "数学/q2.png"],
        )

        # 筛选列表
        found = db.list_practice_sets(subject="数学", query="冲刺", status="not_started")
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["computed_status"], "not_started")
        self.assertEqual(len(db.list_practice_sets(subject="物理")), 0)

        # 删除原错题后，题集标记 is_missing 并可一键清理
        db.delete_image("数学/q2.png")
        detail = db.get_practice_set_detail(pset["id"])
        self.assertEqual(detail["missing_item_count"], 1)
        self.assertTrue(detail["items"][2]["is_missing"])

        cleaned = db.cleanup_missing_set_items(pset["id"])
        self.assertEqual(cleaned["item_count"], 2)
        self.assertEqual(cleaned["missing_item_count"], 0)

        # 移出单题
        after_rm = db.remove_practice_set_item(pset["id"], "数学/q3.png")
        self.assertEqual([it["file_path"] for it in after_rm["items"]], ["数学/q1.png"])
        self.assertEqual(after_rm["items"][0]["position"], 0)

    def test_multi_round_sessions_sync_practice_count_once_and_retry_wrong(self):
        pset = db.create_practice_set(
            name="综合卷",
            subject="数学",
            file_paths=["数学/q1.png", "数学/q2.png", "数学/q3.png"],
            source_type="smart",
        )
        s1 = db.start_or_resume_practice_session(pset["id"])
        self.assertEqual(s1["round_no"], 1)
        self.assertEqual(s1["total_count"], 3)

        # 续练同一轮返回相同 session id
        s1_resume = db.start_or_resume_practice_session(pset["id"])
        self.assertEqual(s1_resume["id"], s1["id"])

        # q1（原 unfamiliar, 0 次）独立做对 -> practice_count=1, mastery->practice
        r1 = db.record_practice_answer(s1["id"], "数学/q1.png", "correct", used_hint=False, duration_sec=60)
        self.assertEqual(r1["updated_problem"]["practice_count"], 1)
        self.assertEqual(r1["updated_problem"]["mastery"], "practice")

        # 同轮 q1 改判 wrong -> practice_count 仍为 1（不重复累加！）
        r1_flip = db.record_practice_answer(s1["id"], "数学/q1.png", "wrong", used_hint=False, duration_sec=75)
        self.assertEqual(r1_flip["updated_problem"]["practice_count"], 1)

        # q2（原 mastered, 2 次）标记 wrong -> 自动降级 practice, practice_count=3
        r2 = db.record_practice_answer(s1["id"], "数学/q2.png", "wrong", used_hint=True, duration_sec=120)
        self.assertEqual(r2["updated_problem"]["practice_count"], 3)
        self.assertEqual(r2["updated_problem"]["mastery"], "practice")

        # q3 做对
        db.record_practice_answer(s1["id"], "数学/q3.png", "correct", used_hint=False, duration_sec=180)

        # 结束第 1 轮
        fin1 = db.finish_practice_session(s1["id"], duration_sec=200)
        self.assertEqual(fin1["session"]["status"], "completed")
        self.assertEqual(fin1["session"]["correct_count"], 1)
        self.assertEqual(fin1["session"]["wrong_count"], 2)
        self.assertEqual(fin1["wrong_file_paths"], ["数学/q1.png", "数学/q2.png"])
        self.assertIsNone(fin1["prev_session"])

        # 验证时间线 practice_log 写入（set_practice 3 条）
        days, _ = db.get_timeline_days()
        self.assertTrue(len(days) >= 1)

        # 一键生成二刷巩固题集
        retry = db.create_retry_set_from_session(pset["id"], s1["id"])
        self.assertEqual(retry["source_type"], "retry")
        self.assertEqual(retry["source_set_id"], pset["id"])
        self.assertEqual([it["file_path"] for it in retry["items"]], ["数学/q1.png", "数学/q2.png"])

        # 开启第 2 轮，完成后应返回 prev_session = 第 1 轮
        s2 = db.start_or_resume_practice_session(pset["id"], force_new=True)
        self.assertEqual(s2["round_no"], 2)
        db.record_practice_answer(s2["id"], "数学/q1.png", "correct", used_hint=False)
        fin2 = db.finish_practice_session(s2["id"], duration_sec=90)
        self.assertEqual(fin2["prev_session"]["id"], s1["id"])
        # 没有错题时生成二刷集抛出 ValueError
        with self.assertRaises(ValueError):
            db.create_retry_set_from_session(pset["id"], s2["id"])

    def test_student_db_isolation(self):
        pset = db.create_practice_set("A 专属", "数学", ["数学/q1.png"])
        self.assertEqual(len(db.list_practice_sets()), 1)

        tok_b = db.set_current_db(self.db_b)
        try:
            self.assertEqual(len(db.list_practice_sets()), 0)
            self.assertIsNone(db.get_practice_set_detail(pset["id"]))
        finally:
            db.reset_current_db(tok_b)


if __name__ == "__main__":
    unittest.main()
