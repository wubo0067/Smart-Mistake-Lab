import re
import sqlite3
import json
import os
import contextvars
from collections import Counter
from log import logger
from datetime import datetime
from path_resolver import to_db_image_path


def _now() -> str:
    """返回本地时间的 ISO 格式字符串"""
    return datetime.now().isoformat(sep=" ", timespec="seconds")


# 数据目录：所有学生库与注册表都放在这里
DATA_DIR = os.path.dirname(os.path.abspath(__file__))
# 默认（第一个）学生库：沿用历史 data.db，老数据零迁移
DEFAULT_DB_NAME = "data.db"
DB_PATH = os.path.join(DATA_DIR, DEFAULT_DB_NAME)
# 学生注册表：只存学生名单，与错题数据分库
STUDENTS_DB_PATH = os.path.join(DATA_DIR, "students.db")

# 当前请求使用的学生库（每个请求独立，避免并发串库）。
# 未显式设置时回退到默认库，保证单学生/未登录场景可用。
_current_db: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "current_db", default=None
)


def set_current_db(db_file: str | None) -> contextvars.Token:
    """设置当前请求使用的学生库（文件名或绝对路径）。返回 token 便于 reset。"""
    if not db_file:
        return _current_db.set(None)
    path = db_file if os.path.isabs(db_file) else os.path.join(DATA_DIR, db_file)
    return _current_db.set(path)


def get_current_db_path() -> str:
    """当前请求实际使用的数据库绝对路径。"""
    return _current_db.get() or DB_PATH


def reset_current_db(token: contextvars.Token) -> None:
    """请求结束后恢复当前学生库上下文。"""
    try:
        _current_db.reset(token)
    except ValueError:
        pass


# 已在当前进程执行过 schema 初始化的数据库路径集合（按规范化绝对路径缓存）
_INITIALIZED_DBS: set[str] = set()


def _db_cache_key(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def ensure_db_initialized(db_path: str | None = None) -> None:
    """确保指定学生库已执行 schema 迁移（进程内 O(1) 缓存，避免存量学生库缺表）。"""
    target = db_path or get_current_db_path()
    key = _db_cache_key(target)
    if key in _INITIALIZED_DBS:
        return
    init_db(target)


def get_db():
    """
    获取数据库连接，设置 row_factory 为 sqlite3.Row 以便按列名访问。
    连接的是「当前学生」对应的库（由 set_current_db 决定），未设置时用默认库。"""
    target = get_current_db_path()
    ensure_db_initialized(target)
    conn = sqlite3.connect(target)
    conn.row_factory = sqlite3.Row
    return conn


def init_all_student_dbs() -> int:
    """启动时统一初始化默认库与所有已注册学生库，防止存量多学生库缺失新表。"""
    init_students_db()
    targets: list[str] = [DB_PATH]
    seen = {_db_cache_key(DB_PATH)}
    for student in list_students():
        db_file = (student.get("db_file") or "").strip()
        if not db_file:
            continue
        path = db_file if os.path.isabs(db_file) else os.path.join(DATA_DIR, db_file)
        k = _db_cache_key(path)
        if k not in seen:
            seen.add(k)
            targets.append(path)
    for path in targets:
        init_db(path)
    return len(targets)


# --- 学生注册表（多账户） ---


def get_students_db():
    """获取学生注册表连接（始终指向 students.db，不受当前学生切换影响）。"""
    conn = sqlite3.connect(STUDENTS_DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_students_db():
    """创建学生注册表；若为空则把历史 data.db 登记为「默认」学生。"""
    conn = get_students_db()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            db_file TEXT NOT NULL,
            created_at TIMESTAMP
        )
        """)
    # 全局配置表：跨学生共享的配置（如 sida-agent 服务地址），与错题数据无关
    conn.execute("""
        CREATE TABLE IF NOT EXISTS global_config (
            key TEXT PRIMARY KEY,
            value TEXT
        )
        """)
    conn.commit()
    count = conn.execute("SELECT COUNT(*) AS c FROM students").fetchone()["c"]
    if count == 0:
        conn.execute(
            "INSERT INTO students (name, db_file, created_at) VALUES (?, ?, ?)",
            ("默认", DEFAULT_DB_NAME, _now()),
        )
        conn.commit()
    conn.close()


def list_students() -> list[dict]:
    """返回所有学生（按 id 升序）。"""
    init_students_db()
    conn = get_students_db()
    rows = conn.execute(
        "SELECT id, name, db_file, created_at FROM students ORDER BY id ASC"
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_student(student_id: int) -> dict | None:
    init_students_db()
    conn = get_students_db()
    row = conn.execute(
        "SELECT id, name, db_file, created_at FROM students WHERE id = ?",
        (student_id,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def resolve_student_db(student_id: int | None) -> str:
    """把学生 id 解析为库文件名；无效/为空时回退到第一个学生（默认库）。"""
    init_students_db()
    if student_id is not None:
        student = get_student(student_id)
        if student:
            return student["db_file"]
    students = list_students()
    return students[0]["db_file"] if students else DEFAULT_DB_NAME


def create_student(name: str) -> dict:
    """新建学生：登记到注册表并对其专属库执行 init_db。"""
    name = (name or "").strip()
    if not name:
        raise ValueError("学生名不能为空")
    init_students_db()
    conn = get_students_db()
    try:
        cur = conn.execute(
            "INSERT INTO students (name, db_file, created_at) VALUES (?, ?, ?)",
            (name, "", _now()),
        )
        sid = cur.lastrowid
        if sid is None:
            conn.close()
            raise ValueError("创建学生失败：未获取到学生 ID")
        db_file = f"data_s{sid}.db"
        conn.execute("UPDATE students SET db_file = ? WHERE id = ?", (db_file, sid))
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        raise ValueError("该学生名已存在")
    conn.close()
    init_db(os.path.join(DATA_DIR, db_file))
    student = get_student(sid)
    if student is None:
        raise ValueError("创建学生失败")
    return student


def rename_student(student_id: int, name: str) -> dict:
    name = (name or "").strip()
    if not name:
        raise ValueError("学生名不能为空")
    init_students_db()
    conn = get_students_db()
    try:
        cur = conn.execute(
            "UPDATE students SET name = ? WHERE id = ?", (name, student_id)
        )
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        raise ValueError("该学生名已存在")
    changed = cur.rowcount
    conn.close()
    if not changed:
        raise ValueError("学生不存在")
    student = get_student(student_id)
    if student is None:
        raise ValueError("学生不存在")
    return student


def delete_student(student_id: int) -> bool:
    """删除学生：移除注册行并删除其专属库文件（图片文件保留）。
    不允许删除最后一个学生（默认库）。"""
    init_students_db()
    student = get_student(student_id)
    if not student:
        raise ValueError("学生不存在")
    students = list_students()
    if len(students) <= 1:
        raise ValueError("至少需要保留一个学生，无法删除")
    conn = get_students_db()
    conn.execute("DELETE FROM students WHERE id = ?", (student_id,))
    conn.commit()
    conn.close()
    db_file = student["db_file"]
    # 默认库（资源篮）不删文件，避免误删历史数据
    if db_file and db_file != DEFAULT_DB_NAME:
        path = os.path.join(DATA_DIR, db_file)
        try:
            if os.path.exists(path):
                os.remove(path)
        except OSError as exc:  # noqa: BLE001
            logger.warning(f"[DB] 删除学生库文件失败 {path}：{exc}")
    return True


def init_db(db_path: str | None = None):
    """初始化指定库（默认：当前学生库）。db_path 为空时用当前请求库。"""
    target = db_path or get_current_db_path()
    conn = sqlite3.connect(target)
    conn.row_factory = sqlite3.Row
    conn.execute("""
        CREATE TABLE IF NOT EXISTS images (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path TEXT UNIQUE NOT NULL,
            file_name TEXT NOT NULL,
            subject TEXT DEFAULT '',
            title TEXT DEFAULT '',
            summary TEXT DEFAULT '',
            content TEXT DEFAULT '',
            tags TEXT DEFAULT '[]',
            notes TEXT DEFAULT '',
            mastery TEXT DEFAULT '',
            practice_count INTEGER DEFAULT 0,
            last_practiced_at TIMESTAMP,
            solution TEXT DEFAULT '',
            difficulty INTEGER DEFAULT 3,
            indexed_at TIMESTAMP,
            created_at TIMESTAMP
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS config (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    """)
    # 为已有数据库添加新字段（如果不存在）
    try:
        conn.execute('ALTER TABLE images ADD COLUMN notes TEXT DEFAULT ""')
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute('ALTER TABLE images ADD COLUMN mastery TEXT DEFAULT ""')
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute("ALTER TABLE images ADD COLUMN practice_count INTEGER DEFAULT 0")
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute("ALTER TABLE images ADD COLUMN last_practiced_at TIMESTAMP")
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute('ALTER TABLE images ADD COLUMN solution TEXT DEFAULT ""')
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute('ALTER TABLE images ADD COLUMN content TEXT DEFAULT ""')
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute('ALTER TABLE images ADD COLUMN subject TEXT DEFAULT ""')
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute("ALTER TABLE images ADD COLUMN difficulty INTEGER DEFAULT 3")
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute(
            "ALTER TABLE images ADD COLUMN is_focus_practice INTEGER DEFAULT 0"
        )
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute("ALTER TABLE images ADD COLUMN focus_marked_at TIMESTAMP")
    except sqlite3.OperationalError:
        pass
    # 新增 practice_log 表（记录解答编辑的流水日志）
    conn.execute("""
        CREATE TABLE IF NOT EXISTS practice_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path TEXT NOT NULL,
            action TEXT NOT NULL,
            created_at TIMESTAMP
        )
    """)
    # 为 practice_log 建索引
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_practice_log_date ON practice_log(created_at)"
        )
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_practice_log_file ON practice_log(file_path)"
        )
    except sqlite3.OperationalError:
        pass
    # 为 subject 建索引以加速按学科查询
    try:
        conn.execute("CREATE INDEX IF NOT EXISTS idx_images_subject ON images(subject)")
    except sqlite3.OperationalError:
        pass
    # 为 mastery 建索引以加速按掌握程度筛选
    try:
        conn.execute("CREATE INDEX IF NOT EXISTS idx_images_mastery ON images(mastery)")
    except sqlite3.OperationalError:
        pass
    # 为重点练建索引
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_images_focus_practice ON images(is_focus_practice)"
        )
    except sqlite3.OperationalError:
        pass
    # 修复旧数据：difficulty 为空或非法时统一设为 3
    conn.execute(
        "UPDATE images SET difficulty = 3 WHERE difficulty IS NULL OR difficulty < 1 OR difficulty > 5"
    )
    # AI token 用量明细表（仅保留当月，跨月自动清理，用于当月每日统计）
    conn.execute("""
        CREATE TABLE IF NOT EXISTS ai_token_usage (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            category TEXT NOT NULL,
            model TEXT DEFAULT '',
            prompt_tokens INTEGER DEFAULT 0,
            completion_tokens INTEGER DEFAULT 0,
            total_tokens INTEGER DEFAULT 0,
            cached_tokens INTEGER DEFAULT 0,
            created_at TIMESTAMP
        )
    """)
    # 旧库补列：cached_tokens（cache 命中的输入 token 数）
    try:
        conn.execute(
            "ALTER TABLE ai_token_usage ADD COLUMN cached_tokens INTEGER DEFAULT 0"
        )
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_ai_token_usage_cat_date ON ai_token_usage(category, created_at)"
        )
    except sqlite3.OperationalError:
        pass
    # AI token 历史累计表（按类别永久累计，不随跨月清理，用于历史总消耗）
    conn.execute("""
        CREATE TABLE IF NOT EXISTS ai_token_total (
            category TEXT PRIMARY KEY,
            prompt_tokens INTEGER DEFAULT 0,
            completion_tokens INTEGER DEFAULT 0,
            total_tokens INTEGER DEFAULT 0,
            cached_tokens INTEGER DEFAULT 0,
            calls INTEGER DEFAULT 0
        )
    """)
    # 题集（组题与多轮训练）表：天然按学生库隔离
    conn.execute("""
        CREATE TABLE IF NOT EXISTS practice_sets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            subject TEXT NOT NULL DEFAULT '',
            description TEXT DEFAULT '',
            source_type TEXT NOT NULL DEFAULT 'manual',
            source_set_id INTEGER DEFAULT NULL,
            is_archived INTEGER DEFAULT 0,
            created_at TIMESTAMP,
            updated_at TIMESTAMP,
            last_practiced_at TIMESTAMP
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS practice_set_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            set_id INTEGER NOT NULL,
            file_path TEXT NOT NULL,
            position INTEGER NOT NULL DEFAULT 0,
            added_at TIMESTAMP,
            UNIQUE(set_id, file_path)
        )
    """)
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_psi_set_pos ON practice_set_items(set_id, position)"
        )
    except sqlite3.OperationalError:
        pass
    conn.execute("""
        CREATE TABLE IF NOT EXISTS practice_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            set_id INTEGER NOT NULL,
            round_no INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'in_progress',
            total_count INTEGER NOT NULL DEFAULT 0,
            correct_count INTEGER NOT NULL DEFAULT 0,
            wrong_count INTEGER NOT NULL DEFAULT 0,
            duration_sec INTEGER NOT NULL DEFAULT 0,
            started_at TIMESTAMP,
            finished_at TIMESTAMP
        )
    """)
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_psess_set ON practice_sessions(set_id, round_no DESC)"
        )
    except sqlite3.OperationalError:
        pass
    conn.execute("""
        CREATE TABLE IF NOT EXISTS practice_session_answers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL,
            file_path TEXT NOT NULL,
            result TEXT NOT NULL,
            used_hint INTEGER DEFAULT 0,
            answered_at TIMESTAMP,
            UNIQUE(session_id, file_path)
        )
    """)
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_psa_sess ON practice_session_answers(session_id)"
        )
    except sqlite3.OperationalError:
        pass
    # 错题与知识库（sida-agent）会话绑定表：按学生库天然隔离
    conn.execute("""
        CREATE TABLE IF NOT EXISTS problem_kb_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path TEXT NOT NULL,
            thread_id TEXT NOT NULL,
            title TEXT DEFAULT '',
            created_at TIMESTAMP,
            updated_at TIMESTAMP,
            UNIQUE(file_path, thread_id)
        )
    """)
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_pkb_file_updated ON problem_kb_sessions(file_path, updated_at DESC)"
        )
    except sqlite3.OperationalError:
        pass
    # 作业卷批改（整卷 -> 多页原图 -> 逐题判定与步骤检查）表：按学生库天然隔离
    conn.execute("""
        CREATE TABLE IF NOT EXISTS homework_papers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            subject TEXT NOT NULL DEFAULT '',
            folder_rel_path TEXT DEFAULT '',
            grading_reference TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            total_questions INTEGER DEFAULT 0,
            judged_count INTEGER DEFAULT 0,
            needs_review_count INTEGER DEFAULT 0,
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
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_hw_papers_subj_date ON homework_papers(subject, created_at DESC)"
        )
    except sqlite3.OperationalError:
        pass
    conn.execute("""
        CREATE TABLE IF NOT EXISTS homework_paper_pages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            paper_id INTEGER NOT NULL,
            page_index INTEGER NOT NULL DEFAULT 1,
            file_path TEXT NOT NULL,
            file_name TEXT DEFAULT '',
            created_at TIMESTAMP,
            UNIQUE(paper_id, page_index)
        )
    """)
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_hw_pages_paper ON homework_paper_pages(paper_id, page_index ASC)"
        )
    except sqlite3.OperationalError:
        pass
    conn.execute("""
        CREATE TABLE IF NOT EXISTS homework_paper_questions (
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
            basis TEXT DEFAULT 'ai',
            reference_excerpt TEXT DEFAULT '',
            needs_review INTEGER DEFAULT 0,
            review_reasons TEXT DEFAULT '[]',
            review_confirmed INTEGER DEFAULT 0,
            confirmed_verdict TEXT DEFAULT '',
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
    try:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_hw_q_paper ON homework_paper_questions(paper_id, sort_order ASC, id ASC)"
        )
    except sqlite3.OperationalError:
        pass
    for ddl in (
        "ALTER TABLE homework_papers ADD COLUMN grading_reference TEXT DEFAULT ''",
        "ALTER TABLE homework_papers ADD COLUMN judged_count INTEGER DEFAULT 0",
        "ALTER TABLE homework_papers ADD COLUMN needs_review_count INTEGER DEFAULT 0",
        "ALTER TABLE homework_paper_questions ADD COLUMN basis TEXT DEFAULT 'ai'",
        "ALTER TABLE homework_paper_questions ADD COLUMN reference_excerpt TEXT DEFAULT ''",
        "ALTER TABLE homework_paper_questions ADD COLUMN needs_review INTEGER DEFAULT 0",
        "ALTER TABLE homework_paper_questions ADD COLUMN review_reasons TEXT DEFAULT '[]'",
        "ALTER TABLE homework_paper_questions ADD COLUMN review_confirmed INTEGER DEFAULT 0",
        "ALTER TABLE homework_paper_questions ADD COLUMN confirmed_verdict TEXT DEFAULT ''",
    ):
        try:
            conn.execute(ddl)
        except sqlite3.OperationalError:
            pass
    try:
        conn.execute(
            """
            UPDATE homework_papers
            SET judged_count = MAX(0, total_questions - COALESCE(needs_review_count, 0))
            WHERE COALESCE(judged_count, 0) = 0
              AND total_questions > COALESCE(needs_review_count, 0)
            """
        )
    except sqlite3.OperationalError:
        pass
    try:
        conn.execute(
            "ALTER TABLE ai_token_total ADD COLUMN cached_tokens INTEGER DEFAULT 0"
        )
    except sqlite3.OperationalError:
        pass
    conn.commit()
    conn.close()
    _INITIALIZED_DBS.add(_db_cache_key(target))


# --- Config ---


def get_config_value(key: str) -> str | None:
    conn = get_db()
    row = conn.execute("SELECT value FROM config WHERE key = ?", (key,)).fetchone()
    conn.close()
    return row["value"] if row else None


def set_config_value(key: str, value: str):
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)", (key, value)
    )
    conn.commit()
    conn.close()


# --- 全局配置（跨学生共享，存 students.db 的 global_config 表） ---


def get_global_config_value(key: str) -> str | None:
    init_students_db()
    conn = get_students_db()
    row = conn.execute(
        "SELECT value FROM global_config WHERE key = ?", (key,)
    ).fetchone()
    conn.close()
    return row["value"] if row else None


def set_global_config_value(key: str, value: str):
    init_students_db()
    conn = get_students_db()
    conn.execute(
        "INSERT OR REPLACE INTO global_config (key, value) VALUES (?, ?)",
        (key, value),
    )
    conn.commit()
    conn.close()


# 知识库会话列表每批拉取条数（分页 PAGE_SIZE）：默认 20，最大 200（与 sida-agent 上游 limit 上限一致）
CHAT_SESSION_PAGE_SIZE_DEFAULT = 20
CHAT_SESSION_PAGE_SIZE_MAX = 200


def get_chat_session_page_size() -> int:
    """从全局配置获取知识库会话列表每批条数，默认 20，钳制到 1–200。"""
    val = get_global_config_value("chat_session_page_size")
    if val is not None:
        try:
            num = int(val)
            if num < 1:
                num = 1
            if num > CHAT_SESSION_PAGE_SIZE_MAX:
                num = CHAT_SESSION_PAGE_SIZE_MAX
            return num
        except (ValueError, TypeError):
            pass
    return CHAT_SESSION_PAGE_SIZE_DEFAULT


# --- Image CRUD ---


def get_all_indexed_paths() -> set[str]:
    conn = get_db()
    rows = conn.execute("SELECT file_path FROM images").fetchall()
    conn.close()
    return {r["file_path"] for r in rows}


def _build_path_candidates(file_path: str) -> list[str]:
    candidates = []
    if not file_path:
        return candidates

    normalized = os.path.normpath(file_path)
    if normalized:
        candidates.append(normalized)
        candidates.append(normalized.replace("\\", "/"))

    image_dir = get_config_value("image_dir") or ""
    if image_dir:
        rel_path = to_db_image_path(normalized, image_dir)
        if rel_path and rel_path not in candidates:
            candidates.append(rel_path)

    return list(dict.fromkeys(candidates))


def get_image_by_path(file_path: str) -> dict | None:
    conn = get_db()
    candidates = _build_path_candidates(file_path)
    row = None
    for candidate in candidates:
        row = conn.execute(
            "SELECT * FROM images WHERE file_path = ?", (candidate,)
        ).fetchone()
        if row:
            break
    conn.close()
    if row:
        d = dict(row)
        d["tags"] = json.loads(d["tags"])
        d["solution"] = json.loads(d.get("solution") or "{}")
        return d
    return None


def get_total_image_count(
    subject: str | None = None, mastery: str | None = None
) -> int:
    """返回已索引错题总数，可按学科和掌握程度筛选"""
    conn = get_db()
    conditions = []
    params = []
    if subject:
        conditions.append("subject = ?")
        params.append(subject)
    if mastery:
        conditions.append("mastery = ?")
        params.append(mastery)
    if conditions:
        sql = "SELECT COUNT(*) FROM images WHERE " + " AND ".join(conditions)
        row = conn.execute(sql, params).fetchone()
    else:
        row = conn.execute("SELECT COUNT(*) FROM images").fetchone()
    conn.close()
    return row[0]


def get_all_subjects_from_images() -> list[str]:
    """返回数据库中已有的所有学科名"""
    conn = get_db()
    rows = conn.execute(
        'SELECT DISTINCT subject FROM images WHERE subject != "" ORDER BY subject'
    ).fetchall()
    conn.close()
    return [r["subject"] for r in rows]


def get_subject_counts() -> list[dict]:
    """返回每个学科的已索引数量，预设学科优先、未分类垫底、其余按名称排序"""
    conn = get_db()
    rows = conn.execute(
        'SELECT subject, COUNT(*) AS cnt FROM images WHERE subject != "" GROUP BY subject'
    ).fetchall()
    conn.close()

    preset_order = {"数学": 0, "物理": 1, "化学": 2, "英语": 3, "语文": 4}
    result = []
    uncategorized = None
    others = []
    for r in rows:
        entry = {"name": r["subject"], "total_count": r["cnt"]}
        if r["subject"] == "未分类":
            uncategorized = entry
        elif r["subject"] in preset_order:
            result.append((preset_order[r["subject"]], entry))
        else:
            others.append(entry)
    result.sort(key=lambda x: x[0])
    sorted_result = [entry for _, entry in result]
    others.sort(key=lambda x: x["name"])
    sorted_result.extend(others)
    if uncategorized:
        sorted_result.append(uncategorized)
    return sorted_result


def get_all_images(
    subject: str | None = None, mastery: str | None = None
) -> list[dict]:
    conn = get_db()
    conditions = []
    params = []
    if subject:
        conditions.append("subject = ?")
        params.append(subject)
    if mastery:
        conditions.append("mastery = ?")
        params.append(mastery)
    if conditions:
        sql = (
            "SELECT * FROM images WHERE "
            + " AND ".join(conditions)
            + " ORDER BY indexed_at DESC"
        )
        rows = conn.execute(sql, params).fetchall()
    else:
        rows = conn.execute("SELECT * FROM images ORDER BY indexed_at DESC").fetchall()
    conn.close()
    result = []
    for r in rows:
        d = dict(r)
        d["tags"] = json.loads(d["tags"])
        d["solution"] = json.loads(d.get("solution") or "{}")
        result.append(d)
    return result


def search_images(
    query: str | None = None,
    start_datetime: str | None = None,
    end_datetime: str | None = None,
    subject: str | None = None,
    mastery: str | None = None,
) -> list[dict]:
    """按关键字、日期范围、学科、掌握程度筛选错题，所有条件为 AND 关系"""
    conn = get_db()
    conditions = []
    params = []

    if subject:
        conditions.append("subject = ?")
        params.append(subject)

    if mastery:
        conditions.append("mastery = ?")
        params.append(mastery)

    if query:
        like_q = f"%{query}%"
        conditions.append(
            "(title LIKE ? OR summary LIKE ? OR content LIKE ? OR notes LIKE ? OR tags LIKE ?)"
        )
        params.extend([like_q, like_q, like_q, like_q, like_q])

    if start_datetime:
        conditions.append("created_at >= ?")
        params.append(start_datetime)

    if end_datetime:
        conditions.append("created_at <= ?")
        params.append(end_datetime)

    where_clause = ""
    if conditions:
        where_clause = "WHERE " + " AND ".join(conditions)

    sql = f"SELECT * FROM images {where_clause} ORDER BY indexed_at DESC"
    rows = conn.execute(sql, params).fetchall()
    conn.close()

    result = []
    for r in rows:
        d = dict(r)
        d["tags"] = json.loads(d["tags"])
        d["solution"] = json.loads(d.get("solution") or "{}")
        result.append(d)
    return result


def mark_indexed(
    file_path: str,
    title: str,
    summary: str,
    content: str,
    tags: list[str],
    notes: str = "",
    mastery: str = "",
    practice_count: int = 0,
    last_practiced_at: str | None = None,
    solution: str = "",
    subject: str = "",
    difficulty: int = 3,
):
    """将题目标记为已索引，若已存在则更新其元数据。"""
    conn = get_db()
    storage_path = to_db_image_path(file_path, get_config_value("image_dir") or "")

    # 如果已存在记录，保留原来的 created_at
    old = conn.execute(
        "SELECT created_at FROM images WHERE file_path = ?", (storage_path,)
    ).fetchone()
    original_created_at = old["created_at"] if old else _now()

    conn.execute(
        """INSERT OR REPLACE INTO images
          (file_path, file_name, subject, title, summary, content, tags, notes, mastery, practice_count, last_practiced_at, solution, difficulty, indexed_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            storage_path,
            os.path.basename(file_path),
            subject,
            title,
            summary,
            content,
            json.dumps(tags, ensure_ascii=False),
            notes,
            mastery,
            practice_count,
            last_practiced_at,
            solution,
            difficulty,
            _now(),
            original_created_at,
        ),
    )
    conn.commit()
    conn.close()


