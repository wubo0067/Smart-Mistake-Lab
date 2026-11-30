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


def get_db():
    """
    获取数据库连接，设置 row_factory 为 sqlite3.Row 以便按列名访问。
    连接的是「当前学生」对应的库（由 set_current_db 决定），未设置时用默认库。"""
    conn = sqlite3.connect(get_current_db_path())
    conn.row_factory = sqlite3.Row
    return conn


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
    try:
        conn.execute(
            "ALTER TABLE ai_token_total ADD COLUMN cached_tokens INTEGER DEFAULT 0"
        )
    except sqlite3.OperationalError:
        pass
    conn.commit()
    conn.close()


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
