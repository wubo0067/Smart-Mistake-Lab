import base64
import os
import sqlite3
import struct
import sys
import tempfile
import unittest
import zlib
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import db  # noqa: E402
import server  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from grading import (  # noqa: E402
    _deduplicate_question_numbers,
    build_grading_prompt,
    build_multi_image_grading_request,
    parse_grading_response,
    sanitize_grading_error,
)
from llm import AiConfig  # noqa: E402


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
        self.assertIn("第 1 页", p)
        self.assertIn("第 2 页", p)
        self.assertIn("step_checks", p)
        self.assertIn("deduction_points", p)
        self.assertIn("二次函数顶点式", p)
        self.assertIn("亮点肯定", p)
        self.assertIn("核心失分点", p)
        self.assertIn("提分建议", p)

        # 非数理化学科使用通用阅卷规范，不套用数学方程检查项
        p_eng = build_grading_prompt("英语", [1], 1)
        self.assertIn("审题角度", p_eng)
        self.assertNotIn("分式/根式方程是否检验", p_eng)

        # 跨批次上下文注入
        p_ctx = build_grading_prompt("物理", [5], 5, prev_batch_context="第4页第12题：欧姆定律计算")
        self.assertIn("前序页码上下文", p_ctx)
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
              "page_index": 99,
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
        self.assertEqual(q["page_index"], 1)  # 非法页码回退到合法首页
        self.assertEqual(q["question_type"], "solution")
        self.assertEqual(q["verdict"], "partial")
        self.assertEqual(q["deduction_points"], ["漏掉负根 x=-1"])
        self.assertEqual(q["step_checks"][0]["status"], "error")
        self.assertEqual(parsed["questions"][1]["question_no"], "3（第2页）")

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


if __name__ == "__main__":
    unittest.main()