def migrate_existing_paths_to_relative(image_dir: str | None = None) -> int:
    """将数据库中现有的绝对路径迁移为相对路径（images 与 practice_log）。"""
    conn = get_db()
    try:
        image_dir = image_dir or get_config_value("image_dir") or ""
        updated = 0

        # images 表
        rows = conn.execute("SELECT id, file_path FROM images").fetchall()
        for row in rows:
            original_path = row["file_path"] or ""
            if not original_path or not os.path.isabs(original_path):
                continue
            storage_path = to_db_image_path(original_path, image_dir)
            if storage_path == original_path:
                continue
            conn.execute(
                "UPDATE images SET file_path = ? WHERE id = ?",
                (storage_path, row["id"]),
            )
            updated += 1

        # practice_log 表：时间线依赖其与 images.file_path 的精确匹配，
        # 若不迁移，从旧机器拷贝来的日志会因路径不一致而全部被跳过
        rows = conn.execute(
            "SELECT id, file_path FROM practice_log WHERE file_path IS NOT NULL"
        ).fetchall()
        for row in rows:
            original_path = row["file_path"] or ""
            if not original_path or not os.path.isabs(original_path):
                continue
            storage_path = to_db_image_path(original_path, image_dir)
            if storage_path == original_path:
                continue
            conn.execute(
                "UPDATE practice_log SET file_path = ? WHERE id = ?",
                (storage_path, row["id"]),
            )
            updated += 1

        # 题集明细、作答记录与错题知识库会话绑定表：同步迁移绝对路径
        for table_name in ("practice_set_items", "practice_session_answers", "problem_kb_sessions"):
            try:
                rows = conn.execute(
                    f"SELECT id, file_path FROM {table_name} WHERE file_path IS NOT NULL"
                ).fetchall()
            except sqlite3.OperationalError:
                continue
            for row in rows:
                original_path = row["file_path"] or ""
                if not original_path or not os.path.isabs(original_path):
                    continue
                storage_path = to_db_image_path(original_path, image_dir)
                if storage_path == original_path:
                    continue
                try:
                    conn.execute(
                        f"UPDATE {table_name} SET file_path = ? WHERE id = ?",
                        (storage_path, row["id"]),
                    )
                    updated += 1
                except sqlite3.IntegrityError:
                    pass

        conn.commit()
        return updated
    finally:
        conn.close()


