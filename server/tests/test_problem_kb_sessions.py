import os
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import db  # noqa: E402


class TestProblemKBSessions(unittest.TestCase):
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

    def test_bind_upsert_order_normalize_and_unbind(self):
        # Windows 反斜杠自动归一化为正斜杠
        b1 = db.bind_problem_kb_session(r"数学\q1.png", "thread-1", "讲相似三角形")
        self.assertEqual(b1["file_path"], "数学/q1.png")
        db.bind_problem_kb_session("数学/q1.png", "thread-2", "讲二次函数")

        # 显式将旧记录时间调早，避免 1 秒粒度时间戳相同影响排序断言
        conn = db.get_db()
        conn.execute(
            "UPDATE problem_kb_sessions SET updated_at = '2026-01-01 10:00:00' WHERE thread_id = 'thread-1'"
        )
        conn.execute(
            "UPDATE problem_kb_sessions SET updated_at = '2026-01-01 10:05:00' WHERE thread_id = 'thread-2'"
        )
        conn.commit()
        conn.close()

        sessions = db.list_problem_kb_sessions("数学/q1.png")
        self.assertEqual([s["thread_id"] for s in sessions], ["thread-2", "thread-1"])

        # 重复绑定同一 thread_id 不产生重复记录，仅刷新 updated_at 与 title
        db.bind_problem_kb_session("数学/q1.png", "thread-1", "追问判定条件")
        sessions_after = db.list_problem_kb_sessions("数学/q1.png")
        self.assertEqual(len(sessions_after), 2)
        self.assertEqual(sessions_after[0]["thread_id"], "thread-1")
        self.assertEqual(sessions_after[0]["title"], "追问判定条件")

        # 解除绑定
        self.assertTrue(db.unbind_problem_kb_session("数学/q1.png", "thread-2"))
        self.assertFalse(db.unbind_problem_kb_session("数学/q1.png", "thread-missing"))
        self.assertEqual([s["thread_id"] for s in db.list_problem_kb_sessions("数学/q1.png")], ["thread-1"])

    def test_student_db_isolation(self):
        db.bind_problem_kb_session("物理/p1.png", "thread-a", "欧姆定律")
        self.assertEqual(len(db.list_problem_kb_sessions("物理/p1.png")), 1)

        tok_b = db.set_current_db(self.db_b)
        try:
            self.assertEqual(len(db.list_problem_kb_sessions("物理/p1.png")), 0)
        finally:
            db.reset_current_db(tok_b)


if __name__ == "__main__":
    unittest.main()