def update_image_meta(
    file_path: str,
    title: str | None = None,
    summary: str | None = None,
    content: str | None = None,
    tags: list[str] | None = None,
    notes: str | None = None,
    mastery: str | None = None,
    practice_count: int | None = None,
    last_practiced_at: str | None = None,
    solution: str | None = None,
    difficulty: int | None = None,
):
    conn = get_db()
    updates = []
    params = []
    image_dir = get_config_value("image_dir") or ""
    storage_path = to_db_image_path(file_path, image_dir)
    candidates = [storage_path]
    for candidate in _build_path_candidates(file_path):
        if candidate not in candidates:
            candidates.append(candidate)

    # 日志记录修改的字段和参数
    logger.info(
        f"Updating image meta for {file_path}: title={title}, summary={summary}, content={content}, tags={tags}, notes={notes}, mastery={mastery}, practice_count={practice_count}, last_practiced_at={last_practiced_at}, solution={solution}, difficulty={difficulty}"
    )
    if title is not None:
        updates.append("title = ?")
        params.append(title)
    if summary is not None:
        updates.append("summary = ?")
        params.append(summary)
    if content is not None:
        updates.append("content = ?")
        params.append(content)
    if tags is not None:
        updates.append("tags = ?")
        params.append(json.dumps(tags, ensure_ascii=False))
    if notes is not None:
        updates.append("notes = ?")
        params.append(notes)
    if mastery is not None:
        updates.append("mastery = ?")
        params.append(mastery)
    if practice_count is not None:
        updates.append("practice_count = ?")
        params.append(practice_count)
    if last_practiced_at is not None:
        updates.append("last_practiced_at = ?")
        params.append(last_practiced_at)
    if solution is not None:
        updates.append("solution = ?")
        params.append(solution)
    if difficulty is not None:
        updates.append("difficulty = ?")
        params.append(difficulty)
    if updates:
        updates.append("indexed_at = ?")
        params.append(_now())
        placeholders = ", ".join("?" for _ in candidates)
        params.extend(candidates)
        conn.execute(
            f'UPDATE images SET {", ".join(updates)} WHERE file_path IN ({placeholders})',
            params,
        )
        conn.commit()
    conn.close()


def get_image_subject(file_path: str) -> str | None:
    """按图片路径查询已入库记录的学科名称；未找到则返回 None。"""
    if not file_path:
        return None
    image_dir = get_config_value("image_dir") or ""
    storage_path = to_db_image_path(file_path, image_dir)
    candidates = [storage_path]
    for candidate in _build_path_candidates(file_path):
        if candidate not in candidates:
            candidates.append(candidate)

    conn = get_db()
    try:
        placeholders = ", ".join("?" for _ in candidates)
        row = conn.execute(
            f"SELECT subject FROM images WHERE file_path IN ({placeholders}) LIMIT 1",
            candidates,
        ).fetchone()
        return row["subject"] if row else None
    finally:
        conn.close()


def get_subject_tag_stats(subject: str) -> list[dict]:
    """统计指定学科当前题库中所有知识点标签及其出现题数（按题数倒序）。"""
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT tags FROM images WHERE subject = ?",
            (subject,),
        ).fetchall()
    finally:
        conn.close()

    counts: Counter[str] = Counter()
    for row in rows:
        try:
            tags = json.loads(row["tags"] or "[]")
        except (TypeError, json.JSONDecodeError):
            tags = []
        if not isinstance(tags, list):
            continue
        # 同题去重后再计题数
        for t in dict.fromkeys(t for t in tags if isinstance(t, str) and t):
            counts[t] += 1

    return [
        {"name": tag, "count": cnt}
        for tag, cnt in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]


def merge_subject_tags(
    subject: str, source_tags: list[str], target_tag: str
) -> dict:
    """在单事务内将指定学科下的若干 source_tags 原子合并为 target_tag（同题自动去重）。"""
    if not subject or not isinstance(subject, str):
        raise ValueError("subject 不能为空")
    target = (target_tag or "").strip()
    if not target:
        raise ValueError("target_tag 不能为空")
    source_set = {t for t in (source_tags or []) if isinstance(t, str) and t and t != target}
    if not source_set:
        return {"updated_count": 0, "target_tag": target}

    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT id, tags FROM images WHERE subject = ?",
            (subject,),
        ).fetchall()
        updates: list[tuple[str, str, int]] = []
        now_ts = _now()
        for row in rows:
            try:
                old_tags = json.loads(row["tags"] or "[]")
            except (TypeError, json.JSONDecodeError):
                old_tags = []
            if not isinstance(old_tags, list) or not any(t in source_set for t in old_tags):
                continue

            new_tags: list[str] = []
            seen: set[str] = set()
            for t in old_tags:
                if not isinstance(t, str) or not t:
                    continue
                mapped = target if t in source_set else t
                if mapped not in seen:
                    seen.add(mapped)
                    new_tags.append(mapped)

            if new_tags != old_tags:
                updates.append((json.dumps(new_tags, ensure_ascii=False), now_ts, row["id"]))

        if updates:
            with conn:
                conn.executemany(
                    "UPDATE images SET tags = ?, indexed_at = ? WHERE id = ?",
                    updates,
                )
        return {"updated_count": len(updates), "target_tag": target}
    finally:
        conn.close()


def get_focus_practice_images(subject: str | None = None) -> list[dict]:
    """返回 is_focus_practice=1 的题目，可按学科筛选，按 focus_marked_at DESC 排序"""
    conn = get_db()
    if subject:
        rows = conn.execute(
            "SELECT * FROM images WHERE is_focus_practice = 1 AND subject = ? ORDER BY focus_marked_at DESC",
            (subject,),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM images WHERE is_focus_practice = 1 ORDER BY focus_marked_at DESC"
        ).fetchall()
    conn.close()
    result = []
    for r in rows:
        d = dict(r)
        d["tags"] = json.loads(d["tags"])
        d["solution"] = json.loads(d.get("solution") or "{}")
        result.append(d)
    return result


def get_focus_practice_subject_counts() -> list[dict]:
    """返回每个学科的重点练数量：[{subject, count}, ...]，按学科排序"""
    conn = get_db()
    rows = conn.execute(
        'SELECT subject, COUNT(*) AS cnt FROM images WHERE is_focus_practice = 1 AND subject != "" GROUP BY subject ORDER BY subject'
    ).fetchall()
    conn.close()
    return [{"subject": r["subject"], "count": r["cnt"]} for r in rows]


def get_focus_max_per_subject() -> int:
    """从 config 表获取每学科重点练上限，默认 10"""
    val = get_config_value("focus_max_per_subject")
    if val is not None:
        try:
            return int(val)
        except (ValueError, TypeError):
            pass
    return 10


def get_focus_practice_count() -> int:
    """返回当前重点练题目数量"""
    conn = get_db()
    row = conn.execute(
        "SELECT COUNT(*) FROM images WHERE is_focus_practice = 1"
    ).fetchone()
    conn.close()
    return row[0]


def set_focus_practice(file_path: str, enabled: bool) -> dict:
    """
    设置/取消重点练标记。
    返回：{"success": True/False, "reason": str, "count": int, "max_count": int, "subject": str}
    """
    from datetime import datetime

    conn = get_db()
    try:
        # 检查题目是否存在，同时获取 subject
        row = conn.execute(
            "SELECT is_focus_practice, subject FROM images WHERE file_path = ?",
            (file_path,),
        ).fetchone()
        if not row:
            return {
                "success": False,
                "reason": "题目不存在",
                "count": 0,
                "max_count": 10,
                "subject": "",
            }

        current = row["is_focus_practice"]
        subject = row["subject"] or "未分类"
        max_per_subject = get_focus_max_per_subject()

        if enabled:
            if current == 1:
                # 已是重点练，幂等返回
                count_row = conn.execute(
                    "SELECT COUNT(*) FROM images WHERE is_focus_practice = 1 AND subject = ?",
                    (subject,),
                ).fetchone()
                conn.close()
                return {
                    "success": True,
                    "reason": "already_set",
                    "count": count_row[0],
                    "max_count": max_per_subject,
                    "subject": subject,
                }

            # 检查该学科下的数量限制
            count_row = conn.execute(
                "SELECT COUNT(*) FROM images WHERE is_focus_practice = 1 AND subject = ?",
                (subject,),
            ).fetchone()
            if count_row[0] >= max_per_subject:
                conn.close()
                return {
                    "success": False,
                    "reason": f"{subject} 的重点练题目最多只能保留 {max_per_subject} 道",
                    "count": count_row[0],
                    "max_count": max_per_subject,
                    "subject": subject,
                }

            now_str = datetime.now().isoformat(sep=" ", timespec="seconds")
            conn.execute(
                "UPDATE images SET is_focus_practice = 1, focus_marked_at = ? WHERE file_path = ?",
                (now_str, file_path),
            )
        else:
            conn.execute(
                "UPDATE images SET is_focus_practice = 0, focus_marked_at = NULL WHERE file_path = ?",
                (file_path,),
            )

        conn.commit()
        final_count = conn.execute(
            "SELECT COUNT(*) FROM images WHERE is_focus_practice = 1 AND subject = ?",
            (subject,),
        ).fetchone()[0]
        conn.close()
        return {
            "success": True,
            "reason": "",
            "count": final_count,
            "max_count": max_per_subject,
            "subject": subject,
        }
    except Exception as e:
        conn.close()
        return {
            "success": False,
            "reason": str(e),
            "count": 0,
            "max_count": 10,
            "subject": "",
        }


def get_focus_timeout_hours() -> int:
    """从 config 表获取重点练超时阈值（小时），默认 48"""
    val = get_config_value("focus_timeout_hours")
    if val is not None:
        try:
            return int(val)
        except (ValueError, TypeError):
            pass
    return 48


def delete_image(file_path: str):
    """删除图片索引记录。

    兼容多种路径写法：调用方可能传绝对路径（扫描页）或相对路径（错题库
    详情页，数据库存储格式），逐一尝试匹配，确保记录一定被删掉。
    否则索引残留 → 已删除文件的题仍出现在错题库列表中。"""
    conn = get_db()
    candidates = _build_path_candidates(file_path)
    for candidate in candidates:
        conn.execute("DELETE FROM images WHERE file_path = ?", (candidate,))
    conn.commit()
    conn.close()


# --- Practice Log (Timeline) ---


def log_solution_edit(file_path: str, action: str = "edit_solution"):
    """
    记录一次解答编辑日志。
    action: 'edit_solution' - 解答文字/图片变更（统一记录）
    """
    conn = get_db()
    storage_path = to_db_image_path(file_path, get_config_value("image_dir") or "")
    conn.execute(
        "INSERT INTO practice_log (file_path, action, created_at) VALUES (?, ?, ?)",
        (storage_path, action, _now()),
    )
    conn.commit()
    conn.close()


def _get_weekday_cn(date_str: str) -> str:
    """根据 YYYY-MM-DD 返回中文星期几"""
    from datetime import datetime

    try:
        d = datetime.strptime(date_str, "%Y-%m-%d")
        weekdays = [
            "星期一",
            "星期二",
            "星期三",
            "星期四",
            "星期五",
            "星期六",
            "星期日",
        ]
        return weekdays[d.weekday()]
    except (ValueError, IndexError):
        return ""


def get_timeline_days(
    offset_days: int = 0, limit_days: int = 14
) -> tuple[list[dict], bool]:
    """
    按"天"分页，返回每个日期及其包含的练习记录条目。
    使用单 SQL JOIN 查询，避免 N+1 性能问题。
    offset_days: 跳过的天数（0 = 最新日期开始）
    limit_days: 返回的天数
    """
    conn = get_db()
    # 单 SQL JOIN 查询，一次性查出所有日志 + 图片数据
    rows = conn.execute("""
        SELECT
            date(pl.created_at) AS day,
            pl.file_path,
            COUNT(*) AS edit_count,
            MAX(pl.created_at) AS last_time,
            img.title, img.subject, img.tags, img.mastery,
            img.difficulty, img.practice_count, img.solution, img.is_focus_practice,
            img.notes, img.content, img.summary, img.created_at, img.last_practiced_at
        FROM practice_log pl
        LEFT JOIN images img ON img.file_path = pl.file_path
        GROUP BY day, pl.file_path
        ORDER BY day DESC, last_time DESC
    """).fetchall()
    conn.close()

    # Python 中按天分组
    from collections import OrderedDict

    day_map = OrderedDict()
    for r in rows:
        day_str = r["day"]
        # 跳过已被彻底删除的题目
        if r["title"] is None:
            continue
        if day_str not in day_map:
            day_map[day_str] = []
        last_time = r["last_time"]
        last_time_display = ""
        if last_time:
            try:
                from datetime import datetime as dt

                last_time_display = dt.strptime(
                    last_time, "%Y-%m-%d %H:%M:%S"
                ).strftime("%H:%M")
            except Exception:
                last_time_display = last_time
        sol_raw = r["solution"]
        sol_str = sol_raw if sol_raw else "{}"
        day_map[day_str].append(
            {
                "file_path": r["file_path"],
                "title": r["title"] or "",
                "subject": r["subject"] or "",
                "tags": (
                    json.loads(r["tags"]) if r["tags"] and r["tags"].strip() else []
                ),
                "mastery": r["mastery"] or "",
                "difficulty": r["difficulty"] or 3,
                "practice_count": r["practice_count"] or 0,
                "solution": json.loads(sol_str) if sol_str.strip() else {},
                "is_focus_practice": r["is_focus_practice"] or 0,
                "notes": r["notes"] or "",
                "content": r["content"] or "",
                "summary": r["summary"] or "",
                "created_at": r["created_at"] or "",
                "last_practiced_at": r["last_practiced_at"] or "",
                "edit_count": r["edit_count"],
                "last_time": last_time,
                "last_time_display": last_time_display,
            }
        )

    all_days = list(day_map.items())
    has_more = len(all_days) > offset_days + limit_days
    page_days = all_days[offset_days : offset_days + limit_days]

    result = []
    for day_str, items in page_days:
        result.append(
            {
                "date": day_str,
                "weekday": _get_weekday_cn(day_str),
                "count": len(items),
                "items": items,
            }
        )

    return result, has_more


# --- AI Token 用量统计 ---

TOKEN_CATEGORIES = ("image_analysis", "problem_ai")


def record_token_usage(
    category: str,
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    total_tokens: int,
    cached_tokens: int = 0,
) -> None:
    """记录一次 AI 调用的 token 消耗。

    - 明细写入 ai_token_usage（仅保留当月，写入时清理非当月数据）
    - 累计写入 ai_token_total（历史总量，永久保留）
    - cached_tokens：cache 命中的输入 token 数（DeepSeek/OpenAI 的
      prompt_tokens_details.cached_tokens，或 Anthropic 的 cache_read_input_tokens；
      Ollama 不上报，记 0）
    """
    if category not in TOKEN_CATEGORIES:
        category = "problem_ai"
    prompt_tokens = int(prompt_tokens or 0)
    completion_tokens = int(completion_tokens or 0)
    total_tokens = int(total_tokens or 0)
    cached_tokens = max(int(cached_tokens or 0), 0)
    if total_tokens <= 0:
        total_tokens = prompt_tokens + completion_tokens
    if total_tokens <= 0:
        return

    now = _now()
    month = datetime.now().strftime("%Y-%m")
    conn = get_db()
    try:
        conn.execute(
            """INSERT INTO ai_token_usage
               (category, model, prompt_tokens, completion_tokens, total_tokens, cached_tokens, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                category,
                model or "",
                prompt_tokens,
                completion_tokens,
                total_tokens,
                cached_tokens,
                now,
            ),
        )
        conn.execute(
            "DELETE FROM ai_token_usage WHERE substr(created_at, 1, 7) != ?", (month,)
        )
        conn.execute(
            """INSERT INTO ai_token_total
               (category, prompt_tokens, completion_tokens, total_tokens, cached_tokens, calls)
               VALUES (?, ?, ?, ?, ?, 1)
               ON CONFLICT(category) DO UPDATE SET
                   prompt_tokens = prompt_tokens + excluded.prompt_tokens,
                   completion_tokens = completion_tokens + excluded.completion_tokens,
                   total_tokens = total_tokens + excluded.total_tokens,
                   cached_tokens = cached_tokens + excluded.cached_tokens,
                   calls = calls + 1""",
            (category, prompt_tokens, completion_tokens, total_tokens, cached_tokens),
        )
        conn.commit()
    finally:
        conn.close()


def _empty_totals() -> dict:
    return {"prompt": 0, "completion": 0, "total": 0, "cached": 0, "calls": 0}


def get_token_stats() -> dict:
    """返回当前学生 token 统计：历史总量 + 当月每日消耗（仅当月有明细数据）。"""
    conn = get_db()
    try:
        return _compute_token_stats(conn)
    finally:
        conn.close()


def get_family_token_stats() -> dict:
    """全家合计 token 统计：遍历所有学生库累加，并附各学生分项。

    返回：{month, grand:{history,month}, categories:{cat:{history,month}},
           students:[{id,name,grand:{history,month}}]}
    """
    month = datetime.now().strftime("%Y-%m")
    grand_history = _empty_totals()
    grand_month = _empty_totals()
    cat_history = {c: _empty_totals() for c in TOKEN_CATEGORIES}
    cat_month = {c: _empty_totals() for c in TOKEN_CATEGORIES}
    per_student = []

    for student in list_students():
        db_file = os.path.join(DATA_DIR, student["db_file"] or DEFAULT_DB_NAME)
        if not os.path.exists(db_file):
            continue
        conn = sqlite3.connect(db_file)
        conn.row_factory = sqlite3.Row
        try:
            stats = _compute_token_stats(conn)
        except sqlite3.Error:
            conn.close()
            continue
        conn.close()
        for key in ("prompt", "completion", "total", "cached", "calls"):
            grand_history[key] += stats["grand"]["history"][key]
            grand_month[key] += stats["grand"]["month"][key]
        for cat in TOKEN_CATEGORIES:
            for key in ("prompt", "completion", "total", "cached", "calls"):
                cat_history[cat][key] += stats["categories"][cat]["history"][key]
                cat_month[cat][key] += stats["categories"][cat]["month"][key]
        per_student.append(
            {
                "id": student["id"],
                "name": student["name"],
                "grand": stats["grand"],
            }
        )

    return {
        "month": month,
        "grand": {"history": grand_history, "month": grand_month},
        "categories": {
            cat: {"history": cat_history[cat], "month": cat_month[cat]}
            for cat in TOKEN_CATEGORIES
        },
        "students": per_student,
    }


def _compute_token_stats(conn) -> dict:
    """在给定连接上计算 token 统计（供单学生与全家合计复用）。"""
    month = datetime.now().strftime("%Y-%m")
    total_rows = conn.execute("SELECT * FROM ai_token_total").fetchall()
    daily_rows = conn.execute(
        """SELECT category, date(created_at) AS day,
                  SUM(prompt_tokens) AS prompt_tokens,
                  SUM(completion_tokens) AS completion_tokens,
                  SUM(total_tokens) AS total_tokens,
                  SUM(cached_tokens) AS cached_tokens,
                  COUNT(*) AS calls
           FROM ai_token_usage
           WHERE substr(created_at, 1, 7) = ?
           GROUP BY category, day
           ORDER BY day ASC""",
        (month,),
    ).fetchall()
    month_total_rows = conn.execute(
        """SELECT category,
                  SUM(prompt_tokens) AS prompt_tokens,
                  SUM(completion_tokens) AS completion_tokens,
                  SUM(total_tokens) AS total_tokens,
                  SUM(cached_tokens) AS cached_tokens,
                  COUNT(*) AS calls
           FROM ai_token_usage
           WHERE substr(created_at, 1, 7) = ?
           GROUP BY category""",
        (month,),
    ).fetchall()

    history = {c: _empty_totals() for c in TOKEN_CATEGORIES}
    for row in total_rows:
        cat = row["category"]
        if cat not in history:
            history[cat] = _empty_totals()
        history[cat] = {
            "prompt": row["prompt_tokens"] or 0,
            "completion": row["completion_tokens"] or 0,
            "total": row["total_tokens"] or 0,
            "cached": (
                (row["cached_tokens"] or 0) if "cached_tokens" in row.keys() else 0
            ),
            "calls": row["calls"] or 0,
        }

    month_totals = {c: _empty_totals() for c in TOKEN_CATEGORIES}
    for row in month_total_rows:
        cat = row["category"]
        if cat not in month_totals:
            month_totals[cat] = _empty_totals()
        month_totals[cat] = {
            "prompt": row["prompt_tokens"] or 0,
            "completion": row["completion_tokens"] or 0,
            "total": row["total_tokens"] or 0,
            "cached": row["cached_tokens"] or 0,
            "calls": row["calls"] or 0,
        }

    daily = {c: {} for c in TOKEN_CATEGORIES}
    for row in daily_rows:
        cat = row["category"]
        if cat not in daily:
            daily[cat] = {}
        daily[cat][row["day"]] = {
            "prompt": row["prompt_tokens"] or 0,
            "completion": row["completion_tokens"] or 0,
            "total": row["total_tokens"] or 0,
            "cached": row["cached_tokens"] or 0,
            "calls": row["calls"] or 0,
        }

    # 补齐当月每一天（1 号 ~ 今天），无数据填 0
    today = datetime.now().day
    days = []
    for day_no in range(1, today + 1):
        day_str = f"{month}-{day_no:02d}"
        entry = {"date": day_str, "day": day_no}
        for cat in TOKEN_CATEGORIES:
            entry[cat] = daily[cat].get(day_str, _empty_totals())
        days.append(entry)

    grand_history = _empty_totals()
    grand_month = _empty_totals()
    for cat in TOKEN_CATEGORIES:
        for key in ("prompt", "completion", "total", "cached", "calls"):
            grand_history[key] += history[cat][key]
            grand_month[key] += month_totals[cat][key]

    return {
        "month": month,
        "categories": {
            cat: {"history": history[cat], "month": month_totals[cat]}
            for cat in TOKEN_CATEGORIES
        },
        "grand": {"history": grand_history, "month": grand_month},
        "daily": days,
    }


# --- 题集（组题与多轮训练） ---


def _normalize_set_file_path(file_path: str) -> str:
    raw = (file_path or "").strip()
    if not raw:
        return ""
    image_dir = get_config_value("image_dir") or ""
    return to_db_image_path(raw, image_dir).replace("\\", "/")


def _dedupe_set_paths(file_paths: list[str] | None) -> list[str]:
    seen = set()
    out = []
    for p in file_paths or []:
        norm = _normalize_set_file_path(p)
        if not norm or norm in seen:
            continue
        seen.add(norm)
        out.append(norm)
    return out


def _deserialize_image_row(row) -> dict:
    tags_raw = row["tags"]
    try:
        tags = json.loads(tags_raw) if tags_raw and str(tags_raw).strip() else []
    except (ValueError, TypeError):
        tags = []
    sol_raw = row["solution"]
    try:
        solution = json.loads(sol_raw) if sol_raw and str(sol_raw).strip() else {}
    except (ValueError, TypeError):
        solution = {}
    return {
        "file_path": row["file_path"],
        "file_name": row["file_name"] or "",
        "subject": row["subject"] or "",
        "title": row["title"] or "",
        "summary": row["summary"] or "",
        "content": row["content"] or "",
        "tags": tags if isinstance(tags, list) else [],
        "notes": row["notes"] or "",
        "mastery": row["mastery"] or "",
        "practice_count": row["practice_count"] or 0,
        "last_practiced_at": row["last_practiced_at"] or "",
        "solution": solution if isinstance(solution, dict) else {},
        "difficulty": row["difficulty"] if row["difficulty"] is not None else 3,
        "is_focus_practice": row["is_focus_practice"] or 0,
        "indexed_at": row["indexed_at"] or "",
        "created_at": row["created_at"] or "",
    }


def _compute_set_status(latest_session: dict | None) -> str:
    if not latest_session:
        return "not_started"
    return "completed" if latest_session.get("status") == "completed" else "in_progress"


def list_practice_sets(
    subject: str = "",
    query: str = "",
    status: str = "",
    include_archived: bool = False,
) -> list[dict]:
    """列出当前学生的历史题集及最新轮次统计。"""
    conn = get_db()
    clauses = []
    params = []
    if not include_archived:
        clauses.append("COALESCE(is_archived, 0) = 0")
    if subject:
        clauses.append("subject = ?")
        params.append(subject)
    if query and query.strip():
        like = f"%{query.strip()}%"
        clauses.append("(name LIKE ? OR COALESCE(description, '') LIKE ?)")
        params.extend([like, like])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    set_rows = conn.execute(
        f"""
        SELECT id, name, subject, description, source_type, source_set_id,
               is_archived, created_at, updated_at, last_practiced_at
        FROM practice_sets
        {where_sql}
        ORDER BY COALESCE(last_practiced_at, updated_at, created_at) DESC, id DESC
        """,
        params,
    ).fetchall()

    if not set_rows:
        conn.close()
        return []

    set_ids = [r["id"] for r in set_rows]
    placeholders = ",".join("?" for _ in set_ids)

    item_rows = conn.execute(
        f"""
        SELECT psi.set_id, psi.file_path, psi.position,
               CASE WHEN img.id IS NOT NULL THEN 1 ELSE 0 END AS exists_flag
        FROM practice_set_items psi
        LEFT JOIN images img ON img.file_path = psi.file_path
        WHERE psi.set_id IN ({placeholders})
        ORDER BY psi.set_id ASC, psi.position ASC, psi.id ASC
        """,
        set_ids,
    ).fetchall()

    item_counts: dict[int, int] = {}
    preview_map: dict[int, list[str]] = {}
    for ir in item_rows:
        sid = ir["set_id"]
        item_counts[sid] = item_counts.get(sid, 0) + 1
        if ir["exists_flag"] and len(preview_map.get(sid, [])) < 3:
            preview_map.setdefault(sid, []).append(ir["file_path"])

    sess_rows = conn.execute(
        f"""
        SELECT id, set_id, round_no, status, total_count, correct_count,
               wrong_count, duration_sec, started_at, finished_at
        FROM practice_sessions
        WHERE set_id IN ({placeholders})
        ORDER BY set_id ASC, round_no DESC, id DESC
        """,
        set_ids,
    ).fetchall()

    sess_counts: dict[int, int] = {}
    completed_counts: dict[int, int] = {}
    latest_sess_map: dict[int, dict] = {}
    for sr in sess_rows:
        sid = sr["set_id"]
        sess_counts[sid] = sess_counts.get(sid, 0) + 1
        if sr["status"] == "completed":
            completed_counts[sid] = completed_counts.get(sid, 0) + 1
        if sid not in latest_sess_map:
            latest_sess_map[sid] = {
                "id": sr["id"],
                "round_no": sr["round_no"],
                "status": sr["status"],
                "total_count": sr["total_count"] or 0,
                "correct_count": sr["correct_count"] or 0,
                "wrong_count": sr["wrong_count"] or 0,
                "answered_count": (sr["correct_count"] or 0) + (sr["wrong_count"] or 0),
                "duration_sec": sr["duration_sec"] or 0,
                "started_at": sr["started_at"] or "",
                "finished_at": sr["finished_at"] or "",
            }

    conn.close()

    result = []
    for r in set_rows:
        sid = r["id"]
        latest_sess = latest_sess_map.get(sid)
        computed_status = _compute_set_status(latest_sess)
        if status and computed_status != status:
            continue
        result.append(
            {
                "id": sid,
                "name": r["name"],
                "subject": r["subject"] or "",
                "description": r["description"] or "",
                "source_type": r["source_type"] or "manual",
                "source_set_id": r["source_set_id"],
                "is_archived": r["is_archived"] or 0,
                "created_at": r["created_at"] or "",
                "updated_at": r["updated_at"] or "",
                "last_practiced_at": r["last_practiced_at"] or "",
                "item_count": item_counts.get(sid, 0),
                "session_count": sess_counts.get(sid, 0),
                "completed_rounds": completed_counts.get(sid, 0),
                "latest_session": latest_sess,
                "computed_status": computed_status,
                "preview_paths": preview_map.get(sid, []),
            }
        )
    return result


def get_practice_set_detail(set_id: int) -> dict | None:
    """获取单份题集完整信息（含题目有序列表与多轮训练会话历史）。"""
    conn = get_db()
    srow = conn.execute(
        """
        SELECT id, name, subject, description, source_type, source_set_id,
               is_archived, created_at, updated_at, last_practiced_at
        FROM practice_sets
        WHERE id = ?
        """,
        (set_id,),
    ).fetchone()
    if not srow:
        conn.close()
        return None

    item_rows = conn.execute(
        """
        SELECT psi.id AS item_id, psi.file_path AS item_path, psi.position, psi.added_at,
               img.id AS img_id, img.file_path, img.file_name, img.subject, img.title,
               img.summary, img.content, img.tags, img.notes, img.mastery,
               img.practice_count, img.last_practiced_at, img.solution,
               img.difficulty, img.is_focus_practice, img.indexed_at, img.created_at
        FROM practice_set_items psi
        LEFT JOIN images img ON img.file_path = psi.file_path
        WHERE psi.set_id = ?
        ORDER BY psi.position ASC, psi.id ASC
        """,
        (set_id,),
    ).fetchall()

    items = []
    for ir in item_rows:
        is_missing = ir["img_id"] is None
        items.append(
            {
                "position": ir["position"],
                "file_path": ir["item_path"],
                "added_at": ir["added_at"] or "",
                "is_missing": is_missing,
                "problem": None if is_missing else _deserialize_image_row(ir),
            }
        )

    sess_rows = conn.execute(
        """
        SELECT id, set_id, round_no, status, total_count, correct_count,
               wrong_count, duration_sec, started_at, finished_at
        FROM practice_sessions
        WHERE set_id = ?
        ORDER BY round_no DESC, id DESC
        """,
        (set_id,),
    ).fetchall()

    ans_map_by_sess: dict[int, dict[str, dict]] = {}
    if sess_rows:
        sess_ids = [sr["id"] for sr in sess_rows]
        ph = ",".join("?" for _ in sess_ids)
        ans_rows = conn.execute(
            f"""
            SELECT session_id, file_path, result, used_hint, answered_at
            FROM practice_session_answers
            WHERE session_id IN ({ph})
            ORDER BY id ASC
            """,
            sess_ids,
        ).fetchall()
        for ar in ans_rows:
            ans_map_by_sess.setdefault(ar["session_id"], {})[ar["file_path"]] = {
                "result": ar["result"],
                "used_hint": bool(ar["used_hint"]),
                "answered_at": ar["answered_at"] or "",
            }

    sessions = []
    active_session = None
    for sr in sess_rows:
        sid = sr["id"]
        answers = ans_map_by_sess.get(sid, {})
        s_dict = {
            "id": sid,
            "set_id": sr["set_id"],
            "round_no": sr["round_no"],
            "status": sr["status"],
            "total_count": sr["total_count"] or 0,
            "correct_count": sr["correct_count"] or 0,
            "wrong_count": sr["wrong_count"] or 0,
            "answered_count": len(answers),
            "duration_sec": sr["duration_sec"] or 0,
            "started_at": sr["started_at"] or "",
            "finished_at": sr["finished_at"] or "",
            "answers": answers,
        }
        sessions.append(s_dict)
        if active_session is None and s_dict["status"] == "in_progress":
            active_session = s_dict

    conn.close()

    latest_session = sessions[0] if sessions else None
    return {
        "id": srow["id"],
        "name": srow["name"],
        "subject": srow["subject"] or "",
        "description": srow["description"] or "",
        "source_type": srow["source_type"] or "manual",
        "source_set_id": srow["source_set_id"],
        "is_archived": srow["is_archived"] or 0,
        "created_at": srow["created_at"] or "",
        "updated_at": srow["updated_at"] or "",
        "last_practiced_at": srow["last_practiced_at"] or "",
        "item_count": len(items),
        "valid_item_count": sum(1 for it in items if not it["is_missing"]),
        "missing_item_count": sum(1 for it in items if it["is_missing"]),
        "computed_status": _compute_set_status(latest_session),
        "items": items,
        "sessions": sessions,
        "active_session": active_session,
        "latest_session": latest_session,
    }


def create_practice_set(
    name: str,
    subject: str,
    file_paths: list[str],
    description: str = "",
    source_type: str = "manual",
    source_set_id: int | None = None,
) -> dict:
    """创建新题集并写入有序题目明细。"""
    clean_name = (name or "").strip()
    if not clean_name:
        raise ValueError("题集名称不能为空")
    deduped = _dedupe_set_paths(file_paths)
    if not deduped:
        raise ValueError("请至少选择 1 道题目")
    clean_source = source_type if source_type in ("manual", "smart", "retry") else "manual"
    now = _now()

    conn = get_db()
    cur = conn.execute(
        """
        INSERT INTO practice_sets
            (name, subject, description, source_type, source_set_id, is_archived, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?)
        """,
        (clean_name, (subject or "").strip(), (description or "").strip(), clean_source, source_set_id, now, now),
    )
    set_id = cur.lastrowid
    for pos, path in enumerate(deduped):
        conn.execute(
            """
            INSERT INTO practice_set_items (set_id, file_path, position, added_at)
            VALUES (?, ?, ?, ?)
            """,
            (set_id, path, pos, now),
        )
    conn.commit()
    conn.close()
    detail = get_practice_set_detail(set_id)
    if detail is None:
        raise ValueError("创建题集失败")
    return detail


def update_practice_set(
    set_id: int,
    name: str | None = None,
    description: str | None = None,
    is_archived: int | None = None,
    file_paths: list[str] | None = None,
) -> dict | None:
    """更新题集元信息或整体重排题目顺序。"""
    conn = get_db()
    row = conn.execute("SELECT id FROM practice_sets WHERE id = ?", (set_id,)).fetchone()
    if not row:
        conn.close()
        return None

    updates = []
    params = []
    if name is not None:
        clean_name = name.strip()
        if not clean_name:
            conn.close()
            raise ValueError("题集名称不能为空")
        updates.append("name = ?")
        params.append(clean_name)
    if description is not None:
        updates.append("description = ?")
        params.append(description.strip())
    if is_archived is not None:
        updates.append("is_archived = ?")
        params.append(1 if is_archived else 0)

    now = _now()
    updates.append("updated_at = ?")
    params.append(now)
    params.append(set_id)
    conn.execute(f"UPDATE practice_sets SET {', '.join(updates)} WHERE id = ?", params)

    if file_paths is not None:
        deduped = _dedupe_set_paths(file_paths)
        existing_rows = conn.execute(
            "SELECT file_path, added_at FROM practice_set_items WHERE set_id = ?",
            (set_id,),
        ).fetchall()
        added_map = {r["file_path"]: r["added_at"] for r in existing_rows}
        conn.execute("DELETE FROM practice_set_items WHERE set_id = ?", (set_id,))
        for pos, path in enumerate(deduped):
            conn.execute(
                """
                INSERT INTO practice_set_items (set_id, file_path, position, added_at)
                VALUES (?, ?, ?, ?)
                """,
                (set_id, path, pos, added_map.get(path) or now),
            )

    conn.commit()
    conn.close()
    return get_practice_set_detail(set_id)


def add_practice_set_items(set_id: int, file_paths: list[str]) -> dict | None:
    """向已有题集末尾追加题目（自动去重）。"""
    conn = get_db()
    row = conn.execute("SELECT id FROM practice_sets WHERE id = ?", (set_id,)).fetchone()
    if not row:
        conn.close()
        return None

    existing_rows = conn.execute(
        "SELECT file_path, position FROM practice_set_items WHERE set_id = ?",
        (set_id,),
    ).fetchall()
    existing_set = {r["file_path"] for r in existing_rows}
    next_pos = max((r["position"] for r in existing_rows), default=-1) + 1

    deduped = _dedupe_set_paths(file_paths)
    now = _now()
    added_count = 0
    skipped_count = 0
    for path in deduped:
        if path in existing_set:
            skipped_count += 1
            continue
        conn.execute(
            """
            INSERT INTO practice_set_items (set_id, file_path, position, added_at)
            VALUES (?, ?, ?, ?)
            """,
            (set_id, path, next_pos, now),
        )
        existing_set.add(path)
        next_pos += 1
        added_count += 1

    conn.execute("UPDATE practice_sets SET updated_at = ? WHERE id = ?", (now, set_id))
    conn.commit()
    conn.close()
    return {
        "set": get_practice_set_detail(set_id),
        "added_count": added_count,
        "skipped_count": skipped_count,
    }


def _compact_set_positions(conn, set_id: int):
    rows = conn.execute(
        "SELECT id FROM practice_set_items WHERE set_id = ? ORDER BY position ASC, id ASC",
        (set_id,),
    ).fetchall()
    for pos, r in enumerate(rows):
        conn.execute("UPDATE practice_set_items SET position = ? WHERE id = ?", (pos, r["id"]))


def remove_practice_set_item(set_id: int, file_path: str) -> dict | None:
    """从题集中移出单道题目并重排剩余序号（不删除原错题）。"""
    conn = get_db()
    row = conn.execute("SELECT id FROM practice_sets WHERE id = ?", (set_id,)).fetchone()
    if not row:
        conn.close()
        return None

    candidates = _build_path_candidates(file_path)
    for c in candidates:
        conn.execute(
            "DELETE FROM practice_set_items WHERE set_id = ? AND file_path = ?",
            (set_id, c),
        )
    _compact_set_positions(conn, set_id)
    conn.execute("UPDATE practice_sets SET updated_at = ? WHERE id = ?", (_now(), set_id))
    conn.commit()
    conn.close()
    return get_practice_set_detail(set_id)


def cleanup_missing_set_items(set_id: int) -> dict | None:
    """清理题集中原错题已被删除的失效条目。"""
    conn = get_db()
    row = conn.execute("SELECT id FROM practice_sets WHERE id = ?", (set_id,)).fetchone()
    if not row:
        conn.close()
        return None

    conn.execute(
        """
        DELETE FROM practice_set_items
        WHERE set_id = ?
          AND NOT EXISTS (SELECT 1 FROM images img WHERE img.file_path = practice_set_items.file_path)
        """,
        (set_id,),
    )
    _compact_set_positions(conn, set_id)
    conn.execute("UPDATE practice_sets SET updated_at = ? WHERE id = ?", (_now(), set_id))
    conn.commit()
    conn.close()
    return get_practice_set_detail(set_id)


def delete_practice_set(set_id: int) -> bool:
    """删除题集及其训练记录（不影响原错题）。"""
    conn = get_db()
    row = conn.execute("SELECT id FROM practice_sets WHERE id = ?", (set_id,)).fetchone()
    if not row:
        conn.close()
        return False
    sess_ids = [
        r["id"]
        for r in conn.execute(
            "SELECT id FROM practice_sessions WHERE set_id = ?", (set_id,)
        ).fetchall()
    ]
    if sess_ids:
        ph = ",".join("?" for _ in sess_ids)
        conn.execute(
            f"DELETE FROM practice_session_answers WHERE session_id IN ({ph})",
            sess_ids,
        )
    conn.execute("DELETE FROM practice_sessions WHERE set_id = ?", (set_id,))
    conn.execute("DELETE FROM practice_set_items WHERE set_id = ?", (set_id,))
    conn.execute("DELETE FROM practice_sets WHERE id = ?", (set_id,))
    conn.commit()
    conn.close()
    return True


def _load_session_dict(conn, session_id: int) -> dict | None:
    sr = conn.execute(
        """
        SELECT id, set_id, round_no, status, total_count, correct_count,
               wrong_count, duration_sec, started_at, finished_at
        FROM practice_sessions
        WHERE id = ?
        """,
        (session_id,),
    ).fetchone()
    if not sr:
        return None
    ans_rows = conn.execute(
        """
        SELECT file_path, result, used_hint, answered_at
        FROM practice_session_answers
        WHERE session_id = ?
        ORDER BY id ASC
        """,
        (session_id,),
    ).fetchall()
    answers = {
        ar["file_path"]: {
            "result": ar["result"],
            "used_hint": bool(ar["used_hint"]),
            "answered_at": ar["answered_at"] or "",
        }
        for ar in ans_rows
    }
    return {
        "id": sr["id"],
        "set_id": sr["set_id"],
        "round_no": sr["round_no"],
        "status": sr["status"],
        "total_count": sr["total_count"] or 0,
        "correct_count": sr["correct_count"] or 0,
        "wrong_count": sr["wrong_count"] or 0,
        "answered_count": len(answers),
        "duration_sec": sr["duration_sec"] or 0,
        "started_at": sr["started_at"] or "",
        "finished_at": sr["finished_at"] or "",
        "answers": answers,
    }


def start_or_resume_practice_session(
    set_id: int, force_new: bool = False
) -> dict | None:
    """开启新一轮训练，或继续最近未完成的轮次。"""
    conn = get_db()
    srow = conn.execute("SELECT id FROM practice_sets WHERE id = ?", (set_id,)).fetchone()
    if not srow:
        conn.close()
        return None

    valid_count = conn.execute(
        """
        SELECT COUNT(*) AS c
        FROM practice_set_items psi
        INNER JOIN images img ON img.file_path = psi.file_path
        WHERE psi.set_id = ?
        """,
        (set_id,),
    ).fetchone()["c"]
    if valid_count <= 0:
        conn.close()
        raise ValueError("该题集中没有可训练的有效题目")

    if not force_new:
        existing = conn.execute(
            """
            SELECT id FROM practice_sessions
            WHERE set_id = ? AND status = 'in_progress'
            ORDER BY round_no DESC, id DESC
            LIMIT 1
            """,
            (set_id,),
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE practice_sessions SET total_count = ? WHERE id = ?",
                (valid_count, existing["id"]),
            )
            conn.commit()
            res = _load_session_dict(conn, existing["id"])
            conn.close()
            return res

    max_round = conn.execute(
        "SELECT COALESCE(MAX(round_no), 0) AS m FROM practice_sessions WHERE set_id = ?",
        (set_id,),
    ).fetchone()["m"]
    now = _now()
    cur = conn.execute(
        """
        INSERT INTO practice_sessions
            (set_id, round_no, status, total_count, correct_count, wrong_count, duration_sec, started_at)
        VALUES (?, ?, 'in_progress', ?, 0, 0, 0, ?)
        """,
        (set_id, max_round + 1, valid_count, now),
    )
    sess_id = cur.lastrowid
    conn.execute("UPDATE practice_sets SET last_practiced_at = ?, updated_at = ? WHERE id = ?", (now, now, set_id))
    conn.commit()
    res = _load_session_dict(conn, sess_id)
    conn.close()
    return res


def record_practice_answer(
    session_id: int,
    file_path: str,
    result: str,
    used_hint: bool = False,
    duration_sec: int | None = None,
    mastery_override: str | None = None,
) -> dict:
    """记录本轮单题作答，并同步原错题练习次数（同轮只 +1）、时间线与掌握度。"""
    if result not in ("correct", "wrong"):
        raise ValueError("作答结果必须是 correct 或 wrong")
    storage_path = _normalize_set_file_path(file_path)
    if not storage_path:
        raise ValueError("file_path 不能为空")

    conn = get_db()
    srow = conn.execute(
        "SELECT id, set_id FROM practice_sessions WHERE id = ?", (session_id,)
    ).fetchone()
    if not srow:
        conn.close()
        raise ValueError("训练会话不存在")

    now = _now()
    existing_ans = conn.execute(
        "SELECT id FROM practice_session_answers WHERE session_id = ? AND file_path = ?",
        (session_id, storage_path),
    ).fetchone()
    is_first = existing_ans is None

    if is_first:
        conn.execute(
            """
            INSERT INTO practice_session_answers (session_id, file_path, result, used_hint, answered_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (session_id, storage_path, result, 1 if used_hint else 0, now),
        )
    else:
        conn.execute(
            """
            UPDATE practice_session_answers
            SET result = ?, used_hint = ?, answered_at = ?
            WHERE session_id = ? AND file_path = ?
            """,
            (result, 1 if used_hint else 0, now, session_id, storage_path),
        )

    counts = conn.execute(
        """
        SELECT
            SUM(CASE WHEN result = 'correct' THEN 1 ELSE 0 END) AS c_cnt,
            SUM(CASE WHEN result = 'wrong' THEN 1 ELSE 0 END) AS w_cnt
        FROM practice_session_answers
        WHERE session_id = ?
        """,
        (session_id,),
    ).fetchone()
    correct_cnt = counts["c_cnt"] or 0
    wrong_cnt = counts["w_cnt"] or 0

    if duration_sec is not None:
        safe_dur = max(0, int(duration_sec))
        conn.execute(
            """
            UPDATE practice_sessions
            SET correct_count = ?, wrong_count = ?, duration_sec = ?
            WHERE id = ?
            """,
            (correct_cnt, wrong_cnt, safe_dur, session_id),
        )
    else:
        conn.execute(
            """
            UPDATE practice_sessions
            SET correct_count = ?, wrong_count = ?
            WHERE id = ?
            """,
            (correct_cnt, wrong_cnt, session_id),
        )

    conn.execute(
        "UPDATE practice_sets SET last_practiced_at = ?, updated_at = ? WHERE id = ?",
        (now, now, srow["set_id"]),
    )

    # 同步回写原错题与时间线
    updated_problem = None
    candidates = _build_path_candidates(storage_path)
    img_row = None
    for c in candidates:
        img_row = conn.execute(
            """
            SELECT id, file_path, mastery, practice_count, last_practiced_at
            FROM images WHERE file_path = ?
            """,
            (c,),
        ).fetchone()
        if img_row:
            break

    if img_row:
        cur_mastery = (img_row["mastery"] or "").strip()
        new_mastery = cur_mastery
        if mastery_override in ("mastered", "practice", "unfamiliar"):
            new_mastery = mastery_override
        elif result == "wrong" and cur_mastery == "mastered":
            new_mastery = "practice"
        elif result == "correct" and not used_hint and cur_mastery in ("", "unfamiliar"):
            new_mastery = "practice"

        cur_count = img_row["practice_count"] or 0
        new_count = cur_count + 1 if is_first else cur_count
        new_last = now if is_first else (img_row["last_practiced_at"] or now)

        conn.execute(
            """
            UPDATE images
            SET practice_count = ?, last_practiced_at = ?, mastery = ?
            WHERE id = ?
            """,
            (new_count, new_last, new_mastery, img_row["id"]),
        )
        if is_first:
            conn.execute(
                "INSERT INTO practice_log (file_path, action, created_at) VALUES (?, ?, ?)",
                (img_row["file_path"], "set_practice", now),
            )
        updated_problem = {
            "file_path": img_row["file_path"],
            "practice_count": new_count,
            "last_practiced_at": new_last,
            "mastery": new_mastery,
        }

    conn.commit()
    session = _load_session_dict(conn, session_id)
    conn.close()
    return {
        "session": session,
        "answer": {
            "file_path": storage_path,
            "result": result,
            "used_hint": bool(used_hint),
            "answered_at": now,
        },
        "updated_problem": updated_problem,
    }


def update_session_duration(session_id: int, duration_sec: int) -> dict | None:
    """保存训练会话当前累计用时。"""
    conn = get_db()
    row = conn.execute("SELECT id FROM practice_sessions WHERE id = ?", (session_id,)).fetchone()
    if not row:
        conn.close()
        return None
    safe_dur = max(0, int(duration_sec))
    conn.execute(
        "UPDATE practice_sessions SET duration_sec = ? WHERE id = ?",
        (safe_dur, session_id),
    )
    conn.commit()
    sess = _load_session_dict(conn, session_id)
    conn.close()
    return sess


def finish_practice_session(
    session_id: int, duration_sec: int | None = None
) -> dict | None:
    """结束本轮训练并返回本轮错题清单及上一轮对比数据。"""
    conn = get_db()
    srow = conn.execute(
        "SELECT id, set_id, round_no FROM practice_sessions WHERE id = ?",
        (session_id,),
    ).fetchone()
    if not srow:
        conn.close()
        return None

    counts = conn.execute(
        """
        SELECT
            SUM(CASE WHEN result = 'correct' THEN 1 ELSE 0 END) AS c_cnt,
            SUM(CASE WHEN result = 'wrong' THEN 1 ELSE 0 END) AS w_cnt
        FROM practice_session_answers
        WHERE session_id = ?
        """,
        (session_id,),
    ).fetchone()
    correct_cnt = counts["c_cnt"] or 0
    wrong_cnt = counts["w_cnt"] or 0
    now = _now()

    if duration_sec is not None:
        conn.execute(
            """
            UPDATE practice_sessions
            SET status = 'completed', finished_at = ?, correct_count = ?, wrong_count = ?, duration_sec = ?
            WHERE id = ?
            """,
            (now, correct_cnt, wrong_cnt, max(0, int(duration_sec)), session_id),
        )
    else:
        conn.execute(
            """
            UPDATE practice_sessions
            SET status = 'completed', finished_at = ?, correct_count = ?, wrong_count = ?
            WHERE id = ?
            """,
            (now, correct_cnt, wrong_cnt, session_id),
        )
    conn.execute(
        "UPDATE practice_sets SET last_practiced_at = ?, updated_at = ? WHERE id = ?",
        (now, now, srow["set_id"]),
    )

    wrong_rows = conn.execute(
        """
        SELECT psa.file_path
        FROM practice_session_answers psa
        LEFT JOIN practice_set_items psi
               ON psi.set_id = ? AND psi.file_path = psa.file_path
        WHERE psa.session_id = ? AND psa.result = 'wrong'
        ORDER BY COALESCE(psi.position, 999999) ASC, psa.id ASC
        """,
        (srow["set_id"], session_id),
    ).fetchall()
    wrong_file_paths = [r["file_path"] for r in wrong_rows]

    prev_row = conn.execute(
        """
        SELECT id FROM practice_sessions
        WHERE set_id = ? AND status = 'completed' AND round_no < ?
        ORDER BY round_no DESC, id DESC
        LIMIT 1
        """,
        (srow["set_id"], srow["round_no"]),
    ).fetchone()
    prev_session = _load_session_dict(conn, prev_row["id"]) if prev_row else None

    conn.commit()
    session = _load_session_dict(conn, session_id)
    conn.close()
    return {
        "session": session,
        "wrong_file_paths": wrong_file_paths,
        "prev_session": prev_session,
    }


def create_retry_set_from_session(
    set_id: int, session_id: int, name: str | None = None
) -> dict:
    """将指定轮次中标记为「仍需巩固」的题目一键生成二刷巩固题集。"""
    conn = get_db()
    orig = conn.execute(
        "SELECT id, name, subject FROM practice_sets WHERE id = ?", (set_id,)
    ).fetchone()
    if not orig:
        conn.close()
        raise ValueError("原题集不存在")

    wrong_rows = conn.execute(
        """
        SELECT psa.file_path
        FROM practice_session_answers psa
        INNER JOIN images img ON img.file_path = psa.file_path
        LEFT JOIN practice_set_items psi
               ON psi.set_id = ? AND psi.file_path = psa.file_path
        WHERE psa.session_id = ? AND psa.result = 'wrong'
        ORDER BY COALESCE(psi.position, 999999) ASC, psa.id ASC
        """,
        (set_id, session_id),
    ).fetchall()
    conn.close()

    wrong_paths = [r["file_path"] for r in wrong_rows]
    if not wrong_paths:
        raise ValueError("本轮没有待巩固的错题")

    retry_name = (name or "").strip() or f"{orig['name']} · 二刷巩固"
    return create_practice_set(
        name=retry_name,
        subject=orig["subject"] or "",
        file_paths=wrong_paths,
        description=f"来自题集「{orig['name']}」的待巩固错题",
        source_type="retry",
        source_set_id=set_id,
    )


# --- 错题与知识库（sida-agent）会话绑定 ---


def list_problem_kb_sessions(file_path: str) -> list[dict]:
    """列出某道错题绑定的所有知识库会话（按最近活跃倒序）。"""
    storage_path = _normalize_set_file_path(file_path)
    if not storage_path:
        return []
    candidates = []
    seen = set()
    for c in [storage_path, *_build_path_candidates(file_path)]:
        norm_c = (c or "").replace("\\", "/")
        if c and c not in seen:
            seen.add(c)
            candidates.append(c)
        if norm_c and norm_c not in seen:
            seen.add(norm_c)
            candidates.append(norm_c)

    placeholders = ",".join("?" for _ in candidates)
    conn = get_db()
    rows = conn.execute(
        f"""
        SELECT id, file_path, thread_id, title, created_at, updated_at
        FROM problem_kb_sessions
        WHERE file_path IN ({placeholders})
        ORDER BY updated_at DESC, id DESC
        """,
        candidates,
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def bind_problem_kb_session(file_path: str, thread_id: str, title: str = "") -> dict:
    """将某道错题与指定知识库会话 thread_id 绑定或刷新最近活跃时间。"""
    storage_path = _normalize_set_file_path(file_path)
    clean_thread = (thread_id or "").strip()
    if not storage_path:
        raise ValueError("file_path 不能为空")
    if not clean_thread:
        raise ValueError("thread_id 不能为空")
    clean_title = (title or "").strip()[:80]
    now = _now()

    conn = get_db()
    existing = conn.execute(
        "SELECT id, title, created_at FROM problem_kb_sessions WHERE file_path = ? AND thread_id = ?",
        (storage_path, clean_thread),
    ).fetchone()
    if existing:
        next_title = clean_title or (existing["title"] or "")
        conn.execute(
            "UPDATE problem_kb_sessions SET title = ?, updated_at = ? WHERE id = ?",
            (next_title, now, existing["id"]),
        )
        created_at = existing["created_at"] or now
        title_out = next_title
    else:
        conn.execute(
            """
            INSERT INTO problem_kb_sessions (file_path, thread_id, title, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (storage_path, clean_thread, clean_title, now, now),
        )
        created_at = now
        title_out = clean_title
    conn.commit()
    conn.close()
    return {
        "file_path": storage_path,
        "thread_id": clean_thread,
        "title": title_out,
        "created_at": created_at,
        "updated_at": now,
    }


def unbind_problem_kb_session(file_path: str, thread_id: str) -> bool:
    """解除某道错题与指定知识库会话的绑定（不删除知识库上游会话）。"""
    storage_path = _normalize_set_file_path(file_path)
    clean_thread = (thread_id or "").strip()
    if not storage_path or not clean_thread:
        return False
    candidates = list(
        {storage_path, *[c.replace("\\", "/") for c in _build_path_candidates(file_path)], *_build_path_candidates(file_path)}
    )
    placeholders = ",".join("?" for _ in candidates)
    conn = get_db()
    cur = conn.execute(
        f"DELETE FROM problem_kb_sessions WHERE thread_id = ? AND file_path IN ({placeholders})",
        [clean_thread, *candidates],
    )
    conn.commit()
    removed = cur.rowcount > 0
    conn.close()
    return removed


# --- 作业卷批改（Homework Papers / Pages / Questions） ---

HOMEWORK_VERDICTS = ("correct", "partial", "wrong", "blank")
HOMEWORK_QTYPES = ("choice", "blank", "solution")
HOMEWORK_BASIS_TYPES = ("reference", "mixed", "ai")
HOMEWORK_REFERENCE_MAX_CHARS = 8000


def get_default_homework_dir() -> str:
    """获取默认作业卷本地归档根目录（server/homework_papers，与自定义目录结构完全一致，便于整目录迁移）。"""
    return os.path.join(DATA_DIR, "homework_papers")


def get_effective_homework_dir() -> str:
    """获取当前作业卷本地归档根目录（未配置时使用 server/homework_papers）。"""
    configured = (get_config_value("homework_dir") or "").strip()
    if configured:
        return configured
    return get_default_homework_dir()


def record_homework_dir_history(old_dir: str) -> None:
    """记录曾使用过的作业卷目录（最多保留 5 个），便于切换目录后兜底查找或迁移。"""
    clean = (old_dir or "").strip()
    if not clean:
        return
    raw = get_config_value("homework_dir_history") or "[]"
    history = _safe_json_list(raw)
    norm_new = os.path.normcase(os.path.abspath(clean))
    merged = [clean]
    seen = {norm_new}
    for item in history:
        s = str(item or "").strip()
        if not s:
            continue
        k = os.path.normcase(os.path.abspath(s))
        if k not in seen:
            seen.add(k)
            merged.append(s)
        if len(merged) >= 5:
            break
    set_config_value("homework_dir_history", json.dumps(merged, ensure_ascii=False))


def get_homework_dir_candidates() -> list[str]:
    """按优先级返回作业卷目录候选列表：当前有效目录 -> 默认隔离目录 -> 历史目录（含搬迁 <db_stem> 子目录兜底）。"""
    db_stem = os.path.splitext(os.path.basename(get_current_db_path()))[0] or "default"
    base_list = [get_effective_homework_dir(), get_default_homework_dir()]
    base_list.extend(
        str(x or "").strip()
        for x in _safe_json_list(get_config_value("homework_dir_history") or "[]")
    )

    candidates: list[str] = []
    seen: set[str] = set()

    def _add(p: str) -> None:
        if not p:
            return
        k = os.path.normcase(os.path.abspath(p))
        if k not in seen:
            seen.add(k)
            candidates.append(p)

    for root in base_list:
        if not root:
            continue
        _add(root)
        # 兼容用户手工将整个 server/homework_papers（内含 data/ 等库名子目录）直接剪切/复制到自定义目录
        _add(os.path.join(root, db_stem))
        _add(os.path.join(root, "homework_papers", db_stem))
    return candidates


def list_homework_paper_folders() -> list[str]:
    """返回所有已保存作业卷的 folder_rel_path 列表。"""
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT DISTINCT folder_rel_path FROM homework_papers WHERE COALESCE(folder_rel_path, '') != ''"
        ).fetchall()
        return [str(r["folder_rel_path"]).strip() for r in rows if str(r["folder_rel_path"] or "").strip()]
    finally:
        conn.close()


def _safe_json_list(raw) -> list:
    if isinstance(raw, list):
        return raw
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except (ValueError, TypeError):
        return []


def _effective_verdict(verdict: str, manual_verdict: str) -> str:
    mv = (manual_verdict or "").strip()
    if mv in HOMEWORK_VERDICTS:
        return mv
    v = (verdict or "").strip()
    return v if v in HOMEWORK_VERDICTS else "wrong"


def _is_question_pending_review(row_or_dict) -> bool:
    """判断题目是否处于「待复核」状态：需复核且尚未被老师确认或人工改判。"""
    mv = str(row_or_dict["manual_verdict"] or "").strip()
    if mv in HOMEWORK_VERDICTS:
        return False
    if bool(int(row_or_dict["review_confirmed"] or 0)):
        return False
    return bool(int(row_or_dict["needs_review"] or 0))


def _recompute_homework_stats(conn, paper_id: int) -> dict:
    rows = conn.execute(
        """
        SELECT verdict, manual_verdict, needs_review, review_confirmed
        FROM homework_paper_questions
        WHERE paper_id = ?
        """,
        (paper_id,),
    ).fetchall()
    total = len(rows)
    judged_count = 0
    needs_review_count = 0
    correct = 0
    partial = 0
    wrong = 0
    blank = 0
    for r in rows:
        if _is_question_pending_review(r):
            needs_review_count += 1
            continue
        judged_count += 1
        ev = _effective_verdict(r["verdict"], r["manual_verdict"])
        if ev == "correct":
            correct += 1
        elif ev == "partial":
            partial += 1
        elif ev == "blank":
            blank += 1
        else:
            wrong += 1
    accuracy = round(((correct + 0.5 * partial) / judged_count) * 100.0, 1) if judged_count > 0 else 0.0
    now = _now()
    conn.execute(
        """
        UPDATE homework_papers
        SET total_questions = ?, judged_count = ?, needs_review_count = ?,
            correct_count = ?, partial_count = ?, wrong_count = ?, blank_count = ?,
            accuracy_rate = ?, updated_at = ?
        WHERE id = ?
        """,
        (total, judged_count, needs_review_count, correct, partial, wrong, blank, accuracy, now, paper_id),
    )
    return {
        "total_questions": total,
        "judged_count": judged_count,
        "needs_review_count": needs_review_count,
        "correct_count": correct,
        "partial_count": partial,
        "wrong_count": wrong,
        "blank_count": blank,
        "accuracy_rate": accuracy,
    }


def create_homework_paper(
    title: str,
    subject: str,
    folder_rel_path: str = "",
    pages: list[dict] | None = None,
    grading_reference: str = "",
) -> dict:
    clean_title = (title or "").strip() or "未命名作业卷"
    clean_subj = (subject or "").strip() or "数学"
    clean_ref = str(grading_reference or "").strip()
    if len(clean_ref) > HOMEWORK_REFERENCE_MAX_CHARS:
        raise ValueError(f"参考答案/评分细则最多支持 {HOMEWORK_REFERENCE_MAX_CHARS} 字")
    now = _now()
    conn = get_db()
    try:
        cur = conn.execute(
            """
            INSERT INTO homework_papers
                (title, subject, folder_rel_path, grading_reference, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'grading', ?, ?)
            """,
            (clean_title, clean_subj, (folder_rel_path or "").replace("\\", "/"), clean_ref, now, now),
        )
        paper_id = cur.lastrowid
        for idx, pg in enumerate(pages or [], start=1):
            conn.execute(
                """
                INSERT INTO homework_paper_pages (paper_id, page_index, file_path, file_name, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    paper_id,
                    int(pg.get("page_index") or idx),
                    str(pg.get("file_path") or "").replace("\\", "/"),
                    str(pg.get("file_name") or ""),
                    now,
                ),
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    detail = get_homework_paper_detail(paper_id)
    if detail is None:
        raise ValueError("创建作业卷记录失败")
    return detail


def update_homework_paper_reference(paper_id: int, grading_reference: str) -> dict | None:
    clean_ref = str(grading_reference or "").strip()
    if len(clean_ref) > HOMEWORK_REFERENCE_MAX_CHARS:
        raise ValueError(f"参考答案/评分细则最多支持 {HOMEWORK_REFERENCE_MAX_CHARS} 字")
    conn = get_db()
    try:
        row = conn.execute("SELECT id FROM homework_papers WHERE id = ?", (paper_id,)).fetchone()
        if not row:
            return None
        conn.execute(
            "UPDATE homework_papers SET grading_reference = ?, updated_at = ? WHERE id = ?",
            (clean_ref, _now(), paper_id),
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_homework_paper_detail(paper_id)


def update_homework_paper_pages_and_folder(
    paper_id: int,
    folder_rel_path: str,
    pages: list[dict],
) -> None:
    now = _now()
    conn = get_db()
    try:
        conn.execute(
            "UPDATE homework_papers SET folder_rel_path = ?, updated_at = ? WHERE id = ?",
            ((folder_rel_path or "").replace("\\", "/"), now, paper_id),
        )
        conn.execute("DELETE FROM homework_paper_pages WHERE paper_id = ?", (paper_id,))
        for idx, pg in enumerate(pages or [], start=1):
            conn.execute(
                """
                INSERT INTO homework_paper_pages (paper_id, page_index, file_path, file_name, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    paper_id,
                    int(pg.get("page_index") or idx),
                    str(pg.get("file_path") or "").replace("\\", "/"),
                    str(pg.get("file_name") or ""),
                    now,
                ),
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _normalize_homework_qno_key(qno: str, strip_page_suffix: bool = True) -> str:
    """归一化题号用于重批匹配：忽略全半角括号、「第/题」前后缀、空格及去重追加的「（第X页）」。"""
    s = str(qno or "").strip().lower()
    s = s.replace("（", "(").replace("）", ")")
    if strip_page_suffix:
        s = re.sub(r"\(\s*第\s*\d+\s*页\s*\)$", "", s)
    s = re.sub(r"^第\s*", "", s)
    s = re.sub(r"\s*题$", "", s)
    s = re.sub(r"\s+", "", s)
    return s


def save_homework_grading_result(
    paper_id: int,
    questions: list[dict],
    teacher_comment: str = "",
    weak_points: list[str] | None = None,
) -> dict | None:
    prepared = list(questions or [])
    if not prepared:
        raise ValueError("批改结果为空，不能保存为已完成")

    conn = get_db()
    try:
        row = conn.execute("SELECT id FROM homework_papers WHERE id = ?", (paper_id,)).fetchone()
        if not row:
            return None

        # 重批前快照人工成果（人工判分 / 老师备注 / 已入错题库标记 / 已确认判定），避免静默覆盖或误延续新结论
        existing_rows = conn.execute(
            """
            SELECT page_index, question_no, verdict, manual_verdict, teacher_note,
                   imported_file_path, review_confirmed, confirmed_verdict
            FROM homework_paper_questions
            WHERE paper_id = ?
            """,
            (paper_id,),
        ).fetchall()
        by_page_exact: dict[tuple[int, str], list[dict]] = {}
        by_page_base: dict[tuple[int, str], list[dict]] = {}
        qno_base_counts: Counter = Counter()
        all_snapshots: list[tuple[str, dict]] = []
        for er in existing_rows:
            mv = str(er["manual_verdict"] or "").strip()
            tn = str(er["teacher_note"] or "")
            imp = str(er["imported_file_path"] or "").strip()
            rc = int(er["review_confirmed"] or 0)
            cv = str(er["confirmed_verdict"] or "").strip() or (
                str(er["verdict"] or "").strip() if rc else ""
            )
            if not (mv or tn or imp or rc or cv):
                continue
            exact_key = _normalize_homework_qno_key(er["question_no"], strip_page_suffix=False)
            base_key = _normalize_homework_qno_key(er["question_no"], strip_page_suffix=True)
            if not (exact_key or base_key):
                continue
            snap = {
                "manual_verdict": mv,
                "teacher_note": tn,
                "imported_file_path": imp,
                "review_confirmed": rc,
                "confirmed_verdict": cv,
                "used": False,
            }
            pidx = int(er["page_index"] or 1)
            if exact_key:
                by_page_exact.setdefault((pidx, exact_key), []).append(snap)
            if base_key:
                by_page_base.setdefault((pidx, base_key), []).append(snap)
                qno_base_counts[base_key] += 1
                all_snapshots.append((base_key, snap))

        by_unique_qno: dict[str, dict] = {
            nk: snap for nk, snap in all_snapshots if qno_base_counts[nk] == 1
        }

        # 2-pass 匹配：先让同页 (page_idx, exact/base) 优先认领，避免跨页兜底被另一页同号「抢占」
        matched_snaps: list[dict | None] = [None] * len(prepared)
        parsed_meta: list[tuple[int, str, str, str, str]] = []
        for order, q in enumerate(prepared):
            page_idx = max(1, int(q.get("page_index") or 1))
            qno_str = str(q.get("question_no") or str(order + 1))
            raw_qno_str = str(q.get("raw_question_no") or qno_str)
            exact_key = _normalize_homework_qno_key(qno_str, strip_page_suffix=False)
            raw_base_key = _normalize_homework_qno_key(raw_qno_str, strip_page_suffix=True)
            qno_base_key = _normalize_homework_qno_key(qno_str, strip_page_suffix=True)
            parsed_meta.append((page_idx, qno_str, exact_key, raw_base_key, qno_base_key))

            exact_cands = [s for s in by_page_exact.get((page_idx, exact_key), []) if not s["used"]] if exact_key else []
            if len(exact_cands) == 1:
                exact_cands[0]["used"] = True
                matched_snaps[order] = exact_cands[0]
                continue
            for bkey in (raw_base_key, qno_base_key):
                if not bkey:
                    continue
                cands = [s for s in by_page_base.get((page_idx, bkey), []) if not s["used"]]
                if len(cands) == 1:
                    cands[0]["used"] = True
                    matched_snaps[order] = cands[0]
                    break

        for order, (page_idx, _qno_str, _ek, raw_base_key, qno_base_key) in enumerate(parsed_meta):
            if matched_snaps[order] is not None:
                continue
            for bkey in (raw_base_key, qno_base_key):
                if not bkey:
                    continue
                cand2 = by_unique_qno.get(bkey)
                if cand2 and not cand2["used"]:
                    cand2["used"] = True
                    matched_snaps[order] = cand2
                    break

        now = _now()
        conn.execute("DELETE FROM homework_paper_questions WHERE paper_id = ?", (paper_id,))
        for order, q in enumerate(prepared):
            qtype = str(q.get("question_type") or "solution").strip().lower()
            if qtype not in HOMEWORK_QTYPES:
                qtype = "solution"
            verdict = str(q.get("verdict") or "").strip().lower()
            needs_review = bool(q.get("needs_review"))
            review_reasons = [
                str(r or "").strip()
                for r in (q.get("review_reasons") or [])
                if str(r or "").strip()
            ]
            if verdict not in HOMEWORK_VERDICTS:
                # 兼容极少数外部直接调用未传合法 verdict 的场景：标记待复核而不是静默计错
                verdict = "partial"
                needs_review = True
                if "判定状态缺失，待人工确认" not in review_reasons:
                    review_reasons.append("判定状态缺失，待人工确认")
            basis = str(q.get("basis") or "ai").strip().lower()
            if basis not in HOMEWORK_BASIS_TYPES:
                basis = "ai"

            page_idx, qno_str, _ek, _rbk, _qbk = parsed_meta[order]
            preserved = matched_snaps[order]
            if preserved is not None:
                keep_note = preserved["teacher_note"]
                keep_imported = preserved["imported_file_path"]
                prev_mv = preserved["manual_verdict"]
                prev_rc = int(preserved.get("review_confirmed") or 0)
                prev_cv = str(preserved.get("confirmed_verdict") or "").strip()
                if prev_mv:
                    keep_manual = prev_mv
                    keep_confirmed = 1
                    keep_confirmed_verdict = prev_mv
                    eff_needs_review = 0
                elif prev_rc:
                    if prev_cv and verdict == prev_cv and not needs_review:
                        keep_manual = ""
                        keep_confirmed = 1
                        keep_confirmed_verdict = verdict
                        eff_needs_review = 0
                    else:
                        keep_manual = ""
                        keep_confirmed = 0
                        keep_confirmed_verdict = ""
                        eff_needs_review = 1
                        if prev_cv and verdict != prev_cv:
                            change_msg = f"重批结论由「{prev_cv}」变为「{verdict}」，需重新复核"
                            if change_msg not in review_reasons:
                                review_reasons.append(change_msg)
                else:
                    keep_manual = ""
                    keep_confirmed = 0
                    keep_confirmed_verdict = ""
                    eff_needs_review = int(needs_review)
            else:
                keep_manual = ""
                keep_note = ""
                keep_imported = ""
                keep_confirmed = 0
                keep_confirmed_verdict = ""
                eff_needs_review = int(needs_review)

            conn.execute(
                """
                INSERT INTO homework_paper_questions (
                    paper_id, page_index, sort_order, question_no, question_type,
                    stem_excerpt, student_answer, standard_answer, verdict, manual_verdict,
                    basis, reference_excerpt, needs_review, review_reasons,
                    review_confirmed, confirmed_verdict,
                    deduction_points, step_checks, analysis, model_solution,
                    knowledge_points, teacher_note, imported_file_path, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    paper_id,
                    page_idx,
                    order,
                    qno_str,
                    qtype,
                    str(q.get("stem_excerpt") or ""),
                    str(q.get("student_answer") or ""),
                    str(q.get("standard_answer") or ""),
                    verdict,
                    keep_manual,
                    basis,
                    str(q.get("reference_excerpt") or "").strip(),
                    eff_needs_review,
                    json.dumps(review_reasons, ensure_ascii=False),
                    keep_confirmed,
                    keep_confirmed_verdict,
                    json.dumps(q.get("deduction_points") or [], ensure_ascii=False),
                    json.dumps(q.get("step_checks") or [], ensure_ascii=False),
                    str(q.get("analysis") or ""),
                    str(q.get("model_solution") or ""),
                    json.dumps(q.get("knowledge_points") or [], ensure_ascii=False),
                    keep_note,
                    keep_imported,
                    now,
                ),
            )

        _recompute_homework_stats(conn, paper_id)
        conn.execute(
            """
            UPDATE homework_papers
            SET status = 'done', teacher_comment = ?, weak_points = ?,
                error_message = '', graded_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                str(teacher_comment or ""),
                json.dumps(weak_points or [], ensure_ascii=False),
                now,
                now,
                paper_id,
            ),
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_homework_paper_detail(paper_id)


def mark_homework_paper_error(paper_id: int, error_message: str) -> dict | None:
    conn = get_db()
    try:
        row = conn.execute("SELECT id FROM homework_papers WHERE id = ?", (paper_id,)).fetchone()
        if not row:
            return None
        conn.execute(
            "UPDATE homework_papers SET status = 'error', error_message = ?, updated_at = ? WHERE id = ?",
            (str(error_message or "")[:500], _now(), paper_id),
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_homework_paper_detail(paper_id)


def list_homework_papers(subject: str = "", query: str = "") -> list[dict]:
    conn = get_db()
    try:
        clauses = []
        params = []
        if subject and subject.strip():
            clauses.append("p.subject = ?")
            params.append(subject.strip())
        if query and query.strip():
            like = f"%{query.strip()}%"
            clauses.append("(p.title LIKE ? OR COALESCE(p.teacher_comment, '') LIKE ?)")
            params.extend([like, like])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        rows = conn.execute(
            f"""
            SELECT p.*,
                   (SELECT COUNT(*) FROM homework_paper_pages pg WHERE pg.paper_id = p.id) AS page_count,
                   (SELECT pg.file_path FROM homework_paper_pages pg WHERE pg.paper_id = p.id ORDER BY pg.page_index ASC LIMIT 1) AS first_page_path
            FROM homework_papers p
            {where_sql}
            ORDER BY p.created_at DESC, p.id DESC
            """,
            params,
        ).fetchall()
    finally:
        conn.close()

    out = []
    for r in rows:
        d = dict(r)
        d["weak_points"] = _safe_json_list(d.get("weak_points"))
        d["page_count"] = d.get("page_count") or 0
        d["first_page_path"] = d.get("first_page_path") or ""
        d["grading_reference"] = d.get("grading_reference") or ""
        d["needs_review_count"] = d.get("needs_review_count") or 0
        d["judged_count"] = (
            d["judged_count"]
            if d.get("judged_count") is not None
            else max(0, (d.get("total_questions") or 0) - d["needs_review_count"])
        )
        out.append(d)
    return out


def get_homework_paper_detail(paper_id: int) -> dict | None:
    conn = get_db()
    try:
        prow = conn.execute("SELECT * FROM homework_papers WHERE id = ?", (paper_id,)).fetchone()
        if not prow:
            return None
        page_rows = conn.execute(
            "SELECT id, paper_id, page_index, file_path, file_name, created_at FROM homework_paper_pages WHERE paper_id = ? ORDER BY page_index ASC, id ASC",
            (paper_id,),
        ).fetchall()
        q_rows = conn.execute(
            "SELECT * FROM homework_paper_questions WHERE paper_id = ? ORDER BY sort_order ASC, id ASC",
            (paper_id,),
        ).fetchall()
    finally:
        conn.close()

    paper = dict(prow)
    paper["weak_points"] = _safe_json_list(paper.get("weak_points"))
    paper["grading_reference"] = paper.get("grading_reference") or ""
    paper["needs_review_count"] = paper.get("needs_review_count") or 0
    paper["judged_count"] = (
        paper["judged_count"]
        if paper.get("judged_count") is not None
        else max(0, (paper.get("total_questions") or 0) - paper["needs_review_count"])
    )
    paper["pages"] = [dict(r) for r in page_rows]
    paper["page_count"] = len(paper["pages"])

    questions = []
    for qr in q_rows:
        qd = dict(qr)
        qd["deduction_points"] = _safe_json_list(qd.get("deduction_points"))
        qd["step_checks"] = _safe_json_list(qd.get("step_checks"))
        qd["knowledge_points"] = _safe_json_list(qd.get("knowledge_points"))
        qd["review_reasons"] = _safe_json_list(qd.get("review_reasons"))
        qd["basis"] = qd.get("basis") or "ai"
        qd["reference_excerpt"] = qd.get("reference_excerpt") or ""
        qd["needs_review"] = bool(int(qd.get("needs_review") or 0))
        qd["review_confirmed"] = bool(int(qd.get("review_confirmed") or 0))
        qd["confirmed_verdict"] = qd.get("confirmed_verdict") or ""
        pending_rev = _is_question_pending_review(qd)
        qd["pending_review"] = pending_rev
        qd["effective_verdict"] = (
            "" if pending_rev else _effective_verdict(qd.get("verdict", ""), qd.get("manual_verdict", ""))
        )
        questions.append(qd)
    paper["questions"] = questions
    return paper


def update_homework_question(
    paper_id: int,
    question_id: int,
    manual_verdict: str | None = None,
    teacher_note: str | None = None,
    confirm_review: bool | None = None,
) -> dict | None:
    conn = get_db()
    try:
        qrow = conn.execute(
            "SELECT id, verdict, manual_verdict, review_reasons FROM homework_paper_questions WHERE id = ? AND paper_id = ?",
            (question_id, paper_id),
        ).fetchone()
        if not qrow:
            return None

        updates = []
        params = []
        cleared_review = False
        if manual_verdict is not None:
            mv = str(manual_verdict).strip().lower()
            if mv != "" and mv not in HOMEWORK_VERDICTS:
                raise ValueError("判定值必须为 correct / partial / wrong / blank 或空串")
            updates.append("manual_verdict = ?")
            params.append(mv)
            if mv != "":
                updates.extend(["needs_review = 0", "review_confirmed = 1", "confirmed_verdict = ?"])
                params.append(mv)
                cleared_review = True
        if confirm_review is not None and not cleared_review:
            if confirm_review:
                cur_v = _effective_verdict(qrow["verdict"], qrow["manual_verdict"])
                updates.extend(["needs_review = 0", "review_confirmed = 1", "confirmed_verdict = ?"])
                params.append(cur_v)
            else:
                updates.extend(["needs_review = 1", "review_confirmed = 0", "confirmed_verdict = ''"])
                if not _safe_json_list(qrow["review_reasons"]):
                    updates.append("review_reasons = ?")
                    params.append(json.dumps(["已退回待人工复核"], ensure_ascii=False))
        if teacher_note is not None:
            updates.append("teacher_note = ?")
            params.append(str(teacher_note))
        if updates:
            params.append(question_id)
            conn.execute(f"UPDATE homework_paper_questions SET {', '.join(updates)} WHERE id = ?", params)
            _recompute_homework_stats(conn, paper_id)
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_homework_paper_detail(paper_id)


def has_indexed_image(file_path: str) -> bool:
    """检查错题库中是否已存在指定图片路径记录（兼容相对/绝对/斜杠差异）。"""
    if not file_path:
        return False
    image_dir = get_config_value("image_dir") or ""
    storage_path = to_db_image_path(file_path, image_dir).replace("\\", "/")
    candidates = [storage_path, file_path.replace("\\", "/")]
    for c in _build_path_candidates(file_path):
        if c not in candidates:
            candidates.append(c)
    conn = get_db()
    try:
        ph = ", ".join("?" for _ in candidates)
        row = conn.execute(
            f"SELECT 1 FROM images WHERE file_path IN ({ph}) LIMIT 1",
            candidates,
        ).fetchone()
        return row is not None
    finally:
        conn.close()


def import_homework_question_to_mistake_atomic(
    paper_id: int,
    question_id: int,
    file_path: str,
    rel_path: str,
    title: str,
    summary: str,
    content: str,
    tags: list[str],
    notes: str = "",
    mastery: str = "unfamiliar",
    practice_count: int = 0,
    subject: str = "",
    difficulty: int = 3,
) -> dict | None:
    """单事务完成「写入错题库 images」与「回填作业卷题目 imported_file_path」。"""
    image_dir = get_config_value("image_dir") or ""
    storage_path = to_db_image_path(file_path, image_dir).replace("\\", "/")
    norm_rel = str(rel_path or storage_path).replace("\\", "/")
    now = _now()

    conn = get_db()
    try:
        qrow = conn.execute(
            "SELECT id FROM homework_paper_questions WHERE id = ? AND paper_id = ?",
            (question_id, paper_id),
        ).fetchone()
        if not qrow:
            return None

        old = conn.execute(
            "SELECT created_at FROM images WHERE file_path = ?", (storage_path,)
        ).fetchone()
        original_created_at = old["created_at"] if old else now

        conn.execute(
            """INSERT OR REPLACE INTO images
              (file_path, file_name, subject, title, summary, content, tags, notes, mastery,
               practice_count, last_practiced_at, solution, difficulty, indexed_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                storage_path,
                os.path.basename(file_path),
                subject,
                title,
                summary,
                content,
                json.dumps(tags or [], ensure_ascii=False),
                notes,
                mastery,
                practice_count,
                None,
                "",
                difficulty,
                now,
                original_created_at,
            ),
        )
        conn.execute(
            "UPDATE homework_paper_questions SET imported_file_path = ? WHERE id = ?",
            (norm_rel, question_id),
        )
        conn.execute(
            "UPDATE homework_papers SET updated_at = ? WHERE id = ?",
            (now, paper_id),
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return get_homework_paper_detail(paper_id)


def delete_homework_paper(paper_id: int) -> dict | None:
    conn = get_db()
    try:
        prow = conn.execute(
            "SELECT id, folder_rel_path FROM homework_papers WHERE id = ?", (paper_id,)
        ).fetchone()
        if not prow:
            return None
        page_rows = conn.execute(
            "SELECT file_path FROM homework_paper_pages WHERE paper_id = ?", (paper_id,)
        ).fetchall()
        conn.execute("DELETE FROM homework_paper_questions WHERE paper_id = ?", (paper_id,))
        conn.execute("DELETE FROM homework_paper_pages WHERE paper_id = ?", (paper_id,))
        conn.execute("DELETE FROM homework_papers WHERE id = ?", (paper_id,))
        conn.commit()
        return {
            "folder_rel_path": prow["folder_rel_path"] or "",
            "page_paths": [r["file_path"] for r in page_rows],
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def get_homework_analytics(subject: str = "") -> dict:
    conn = get_db()
    try:
        params = []
        where = "WHERE status = 'done'"
        if subject and subject.strip():
            where += " AND subject = ?"
            params.append(subject.strip())

        papers = conn.execute(
            f"""
            SELECT id, title, subject, total_questions, judged_count, needs_review_count,
                   correct_count, partial_count, wrong_count, blank_count, accuracy_rate,
                   weak_points, created_at, graded_at
            FROM homework_papers
            {where}
            ORDER BY COALESCE(graded_at, created_at) ASC, id ASC
            """,
            params,
        ).fetchall()

        paper_ids = [r["id"] for r in papers]
        by_type = {
            qt: {"total": 0, "correct": 0, "partial": 0, "wrong": 0, "blank": 0, "accuracy": 0.0}
            for qt in HOMEWORK_QTYPES
        }
        weak_counter: Counter = Counter()
        papers_with_q_kps: set[int] = set()
        papers_with_judged_mistakes: set[int] = set()

        if paper_ids:
            ph = ",".join("?" for _ in paper_ids)
            q_rows = conn.execute(
                f"""
                SELECT paper_id, question_type, verdict, manual_verdict,
                       needs_review, review_confirmed, knowledge_points
                FROM homework_paper_questions
                WHERE paper_id IN ({ph})
                """,
                paper_ids,
            ).fetchall()
            for qr in q_rows:
                # 待复核题未确认前不计入题型统计和薄弱点
                if _is_question_pending_review(qr):
                    continue
                qt = qr["question_type"] if qr["question_type"] in by_type else "solution"
                ev = _effective_verdict(qr["verdict"], qr["manual_verdict"])
                by_type[qt]["total"] += 1
                by_type[qt][ev] += 1
                if ev in ("wrong", "partial"):
                    papers_with_judged_mistakes.add(qr["paper_id"])
                    kps = [
                        str(kp or "").strip()
                        for kp in _safe_json_list(qr["knowledge_points"])
                        if str(kp or "").strip()
                    ]
                    if kps:
                        papers_with_q_kps.add(qr["paper_id"])
                        for name in kps:
                            weak_counter[name] += 1

        # 仅当某份作业卷存在已确认的错题/半对题且均无知识点标签时，才回退使用卷级 weak_points 兜底，
        # 既避免重复计数，也避免把待复核题带出的薄弱点计入统计
        for p in papers:
            if p["id"] in papers_with_q_kps or p["id"] not in papers_with_judged_mistakes:
                continue
            for wp in _safe_json_list(p["weak_points"]):
                name = str(wp or "").strip()
                if name:
                    weak_counter[name] += 1
    finally:
        conn.close()

    for qt, stats in by_type.items():
        if stats["total"] > 0:
            stats["accuracy"] = round(
                ((stats["correct"] + 0.5 * stats["partial"]) / stats["total"]) * 100.0, 1
            )

    paper_count = len(papers)
    total_questions = sum(
        max(0, (r["total_questions"] or 0) - (r["needs_review_count"] or 0))
        for r in papers
    )
    total_correct = sum(r["correct_count"] or 0 for r in papers)
    total_partial = sum(r["partial_count"] or 0 for r in papers)
    # 按已判题数加权的综合正确率（避免 1 题卷和 50 题卷等权，且排除待复核题）
    avg_accuracy = (
        round(((total_correct + 0.5 * total_partial) / total_questions) * 100.0, 1)
        if total_questions > 0
        else 0.0
    )
    judged_papers = [
        r for r in papers
        if max(0, (r["total_questions"] or 0) - (r["needs_review_count"] or 0)) > 0
    ]
    paper_avg_accuracy = (
        round(sum(r["accuracy_rate"] or 0.0 for r in judged_papers) / len(judged_papers), 1)
        if judged_papers
        else 0.0
    )
    trend = [
        {
            "id": r["id"],
            "title": r["title"],
            "subject": r["subject"],
            "date": str(r["graded_at"] or r["created_at"] or "")[:10],
            "accuracy_rate": r["accuracy_rate"] or 0.0,
            "total_questions": r["total_questions"] or 0,
            "judged_count": max(0, (r["total_questions"] or 0) - (r["needs_review_count"] or 0)),
            "needs_review_count": r["needs_review_count"] or 0,
            "correct_count": r["correct_count"] or 0,
            "partial_count": r["partial_count"] or 0,
            "wrong_count": r["wrong_count"] or 0,
        }
        for r in papers[-20:]
    ]

    return {
        "paper_count": paper_count,
        "total_questions": total_questions,
        "avg_accuracy": avg_accuracy,
        "paper_avg_accuracy": paper_avg_accuracy,
        "trend": trend,
        "by_type": by_type,
        "weak_points": [
            {"name": name, "count": cnt} for name, cnt in weak_counter.most_common(12)
        ],
    }
