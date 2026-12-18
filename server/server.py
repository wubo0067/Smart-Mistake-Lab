"""
Author: calm.wu wubo0067@hotmail.com
Date: 2026-07-03 13:55:29
LastEditors: calm.wu
LastEditTime: 2026-09-18 10:57:05
FilePath: /Smart-Mistake-Lab/server/server.py
Description: 主服务器入口，负责处理请求和响应。

Copyright (c) 2026 by ${git_name_email}, All Rights Reserved.
"""

import asyncio
import os
import json
import base64
import re
import shutil
import struct
import weakref
import argparse
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv

# 加载项目根目录的 .env 文件
load_dotenv(Path(__file__).parent.parent / ".env")

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
import httpx
import db
from log import logger
from llm import (
    DEFAULT_SUBJECT_CONFIG,
    MAX_BLACKLIST_ITEM_CHARS,
    MAX_BLACKLIST_ITEMS,
    SUBJECT_CONFIG,
    AiConfig,
    analyze_image,
    generate_encouragements,
    rerank_similar_problems,
)
import similar
from grading import grade_homework_pages, sanitize_grading_error
from path_resolver import is_path_within_directory, resolve_image_path, to_db_image_path
from tag_normalizer import normalize_tags_for_save


def _generate_solution_filename(original_path: str, index: int, ext: str) -> str:
    stem = Path(original_path).stem
    return f"{stem}_sol_{index}.{ext}"


@asynccontextmanager
async def lifespan(app: FastAPI):
    """应用生命周期管理（替代已弃用的 on_event）"""
    logger.info("Smart Mistake Lab Server 初始化本地数据库...")
    db_count = db.init_all_student_dbs()
    logger.info(f"已初始化/校验 {db_count} 个学生数据库")
    image_dir = db.get_config_value("image_dir") or ""
    if image_dir:
        migrated = db.migrate_existing_paths_to_relative(image_dir)
        if migrated:
            logger.info(f"已将 {migrated} 条图片记录从绝对路径迁移为相对路径")
    image_cfg = AiConfig.for_image_analysis()
    problem_cfg = AiConfig.for_problem_analysis()
    logger.info(
        f"AI 配置（图片题目提取）：api_url={image_cfg.api_url}, model={image_cfg.model}, "
        f"has_api_key={'Yes' if image_cfg.api_key else 'No'}, timeout={image_cfg.timeout}s, max_tokens={image_cfg.max_tokens}"
    )
    logger.info(
        f"AI 配置（解题分析）：api_url={problem_cfg.api_url}, model={problem_cfg.model}, "
        f"has_api_key={'Yes' if problem_cfg.api_key else 'No'}, timeout={problem_cfg.timeout}s, max_tokens={problem_cfg.max_tokens}"
    )
    logger.info("Smart Mistake Lab Server 启动完成")
    yield


app = FastAPI(title="Smart Mistake Lab Server", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class StudentContextMiddleware:
    """纯 ASGI 中间件：按请求头 X-Student-Id 切换当前学生库。

    用纯 ASGI 而非 BaseHTTPMiddleware，确保 ContextVar 能传播到同步端点
    （FastAPI 会把 def 端点放到线程池执行，contextvars 会被复制到工作线程）。"""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        raw = None
        for key, value in scope.get("headers", []):
            if key.decode("latin-1").lower() == "x-student-id":
                raw = value.decode("latin-1")
                break
        sid = None
        if raw:
            try:
                sid = int(raw)
            except ValueError:
                sid = None
        # 兜底：<img src> 等无法带请求头的场景，用 ?sid= 查询参数传递
        if sid is None:
            qs = scope.get("query_string", b"").decode("latin-1")
            for part in qs.split("&"):
                if part.startswith("sid="):
                    try:
                        sid = int(part[4:])
                    except ValueError:
                        sid = None
                    break
        token = db.set_current_db(db.resolve_student_db(sid))
        try:
            await self.app(scope, receive, send)
        finally:
            db.reset_current_db(token)


app.add_middleware(StudentContextMiddleware)

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"}


def _infer_subject(file_path: str) -> str:
    """从文件路径推断学科：取 image_dir 下的第一级子目录名"""
    image_dir = db.get_config_value("image_dir") or ""
    if not image_dir:
        return ""

    candidate_path = file_path
    if not os.path.isabs(candidate_path):
        candidate_path = os.path.join(image_dir, candidate_path)

    try:
        rel = os.path.relpath(candidate_path, image_dir)
        parts = rel.replace("\\", "/").split("/")
        return parts[0] if len(parts) > 1 else ""
    except ValueError:
        return ""


# ============== AI 解题禁用知识点（黑名单） ==============

# 学生自定义禁用知识点存储键：按学生隔离在各自 data.db 的 config 表中，值为 JSON 数组
BLACKLIST_CONFIG_KEY = "blacklist_knowledges"


def _normalize_blacklist_knowledges(value) -> list[str]:
    """归一化黑名单输入：支持 JSON 数组、JSON 字符串、换行/逗号分隔的纯文本。

    同时执行上限校验：单条超过 MAX_BLACKLIST_ITEM_CHARS 字符视为无效输入丢弃，
    总条数超过 MAX_BLACKLIST_ITEMS 时截断，避免撑爆解题 Prompt。
    """
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return []
        try:
            value = json.loads(raw)
        except json.JSONDecodeError:
            # 兼容「一行一个」或逗号分隔的纯文本写法
            value = re.split(r"[\n,，;；]+", raw)
    if not isinstance(value, (list, tuple)):
        return []

    result: list[str] = []
    seen: set[str] = set()
    dropped_too_long = 0
    for item in value:
        if not isinstance(item, str):
            continue
        name = item.strip()
        if not name:
            continue
        if len(name) > MAX_BLACKLIST_ITEM_CHARS:
            dropped_too_long += 1
            continue
        key = re.sub(r"\s+", "", name).lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(name)

    if dropped_too_long:
        logger.warning(
            f"[黑名单] 忽略 {dropped_too_long} 条超过 {MAX_BLACKLIST_ITEM_CHARS} 字的禁用知识点"
        )
    if len(result) > MAX_BLACKLIST_ITEMS:
        logger.warning(
            f"[黑名单] 禁用知识点 {len(result)} 条超过上限 {MAX_BLACKLIST_ITEMS} 条，已截断"
        )
        result = result[:MAX_BLACKLIST_ITEMS]
    return result


def _get_blacklist_knowledges() -> list[str]:
    """读取当前学生的自定义禁用知识点。"""
    return _normalize_blacklist_knowledges(db.get_config_value(BLACKLIST_CONFIG_KEY))


# 解答图片文件名模式，用于在扫描时排除（避免解答图被当成错题扫出来）
_SOLUTION_IMAGE_PATTERN = re.compile(r"_sol_\d+\.\w+$", re.IGNORECASE)


def _is_solution_image(filename: str) -> bool:
    """判断文件名是否属于解答图片"""
    return bool(_SOLUTION_IMAGE_PATTERN.search(filename))


def _scan_images_in_dir(directory: str, indexed_paths: set) -> list:
    """扫描单个目录下的所有图片文件，返回 [{file_path, file_name}...]"""
    result = []
    if not os.path.isdir(directory):
        return result
    try:
        for f in sorted(os.listdir(directory)):
            ext = os.path.splitext(f)[1].lower()
            if ext in IMAGE_EXTENSIONS:
                full_path = os.path.normpath(os.path.join(directory, f))
                if os.path.isfile(full_path) and not os.path.basename(
                    full_path
                ).startswith("."):
                    # 跳过解答图片（如 xxx_sol_1.png）
                    if _is_solution_image(f):
                        continue
                    result.append(full_path)
    except Exception:
        pass
    return result


# --- Health ---


@app.get("/api/health")
def health():
    return {"status": "ok"}


# --- 本机文件浏览（供前端「选择文件」控件使用）---

# 浏览器出于安全限制拿不到 <input type="file"> 选中的绝对路径，而建库需要传给
# sida-agent 一个服务端可读的绝对路径，因此由后端列出本机目录供用户逐级选择。
# 仅返回名称 / 路径 / 大小，不读取文件内容。适用于本地或可信局域网部署。

PDF_EXTENSIONS = {".pdf"}

# 盘根常见系统目录，浏览时直接跳过
_FS_SKIP_DIRS = {"$RECYCLE.BIN", "System Volume Information", "Config.Msi", "Recovery"}


@app.get("/api/fs/roots")
def fs_roots():
    """可浏览的根位置：Windows 列出存在的盘符，其他系统为 `/` 与用户主目录。"""
    roots = []
    if os.name == "nt":
        import string

        for letter in string.ascii_uppercase:
            drive = f"{letter}:\\"
            if os.path.exists(drive):
                roots.append({"name": drive, "path": drive, "kind": "drive"})
    else:
        roots.append({"name": "/", "path": "/", "kind": "drive"})

    home = str(Path.home())
    if home and not any(
        r["path"].rstrip("\\/").lower() == home.rstrip("\\/").lower() for r in roots
    ):
        roots.insert(0, {"name": "主目录", "path": home, "kind": "home"})
    return {"roots": roots}


@app.get("/api/fs/list")
def fs_list(path: str = Query("", description="绝对目录路径，留空则用用户主目录")):
    """列出目录下的子目录与 PDF 文件（目录在前、文件在后）。"""
    raw = (path or "").strip().strip('"').strip("'")
    target = os.path.abspath(os.path.expanduser(raw)) if raw else str(Path.home())

    # 传入的是文件（例如表单里已填好的 pdf 路径）时，回退到它所在目录
    if not os.path.isdir(target):
        parent_of_file = os.path.dirname(target)
        if parent_of_file and os.path.isdir(parent_of_file):
            target = parent_of_file
        else:
            raise HTTPException(status_code=400, detail=f"目录不存在：{target}")

    try:
        entries = sorted(os.listdir(target), key=lambda s: s.lower())
    except PermissionError:
        raise HTTPException(status_code=403, detail=f"没有权限访问：{target}")
    except OSError as e:
        raise HTTPException(status_code=400, detail=f"读取目录失败：{e}")

    dirs, files = [], []
    for entry in entries:
        if entry.startswith(".") or entry in _FS_SKIP_DIRS:
            continue
        full = os.path.normpath(os.path.join(target, entry))
        try:
            if os.path.isdir(full):
                dirs.append({"name": entry, "path": full})
            elif os.path.splitext(entry)[1].lower() in PDF_EXTENSIONS:
                files.append(
                    {"name": entry, "path": full, "size": os.path.getsize(full)}
                )
        except OSError:
            # 权限/失效软链等：跳过单个条目，不影响整目录浏览
            continue

    # 已位于根目录（如 D:\ 或 /）时 parent 返回空串，前端据此禁用「上级」
    _, tail = os.path.splitdrive(target)
    parent = os.path.dirname(target)
    if not tail.strip("\\/") or os.path.normcase(parent) == os.path.normcase(target):
        parent = ""
    return {"path": target, "parent": parent, "dirs": dirs, "files": files}


# --- Config ---

# sida-agent HTTP API 服务（知识库）默认地址：见 sida-agent README 3.4
SIDA_AGENT_DEFAULT_HOST = "127.0.0.1"
SIDA_AGENT_DEFAULT_PORT = 6173


def _sida_agent_base_url() -> str:
    """从全局配置拼出 sida-agent 服务 base URL（每次实时读取，改配置即生效）。

    host 字段允许直接填完整 URL（如 http://192.168.1.10:8000），此时忽略 port。"""
    host = (
        db.get_global_config_value("sida_agent_host") or SIDA_AGENT_DEFAULT_HOST
    ).strip()
    port_raw = (db.get_global_config_value("sida_agent_port") or "").strip()
    try:
        port = int(port_raw) if port_raw else SIDA_AGENT_DEFAULT_PORT
    except ValueError:
        port = SIDA_AGENT_DEFAULT_PORT
    if host.startswith(("http://", "https://")):
        return host.rstrip("/")
    return f"http://{host.strip('/')}:{port}"


@app.get("/api/students")
def list_students():
    """所有学生列表 + 当前学生 id（依据最近一次请求头解析）。"""
    students = db.list_students()
    current = db.get_current_db_path()
    current_id = None
    for s in students:
        if os.path.join(db.DATA_DIR, s["db_file"]) == current:
            current_id = s["id"]
            break
    if current_id is None and students:
        current_id = students[0]["id"]
    return {"students": students, "current_id": current_id}


@app.post("/api/students")
def create_student(data: dict):
    name = (data.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="学生名不能为空")
    try:
        student = db.create_student(name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    logger.info(f"新建学生：{name}（库 {student['db_file']}）")
    return student


@app.put("/api/students/{student_id}")
def rename_student(student_id: int, data: dict):
    try:
        return db.rename_student(student_id, (data.get("name") or "").strip())
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.delete("/api/students/{student_id}")
def delete_student(student_id: int):
    try:
        db.delete_student(student_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    logger.info(f"删除学生 id={student_id}")
    return {"ok": True}


@app.get("/api/config")
def get_config():
    return {
        "image_dir": db.get_config_value("image_dir") or "",
        "homework_dir": db.get_config_value("homework_dir") or "",
        "effective_homework_dir": db.get_effective_homework_dir(),
        "focus_timeout_hours": db.get_focus_timeout_hours(),
        "focus_max_per_subject": db.get_focus_max_per_subject(),
        "sida_agent_host": db.get_global_config_value("sida_agent_host")
        or SIDA_AGENT_DEFAULT_HOST,
        "sida_agent_port": db.get_global_config_value("sida_agent_port")
        or str(SIDA_AGENT_DEFAULT_PORT),
        "chat_session_page_size": db.get_chat_session_page_size(),
        "blacklist_knowledges": _get_blacklist_knowledges(),
    }


@app.get("/api/token-stats")
def token_stats(
    scope: str = Query("student", description="student=当前学生, all=全家合计")
):
    """AI token 消耗统计：历史总量 + 当月每日消耗（仅保留当月明细）。

    scope=all 时返回全家合计 + 各学生分项。"""
    if scope == "all":
        return db.get_family_token_stats()
    return db.get_token_stats()


@app.put("/api/config")
def update_config(data: dict):
    if "image_dir" in data:
        db.set_config_value("image_dir", data["image_dir"])
        logger.info(f"图片目录已更新：{data['image_dir']}")
        migrated = db.migrate_existing_paths_to_relative(data["image_dir"])
        if migrated:
            logger.info(f"配置更新后已迁移 {migrated} 条图片路径为相对路径")
    migrated_hw = 0
    if "homework_dir" in data:
        old_hw_dir = db.get_effective_homework_dir()
        hw_val = (data.get("homework_dir") or "").strip()
        db.set_config_value("homework_dir", hw_val)
        new_hw_dir = db.get_effective_homework_dir()
        logger.info(f"作业卷目录已更新：{hw_val or '（恢复默认）'}")
        if os.path.normcase(os.path.realpath(old_hw_dir)) != os.path.normcase(
            os.path.realpath(new_hw_dir)
        ):
            db.record_homework_dir_history(old_hw_dir)
        try:
            src_roots = [
                r
                for r in db.get_homework_dir_candidates()
                if os.path.normcase(os.path.realpath(r))
                != os.path.normcase(os.path.realpath(new_hw_dir))
            ]
            migrated_hw = _migrate_homework_papers_to_dir(src_roots, new_hw_dir)
            if migrated_hw:
                logger.info(f"已自动迁移 {migrated_hw} 份作业卷文件至新目录：{new_hw_dir}")
        except Exception as e:
            logger.warning(f"[homework] 切换目录自动迁移部分文件失败：{e}")
    if "focus_timeout_hours" in data:
        val = data["focus_timeout_hours"]
        if val is not None and val != "":
            try:
                num = int(val)
                if num < 1:
                    num = 1
                if num > 720:
                    num = 720
                db.set_config_value("focus_timeout_hours", str(num))
                logger.info(f"重点练超时阈值已更新：{num} 小时")
            except (ValueError, TypeError):
                raise HTTPException(
                    status_code=400, detail="focus_timeout_hours 必须为有效数字"
                )
    if "focus_max_per_subject" in data:
        val = data["focus_max_per_subject"]
        if val is not None and val != "":
            try:
                num = int(val)
                if num < 1:
                    num = 1
                if num > 50:
                    num = 50
                db.set_config_value("focus_max_per_subject", str(num))
                logger.info(f"每学科重点练上限已更新：{num}")
            except (ValueError, TypeError):
                raise HTTPException(
                    status_code=400, detail="focus_max_per_subject 必须为有效数字"
                )
    if "sida_agent_host" in data:
        val = (data["sida_agent_host"] or "").strip()
        db.set_global_config_value("sida_agent_host", val or SIDA_AGENT_DEFAULT_HOST)
        logger.info(f"sida-agent 服务地址已更新：host={val or SIDA_AGENT_DEFAULT_HOST}")
    if "sida_agent_port" in data:
        val = data["sida_agent_port"]
        if val is not None and str(val).strip() != "":
            try:
                num = int(val)
                if num < 1 or num > 65535:
                    raise ValueError
                db.set_global_config_value("sida_agent_port", str(num))
                logger.info(f"sida-agent 服务端口已更新：{num}")
            except (ValueError, TypeError):
                raise HTTPException(
                    status_code=400, detail="sida_agent_port 必须为 1-65535 的有效端口"
                )
        else:
            db.set_global_config_value("sida_agent_port", str(SIDA_AGENT_DEFAULT_PORT))
    if "chat_session_page_size" in data:
        val = data["chat_session_page_size"]
        if val is None or str(val).strip() == "":
            db.set_global_config_value(
                "chat_session_page_size", str(db.CHAT_SESSION_PAGE_SIZE_DEFAULT)
            )
        else:
            try:
                num = int(val)
            except (ValueError, TypeError):
                raise HTTPException(
                    status_code=400,
                    detail="chat_session_page_size 必须为 1-200 的有效整数",
                )
            if num < 1 or num > db.CHAT_SESSION_PAGE_SIZE_MAX:
                raise HTTPException(
                    status_code=400,
                    detail=f"chat_session_page_size 必须在 1-{db.CHAT_SESSION_PAGE_SIZE_MAX} 之间",
                )
            db.set_global_config_value("chat_session_page_size", str(num))
            logger.info(f"知识库会话列表每批条数已更新：{num}")
    if BLACKLIST_CONFIG_KEY in data:
        items = _normalize_blacklist_knowledges(data[BLACKLIST_CONFIG_KEY])
        db.set_config_value(
            BLACKLIST_CONFIG_KEY, json.dumps(items, ensure_ascii=False)
        )
        logger.info(f"AI 解题禁用知识点已更新：{len(items)} 条")
    cfg = get_config()
    if migrated_hw:
        cfg["migrated_homework_papers"] = migrated_hw
    return cfg


# --- Scan ---


@app.get("/api/scan")
def scan_directory():
    image_dir = db.get_config_value("image_dir") or ""
    if not image_dir or not os.path.isdir(image_dir):
        logger.warning(f"图片目录未配置或不存在：{image_dir}")
        raise HTTPException(
            status_code=400, detail="图片目录未配置或不存在，请先在配置页面设置"
        )

    migrated = db.migrate_existing_paths_to_relative(image_dir)
    if migrated:
        logger.info(f"扫描前已迁移 {migrated} 条图片路径为相对路径")

    indexed_paths = db.get_all_indexed_paths()

    by_subject = {}
    total_count = 0
    total_indexed = 0
    total_unindexed = 0

    # 扫描 image_dir 下的第一级子目录（每个 = 一个学科）
    try:
        entries = sorted(os.listdir(image_dir))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"读取目录失败：{e}")

    hw_dir = db.get_effective_homework_dir()
    for entry in entries:
        sub_path = os.path.join(image_dir, entry)
        if not os.path.isdir(sub_path):
            continue
        if entry.startswith("."):
            continue
        # 若作业卷归档目录设在错题图片目录内部，则跳过以免把整页作业卷误扫为未索引错题
        if hw_dir and is_path_within_directory(sub_path, hw_dir, allow_root=True):
            continue
        subject = entry
        all_images = _scan_images_in_dir(sub_path, indexed_paths)

        indexed = []
        unindexed = []
        for fp in all_images:
            meta = db.get_image_by_path(fp)
            if meta:
                indexed.append(meta)
            else:
                unindexed.append(
                    {
                        "file_path": fp,
                        "file_name": os.path.basename(fp),
                        "title": "",
                        "summary": "",
                        "content": "",
                        "tags": [],
                        "notes": "",
                        "mastery": "",
                        "practice_count": 0,
                        "last_practiced_at": None,
                        "solution": "{}",
                        "indexed": False,
                    }
                )

        by_subject[subject] = {"indexed": indexed, "unindexed": unindexed}
        total_count += len(all_images)
        total_indexed += len(indexed)
        total_unindexed += len(unindexed)

    # 也处理根目录下的图片（不属于任何学科）
    root_images = [
        os.path.normpath(os.path.join(image_dir, f))
        for f in sorted(os.listdir(image_dir))
        if os.path.isfile(os.path.join(image_dir, f))
        and os.path.splitext(f)[1].lower() in IMAGE_EXTENSIONS
        and not f.startswith(".")
    ]
    if root_images:
        indexed = []
        unindexed = []
        for fp in root_images:
            meta = db.get_image_by_path(fp)
            if meta:
                indexed.append(meta)
            else:
                unindexed.append(
                    {
                        "file_path": fp,
                        "file_name": os.path.basename(fp),
                        "title": "",
                        "summary": "",
                        "content": "",
                        "tags": [],
                        "notes": "",
                        "mastery": "",
                        "practice_count": 0,
                        "last_practiced_at": None,
                        "solution": "{}",
                        "indexed": False,
                    }
                )
        by_subject["未分类"] = {"indexed": indexed, "unindexed": unindexed}
        total_count += len(root_images)
        total_indexed += len(indexed)
        total_unindexed += len(unindexed)

    # 预设学科顺序 + 剩余按名称 + 未分类垫底
    preset = ["数学", "物理", "化学", "英语", "语文"]
    subject_order = [s for s in preset if s in by_subject]
    remaining = sorted([s for s in by_subject if s not in preset and s != "未分类"])
    subject_order.extend(remaining)
    if "未分类" in by_subject:
        subject_order.append("未分类")

    return {
        "image_dir": image_dir,
        "total": total_count,
        "indexed_count": total_indexed,
        "unindexed_count": total_unindexed,
        "unindexed": sum((g["unindexed"] for g in by_subject.values()), []),
        "indexed": sum((g["indexed"] for g in by_subject.values()), []),
        "by_subject": by_subject,
        "subject_order": subject_order,
    }


# --- Serve Image File ---


@app.get("/api/image-file")
def get_image_file(path: str = Query(..., description="图片文件的绝对路径")):
    image_dir = db.get_config_value("image_dir") or ""
    resolved_path = resolve_image_path(path, image_dir)
    if not resolved_path or not os.path.isfile(resolved_path):
        raise HTTPException(status_code=404, detail="文件不存在")
    return FileResponse(resolved_path)


# --- Index / Update / Delete ---


def _normalize_subject_tags(tags: list[str] | None, subject: str) -> list[str]:
    """按学科标准考点与已有自定义标签规范化 tags，防止空格/全半角/历史改名导致重复。"""
    cfg = SUBJECT_CONFIG.get(subject, DEFAULT_SUBJECT_CONFIG)
    standard_points = cfg.get("knowledge_points") or []
    existing_tags = (
        [item["name"] for item in db.get_subject_tag_stats(subject)]
        if subject
        else []
    )
    return normalize_tags_for_save(
        tags,
        standard_points,
        subject=subject,
        existing_tags=existing_tags,
    )


@app.post("/api/images/index")
def index_image(data: dict):
    file_path = data.get("file_path", "")
    title = data.get("title", "")
    summary = data.get("summary", "")
    content = data.get("content", "")
    tags = data.get("tags", [])
    notes = data.get("notes", "")
    mastery = data.get("mastery", "")
    practice_count = data.get("practice_count", 0)
    last_practiced_at = data.get("last_practiced_at")
    solution = data.get("solution", "")
    if isinstance(solution, dict):
        solution = json.dumps(solution, ensure_ascii=False)

    difficulty = data.get("difficulty", 3)
    try:
        difficulty = int(difficulty)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="difficulty 必须是整数")
    if difficulty < 1 or difficulty > 5:
        raise HTTPException(status_code=400, detail="difficulty 必须在 1 到 5 之间")

    if not file_path:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    subject = _infer_subject(file_path)
    tags = _normalize_subject_tags(tags, subject)
    db.mark_indexed(
        file_path,
        title,
        summary,
        content,
        tags,
        notes,
        mastery,
        practice_count,
        last_practiced_at,
        solution,
        subject,
        difficulty,
    )
    # 扫描加入错题库时不写时间线，仅编辑保存时才记录
    return {"status": "ok", "tags": tags}


@app.put("/api/images/update")
def update_image(data: dict):
    file_path = data.get("file_path", "")
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    difficulty = data.get("difficulty")
    if difficulty is not None:
        try:
            difficulty = int(difficulty)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="difficulty 必须是整数")
        if difficulty < 1 or difficulty > 5:
            raise HTTPException(status_code=400, detail="difficulty 必须在 1 到 5 之间")

    solution = data.get("solution")
    if isinstance(solution, dict):
        solution = json.dumps(solution, ensure_ascii=False)

    raw_tags = data.get("tags")
    norm_tags = None
    if raw_tags is not None:
        subject = db.get_image_subject(file_path) or _infer_subject(file_path)
        norm_tags = _normalize_subject_tags(raw_tags, subject)

    # 编辑保存即视为一次练习，记录时间线。
    # source 可选值：'library'（错题库）、'focus'（重点练）、'timeline'（时间线）、
    # 'similar'（找相似题结果）。用排除法而非白名单：新增入口（如 similar）
    # 默认也会记录，避免漏记。
    if data.get("source") not in ("skip",):
        db.log_solution_edit(file_path, "edit_solution")

    db.update_image_meta(
        file_path,
        title=data.get("title"),
        summary=data.get("summary"),
        content=data.get("content"),
        tags=norm_tags,
        notes=data.get("notes"),
        mastery=data.get("mastery"),
        practice_count=data.get("practice_count"),
        last_practiced_at=data.get("last_practiced_at"),
        solution=solution,
        difficulty=difficulty,
    )
    if norm_tags is not None:
        return {"status": "ok", "tags": norm_tags}
    return {"status": "ok"}


@app.delete("/api/images/delete")
def delete_image(file_path: str = Query(..., description="图片文件路径")):
    """仅移除索引，不删除任何文件"""
    db.delete_image(file_path)
    logger.info(f"[API] 已移除索引：{file_path}")
    return {"status": "ok"}


@app.delete("/api/images/purge")
def purge_image(file_path: str = Query(..., description="图片文件路径")):
    """彻底删除：删除索引 + 原题图片 + 解答图片等所有关联资源"""
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    image_dir = db.get_config_value("image_dir") or ""
    if not image_dir:
        raise HTTPException(status_code=400, detail="图片目录未配置")

    # 1. 先读取数据库记录，获取解答图片列表
    meta = db.get_image_by_path(file_path)
    if not meta:
        # 没有索引记录，但仍可尝试删除文件（兼容无索引但有文件的场景）
        logger.warning(f"[purge] 数据库中无记录：{file_path}，将仅尝试删除文件")
        meta = {"file_path": file_path, "solution": {}}

    solution = meta.get("solution", {})
    if isinstance(solution, str):
        try:
            solution = json.loads(solution)
        except Exception:
            solution = {}
    solution_images = solution.get("images", []) if isinstance(solution, dict) else []

    # 2. 组装待删除文件列表（统一解析为基于 image_dir 的绝对路径）
    # 数据库中存的是相对路径（如 物理/xxx.jpg），必须先解析成绝对路径再删，
    # 否则 os.path.isfile/os.remove 会按服务进程工作目录查找，文件被误判为
    # "不存在"而跳过 → 磁盘文件残留 → 扫描页重新出现该题（bug 根因）。
    resolved_main = resolve_image_path(file_path, image_dir)
    if not resolved_main:
        # 解析失败（image_dir 不存在等）：按原路径兜底，交给后面的存在性检查
        resolved_main = os.path.normpath(file_path)
    files_to_delete: list[str] = [resolved_main]  # 原题图片
    for img_name in solution_images:
        if img_name:
            sol_path = os.path.join(os.path.dirname(resolved_main), img_name)
            files_to_delete.append(os.path.normpath(sol_path))

    # 3. 安全检查：所有待删除文件必须在 image_dir 下；不同盘符/挂载要直接拒绝，不抛 ValueError
    norm_image_dir = os.path.normpath(image_dir)
    for fp in files_to_delete:
        if not is_path_within_directory(fp, norm_image_dir):
            raise HTTPException(
                status_code=403,
                detail=f"安全限制：不允许删除 image_dir 之外的路径：{fp}",
            )

    logger.info(f"[purge] 将彻底删除 {len(files_to_delete)} 个文件：{files_to_delete}")

    # 4. 先删解答图片，再删原题图片，最后删数据库
    deleted = []
    missing = []
    failed = []

    for fp in files_to_delete:
        try:
            if os.path.isfile(fp):
                os.remove(fp)
                deleted.append(fp)
                logger.info(f"[purge] 已删除文件：{fp}")
            else:
                missing.append(fp)
                logger.info(f"[purge] 文件不存在（跳过）: {fp}")
        except Exception as exc:
            failed.append(fp)
            logger.error(f"[purge] 删除文件失败：{fp}, 错误：{exc}")

    # 5. 只要有原题图片删除失败，就不删数据库记录
    if resolved_main in failed:
        raise HTTPException(
            status_code=500,
            detail=f"原题图片删除失败：{resolved_main}，索引未删除。已删除：{deleted}, 失败：{failed}",
        )

    # 如果解答图片有删除失败，也不删数据库（保持完整性）
    if failed:
        raise HTTPException(
            status_code=500,
            detail=f"部分文件删除失败，索引未删除。已删除：{deleted}, 失败：{failed}",
        )

    # 6. 删除数据库记录（delete_image 内部会尝试相对/绝对多种路径写法匹配）
    db.delete_image(file_path)
    logger.info(
        f"[purge] 彻底删除完成：{file_path} -> {resolved_main}, 删除文件数：{len(deleted)}"
    )

    return {
        "status": "ok",
        "deleted_files": deleted,
        "missing_files": missing,
    }


@app.get("/api/images/all")
def get_all_images(
    query: str = Query("", description="关键字搜索词"),
    subject: str = Query("", description="学科筛选"),
    mastery: str = Query("", description="掌握程度筛选"),
    date_enabled: bool = Query(False, description="是否启用日期范围筛选"),
    start_date: str | None = Query(None, description="开始日期，格式 YYYY-MM-DD"),
    end_date: str | None = Query(None, description="结束日期，格式 YYYY-MM-DD"),
):
    subject_param = subject.strip() or None
    mastery_param = mastery.strip() or None

    # 错题库总数（按当前学科 + 掌握程度条件统计）
    total_count = db.get_total_image_count(subject=subject_param, mastery=mastery_param)
    # 全局总数（所有科目，用于顶部"错题库"标签页计数）
    global_count = db.get_total_image_count()

    # 构造日期时间字符串：开始日 00:00:00，结束日 23:59:59
    start_datetime = None
    end_datetime = None

    if date_enabled:
        if start_date:
            start_datetime = f"{start_date} 00:00:00"
        if end_date:
            end_datetime = f"{end_date} 23:59:59"

    # 如果有筛选条件则走 search_images，否则全量返回
    has_search_filter = bool(
        query.strip() or start_datetime or end_datetime or mastery_param
    )
    if has_search_filter:
        items = db.search_images(
            query=query.strip() or None,
            start_datetime=start_datetime,
            end_datetime=end_datetime,
            subject=subject_param,
            mastery=mastery_param,
        )
    else:
        items = db.get_all_images(subject=subject_param, mastery=mastery_param)

    subjects = db.get_subject_counts()

    return {
        "items": items,
        "total_count": total_count,
        "global_count": global_count,
        "filtered_count": len(items),
        "subjects": subjects,
    }


@app.get("/api/knowledge-points")
def get_knowledge_points(
    subject: str = Query(..., description="学科名称"),
):
    """返回指定学科的标准考点列表与当前题库已有标签统计（含是否标准标记）。"""
    subj = subject.strip()
    if not subj:
        raise HTTPException(status_code=400, detail="subject 不能为空")

    cfg = SUBJECT_CONFIG.get(subj, DEFAULT_SUBJECT_CONFIG)
    standard = list(cfg.get("knowledge_points") or [])
    std_set = set(standard)
    existing_stats = db.get_subject_tag_stats(subj)
    for item in existing_stats:
        item["is_standard"] = item["name"] in std_set

    return {
        "subject": subj,
        "standard": standard,
        "existing": existing_stats,
    }


@app.post("/api/tags/merge")
def merge_tags(data: dict):
    """将指定学科下选中的多个知识点标签原子合并为目标标签（同题自动去重）。"""
    subj = (data.get("subject") or "").strip()
    source_tags = data.get("source_tags")
    raw_target = data.get("target_tag")

    if not subj:
        raise HTTPException(status_code=400, detail="subject 不能为空")
    if not isinstance(source_tags, list) or not source_tags:
        raise HTTPException(status_code=400, detail="source_tags 必须是非空数组")
    if not isinstance(raw_target, str) or not raw_target.strip():
        raise HTTPException(status_code=400, detail="target_tag 不能为空")

    norm_targets = _normalize_subject_tags([raw_target], subj)
    if not norm_targets:
        raise HTTPException(status_code=400, detail="target_tag 无效")
    target_tag = norm_targets[0]

    cleaned_sources = [
        t for t in source_tags if isinstance(t, str) and t and t != target_tag
    ]
    if not cleaned_sources:
        return {"status": "ok", "updated_count": 0, "target_tag": target_tag}

    res = db.merge_subject_tags(subj, cleaned_sources, target_tag)
    logger.info(
        f"[API] 标签合并完成：subject={subj}, sources={cleaned_sources} -> target={target_tag}, updated={res['updated_count']}"
    )
    return {"status": "ok", **res}


# --- Timeline ---


@app.get("/api/timeline")
def get_timeline(offset: int = Query(0, description="跳过的天数（0 = 最新开始）")):
    """
    返回时间线页面，按天分组列出最近编辑解答的题目。
    offset 控制翻页（跳过 N 天），has_more 指示是否还有更早的数据。
    """
    limit = 15  # 每次返回 15 天
    days, has_more = db.get_timeline_days(offset_days=offset, limit_days=limit)
    return {
        "days": days,
        "has_more": has_more,
        "offset": offset,
    }


# --- Focus Practice ---


def _calc_overdue_fields(
    item: dict, timeout_hours: int, now_dt: datetime | None = None
):
    """为单个重点练题目计算超时相关派生字段，原地修改 item"""
    if now_dt is None:
        now_dt = datetime.now()
    # 基准时间：last_practiced_at 优先，否则用 focus_marked_at
    ref_str = item.get("last_practiced_at") or item.get("focus_marked_at")
    if ref_str:
        try:
            ref_dt = datetime.strptime(ref_str, "%Y-%m-%d %H:%M:%S")
        except (ValueError, TypeError):
            ref_dt = now_dt
    else:
        ref_dt = now_dt
    inactive = (now_dt - ref_dt).total_seconds() / 3600.0
    if inactive < 0:
        inactive = 0.0
    item["focus_reference_at"] = ref_str or ""
    item["inactive_hours"] = round(inactive, 1)
    item["inactive_days_text"] = f"{round(inactive / 24, 1)} 天"
    item["is_focus_overdue"] = inactive > timeout_hours
    item["reminder_message"] = ""


@app.get("/api/images/focus")
def get_focus_practice(subject: str = Query("", description="学科筛选（可选）")):
    now_dt = datetime.now()
    timeout_hours = db.get_focus_timeout_hours()
    max_per_subject = db.get_focus_max_per_subject()
    subject_param = subject.strip() or None
    items = db.get_focus_practice_images(subject=subject_param)
    for it in items:
        _calc_overdue_fields(it, timeout_hours, now_dt)

    # 排序：超时优先，再按超时程度降序，未超时按 focus_marked_at 降序
    def sort_key(it):
        od = it.get("is_focus_overdue", False)
        ih = it.get("inactive_hours", 0)
        # focus_marked_at 转时间戳取反实现降序
        fma_str = it.get("focus_marked_at") or ""
        if fma_str:
            try:
                fma_key = -datetime.fromisoformat(fma_str).timestamp()
            except Exception:
                fma_key = 0
        else:
            fma_key = 0
        return (0 if od else 1, -ih if od else 0, fma_key)

    items.sort(key=sort_key)
    overdue_count = sum(1 for it in items if it.get("is_focus_overdue"))
    # 获取各学科重点练摘要
    subjects = db.get_focus_practice_subject_counts()
    return {
        "items": items,
        "count": len(items),
        "max_count": max_per_subject,
        "timeout_hours": timeout_hours,
        "overdue_count": overdue_count,
        "subjects": subjects,
    }


@app.post("/api/images/focus/reminders")
async def get_focus_reminders(data: dict):
    """
    批量生成重点练题目的鼓励语（所有题目都生成，不限于超期）。
    请求体：{"items": [{title, subject, tags, inactive_hours, is_focus_overdue, file_path}, ...]}
    返回：{"reminders": {file_path: message, ...}}
    """
    if not data or "items" not in data:
        return {"reminders": {}}
    all_items = data["items"]
    if not all_items:
        return {"reminders": {}}
    try:
        reminders = await generate_encouragements(all_items)
        return {"reminders": reminders}
    except Exception as e:
        logger.error(f"生成鼓励语失败：{e}")
        # 兜底：返回空，前端用固定文案
        return {"reminders": {}}


@app.put("/api/images/focus")
def toggle_focus_practice(data: dict):
    file_path = data.get("file_path", "")
    enabled = data.get("enabled", True)
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    result = db.set_focus_practice(file_path, enabled)
    if not result["success"]:
        status_code = 409 if "最多" in result["reason"] else 400
        raise HTTPException(status_code=status_code, detail=result["reason"])

    return {
        "status": "ok",
        "count": result["count"],
        "max_count": result["max_count"],
        "subject": result.get("subject", ""),
    }


# ============== 题集（组题与多轮训练） ==============


@app.get("/api/practice-sets")
def api_list_practice_sets(
    subject: str = "",
    q: str = "",
    status: str = "",
    include_archived: bool = False,
):
    sets = db.list_practice_sets(
        subject=subject.strip(),
        query=q.strip(),
        status=status.strip(),
        include_archived=include_archived,
    )
    return {"sets": sets}


@app.post("/api/practice-sets")
def api_create_practice_set(data: dict):
    try:
        pset = db.create_practice_set(
            name=data.get("name", ""),
            subject=data.get("subject", ""),
            file_paths=data.get("file_paths") or [],
            description=data.get("description", ""),
            source_type=data.get("source_type", "manual"),
            source_set_id=data.get("source_set_id"),
        )
        return {"set": pset}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/practice-sets/{set_id}")
def api_get_practice_set(set_id: int):
    pset = db.get_practice_set_detail(set_id)
    if pset is None:
        raise HTTPException(status_code=404, detail="题集不存在")
    return {"set": pset}


@app.put("/api/practice-sets/{set_id}")
def api_update_practice_set(set_id: int, data: dict):
    try:
        pset = db.update_practice_set(
            set_id=set_id,
            name=data.get("name") if "name" in data else None,
            description=data.get("description") if "description" in data else None,
            is_archived=data.get("is_archived") if "is_archived" in data else None,
            file_paths=data.get("file_paths") if "file_paths" in data else None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if pset is None:
        raise HTTPException(status_code=404, detail="题集不存在")
    return {"set": pset}


@app.post("/api/practice-sets/{set_id}/items")
def api_add_practice_set_items(set_id: int, data: dict):
    res = db.add_practice_set_items(set_id, data.get("file_paths") or [])
    if res is None:
        raise HTTPException(status_code=404, detail="题集不存在")
    return res


@app.delete("/api/practice-sets/{set_id}/items")
def api_remove_practice_set_item(
    set_id: int,
    file_path: str = "",
    cleanup_missing: bool = False,
):
    if cleanup_missing:
        pset = db.cleanup_missing_set_items(set_id)
    else:
        if not file_path:
            raise HTTPException(status_code=400, detail="file_path 不能为空")
        pset = db.remove_practice_set_item(set_id, file_path)
    if pset is None:
        raise HTTPException(status_code=404, detail="题集不存在")
    return {"set": pset}


@app.delete("/api/practice-sets/{set_id}")
def api_delete_practice_set(set_id: int):
    ok = db.delete_practice_set(set_id)
    if not ok:
        raise HTTPException(status_code=404, detail="题集不存在")
    return {"status": "ok"}


@app.post("/api/practice-sets/{set_id}/sessions")
def api_start_practice_session(set_id: int, data: dict | None = None):
    payload = data or {}
    try:
        sess = db.start_or_resume_practice_session(
            set_id=set_id,
            force_new=bool(payload.get("force_new", False)),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if sess is None:
        raise HTTPException(status_code=404, detail="题集不存在")
    return {"session": sess}


@app.put("/api/practice-sets/sessions/{session_id}/answer")
def api_record_practice_answer(session_id: int, data: dict):
    try:
        res = db.record_practice_answer(
            session_id=session_id,
            file_path=data.get("file_path", ""),
            result=data.get("result", ""),
            used_hint=bool(data.get("used_hint", False)),
            duration_sec=data.get("duration_sec") if "duration_sec" in data else None,
            mastery_override=data.get("mastery_override"),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return res


@app.put("/api/practice-sets/sessions/{session_id}/duration")
def api_update_practice_duration(session_id: int, data: dict):
    sess = db.update_session_duration(
        session_id=session_id,
        duration_sec=int(data.get("duration_sec", 0) or 0),
    )
    if sess is None:
        raise HTTPException(status_code=404, detail="训练会话不存在")
    return {"session": sess}


@app.put("/api/practice-sets/sessions/{session_id}/finish")
def api_finish_practice_session(session_id: int, data: dict | None = None):
    payload = data or {}
    res = db.finish_practice_session(
        session_id=session_id,
        duration_sec=payload.get("duration_sec") if "duration_sec" in payload else None,
    )
    if res is None:
        raise HTTPException(status_code=404, detail="训练会话不存在")
    return res


@app.post("/api/practice-sets/{set_id}/retry-wrong")
def api_retry_wrong_practice_set(set_id: int, data: dict):
    session_id = data.get("session_id")
    if session_id is None:
        raise HTTPException(status_code=400, detail="session_id 不能为空")
    try:
        pset = db.create_retry_set_from_session(
            set_id=set_id,
            session_id=int(session_id),
            name=data.get("name"),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"set": pset}


# ============== 错题与知识库会话绑定 ==============


@app.get("/api/problem-kb-sessions")
def api_list_problem_kb_sessions(file_path: str = Query(...)):
    return {"sessions": db.list_problem_kb_sessions(file_path)}


@app.post("/api/problem-kb-sessions")
def api_bind_problem_kb_session(data: dict):
    try:
        binding = db.bind_problem_kb_session(
            file_path=data.get("file_path", ""),
            thread_id=data.get("thread_id", ""),
            title=data.get("title", ""),
        )
        return {"binding": binding}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.delete("/api/problem-kb-sessions")
def api_unbind_problem_kb_session(
    file_path: str = Query(...),
    thread_id: str = Query(...),
):
    removed = db.unbind_problem_kb_session(file_path, thread_id)
    return {"status": "ok", "removed": removed}


# ============== 作业卷批改（初中老师多图联合批改） ==============

_HW_ALLOWED_EXTS = ("png", "jpg", "jpeg", "webp")
_HW_EXT_TO_MIME = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
}
_HW_MAX_PAGES = 20
_HW_MAX_IMAGE_BYTES = 15 * 1024 * 1024
_HW_MAX_IMAGE_DIM = 10000
_HW_PAPER_LOCKS: weakref.WeakValueDictionary[tuple[str, int], asyncio.Lock] = weakref.WeakValueDictionary()


def _get_homework_paper_lock(paper_id: int) -> asyncio.Lock:
    key = (os.path.normcase(os.path.abspath(db.get_current_db_path())), int(paper_id))
    lock = _HW_PAPER_LOCKS.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _HW_PAPER_LOCKS[key] = lock
    return lock


def _sanitize_hw_segment(text: str, fallback: str = "paper") -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", str(text or "").strip())
    cleaned = re.sub(r"_+", "_", cleaned).strip(" ._")
    return (cleaned[:36] or fallback)


def _detect_image_format_and_size(img_bytes: bytes) -> tuple[str, int, int]:
    """纯 Python 校验 PNG/JPEG/WebP magic bytes 并解析宽高（无需 Pillow）。"""
    n = len(img_bytes)
    if n < 12:
        raise ValueError("图片内容过短或已损坏")

    # PNG: 8-byte signature + IHDR chunk (width, height at offset 16..24)
    if img_bytes[:8] == b"\x89PNG\r\n\x1a\n":
        if n < 24 or img_bytes[12:16] != b"IHDR":
            raise ValueError("PNG 图片头已损坏")
        w, h = struct.unpack(">II", img_bytes[16:24])
        if w <= 0 or h <= 0 or w > _HW_MAX_IMAGE_DIM or h > _HW_MAX_IMAGE_DIM:
            raise ValueError(f"图片尺寸超出限制（{w}×{h}，最大 {_HW_MAX_IMAGE_DIM}px）")
        return "png", w, h

    # JPEG: SOI + scan segments to SOF0/1/2/3/5/6/7/9/10/11/13/14/15
    if img_bytes[:3] == b"\xff\xd8\xff":
        i = 2
        sof_markers = {
            0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
            0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF,
        }
        while i + 4 <= n:
            if img_bytes[i] != 0xFF:
                i += 1
                continue
            while i < n and img_bytes[i] == 0xFF:
                i += 1
            if i >= n:
                break
            marker = img_bytes[i]
            i += 1
            if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                continue
            if i + 2 > n:
                break
            seg_len = struct.unpack(">H", img_bytes[i : i + 2])[0]
            if seg_len < 2 or i + seg_len > n:
                break
            if marker in sof_markers:
                if i + 7 > n:
                    raise ValueError("JPEG 图片头已损坏")
                h, w = struct.unpack(">HH", img_bytes[i + 3 : i + 7])
                if w <= 0 or h <= 0 or w > _HW_MAX_IMAGE_DIM or h > _HW_MAX_IMAGE_DIM:
                    raise ValueError(f"图片尺寸超出限制（{w}×{h}，最大 {_HW_MAX_IMAGE_DIM}px）")
                return "jpg", w, h
            i += seg_len
        raise ValueError("无法识别 JPEG 图片尺寸，可能文件已损坏")

    # WebP: RIFF....WEBP + VP8 / VP8L / VP8X
    if n >= 30 and img_bytes[:4] == b"RIFF" and img_bytes[8:12] == b"WEBP":
        chunk = img_bytes[12:16]
        if chunk == b"VP8X" and n >= 30:
            w = 1 + int.from_bytes(img_bytes[24:27], "little")
            h = 1 + int.from_bytes(img_bytes[27:30], "little")
        elif chunk == b"VP8L" and n >= 25 and img_bytes[20] == 0x2F:
            bits = struct.unpack("<I", img_bytes[21:25])[0]
            w = (bits & 0x3FFF) + 1
            h = ((bits >> 14) & 0x3FFF) + 1
        elif chunk == b"VP8 " and n >= 30 and img_bytes[23:26] == b"\x9d\x01\x2a":
            w = struct.unpack("<H", img_bytes[26:28])[0] & 0x3FFF
            h = struct.unpack("<H", img_bytes[28:30])[0] & 0x3FFF
        else:
            raise ValueError("不支持或已损坏的 WebP 图片")
        if w <= 0 or h <= 0 or w > _HW_MAX_IMAGE_DIM or h > _HW_MAX_IMAGE_DIM:
            raise ValueError(f"图片尺寸超出限制（{w}×{h}，最大 {_HW_MAX_IMAGE_DIM}px）")
        return "webp", w, h

    raise ValueError("不支持的图片格式，请上传有效的 PNG / JPG / WebP 图片")


def _decode_data_url_image(data_url: str, default_ext: str = "png") -> tuple[bytes, str]:
    raw = str(data_url or "").strip()
    if not raw:
        raise ValueError("图片数据为空")
    m = re.match(r"^data:image/([a-zA-Z0-9+.-]+);base64,(.+)$", raw, flags=re.DOTALL)
    if m:
        b64_part = m.group(2)
    else:
        b64_part = raw
    compact_b64 = re.sub(r"\s+", "", b64_part)
    # 预先估算解码后大小，避免超大载荷占用内存
    if len(compact_b64) > ((_HW_MAX_IMAGE_BYTES * 4) // 3) + 16:
        raise ValueError(f"单张图片超过大小限制（最大 {_HW_MAX_IMAGE_BYTES // (1024 * 1024)} MB）")
    try:
        img_bytes = base64.b64decode(compact_b64, validate=True)
    except Exception as e:
        raise ValueError(f"图片 Base64 编码无效：{e}")
    if not img_bytes:
        raise ValueError("图片内容为空")
    if len(img_bytes) > _HW_MAX_IMAGE_BYTES:
        raise ValueError(f"单张图片超过大小限制（最大 {_HW_MAX_IMAGE_BYTES // (1024 * 1024)} MB）")
    real_ext, _w, _h = _detect_image_format_and_size(img_bytes)
    return img_bytes, real_ext


def _resolve_homework_file(rel_path: str) -> str | None:
    """解析作业卷图片路径：优先当前目录，找不到时兜底回查默认隔离目录与历史目录。"""
    rel = (rel_path or "").strip().replace("\\", "/")
    if not rel:
        return None
    primary_dir = db.get_effective_homework_dir()
    primary_candidate = os.path.normpath(os.path.join(primary_dir, rel))
    if not is_path_within_directory(primary_candidate, primary_dir, allow_root=False):
        raise HTTPException(status_code=403, detail="禁止访问作业卷目录外的路径")

    for root in db.get_homework_dir_candidates():
        candidate = os.path.normpath(os.path.join(root, rel))
        if is_path_within_directory(candidate, root, allow_root=False) and os.path.isfile(candidate):
            return candidate
    return None


def _migrate_homework_papers_to_dir(src_roots: list[str], dst_root: str) -> int:
    """将已保存的作业卷文件夹从旧目录安全复制到新目录（兼容跨盘符，不删源避免数据丢失）。"""
    folders = db.list_homework_paper_folders()
    if not folders or not src_roots:
        return 0
    os.makedirs(dst_root, exist_ok=True)
    migrated = 0
    for folder_rel in folders:
        rel_clean = folder_rel.replace("\\", "/")
        dst_abs = os.path.normpath(os.path.join(dst_root, rel_clean))
        if not is_path_within_directory(dst_abs, dst_root, allow_root=False):
            continue
        if os.path.isdir(dst_abs) and any(os.scandir(dst_abs)):
            continue
        for src_root in src_roots:
            src_abs = os.path.normpath(os.path.join(src_root, rel_clean))
            if not is_path_within_directory(src_abs, src_root, allow_root=False):
                continue
            if os.path.isdir(src_abs):
                os.makedirs(os.path.dirname(dst_abs), exist_ok=True)
                shutil.copytree(src_abs, dst_abs, dirs_exist_ok=True)
                migrated += 1
                break
    return migrated


@app.get("/api/homework-image")
def get_homework_image(path: str = Query(..., description="作业卷图片相对路径")):
    full_path = _resolve_homework_file(path)
    check_name = full_path or (path or "").strip()
    ext = os.path.splitext(check_name)[1].lstrip(".").lower()
    if ext not in _HW_EXT_TO_MIME:
        raise HTTPException(status_code=403, detail="仅允许访问 PNG / JPG / WebP 图片文件")
    if not full_path:
        logger.warning(
            f"[homework-image] 未找到图片 rel={path!r}, candidates={db.get_homework_dir_candidates()}"
        )
        raise HTTPException(status_code=404, detail="作业卷图片不存在")
    return FileResponse(full_path, media_type=_HW_EXT_TO_MIME[ext])


@app.get("/api/homework/papers")
def api_list_homework_papers(subject: str = "", q: str = ""):
    return {"papers": db.list_homework_papers(subject=subject, query=q)}


@app.get("/api/homework/analytics")
def api_homework_analytics(subject: str = ""):
    return db.get_homework_analytics(subject=subject)


def _save_homework_pages_sync(
    pages_input: list,
    folder_abs: str,
    folder_rel: str,
) -> tuple[list[dict], list[dict]]:
    os.makedirs(folder_abs, exist_ok=True)
    saved_pages_db: list[dict] = []
    page_files_for_ai: list[dict] = []
    for idx, item in enumerate(pages_input, start=1):
        data_url = item.get("data_url") if isinstance(item, dict) else ""
        orig_name = item.get("file_name") if isinstance(item, dict) else f"page_{idx:02d}.png"
        img_bytes, ext = _decode_data_url_image(str(data_url or ""), "png")
        fname = f"page_{idx:02d}.{ext}"
        abs_path = os.path.join(folder_abs, fname)
        with open(abs_path, "wb") as f:
            f.write(img_bytes)
        rel_path = f"{folder_rel}/{fname}"
        saved_pages_db.append(
            {
                "page_index": idx,
                "file_path": rel_path,
                "file_name": orig_name or fname,
            }
        )
        page_files_for_ai.append({"page_index": idx, "abs_path": abs_path})
    return saved_pages_db, page_files_for_ai


@app.post("/api/homework/papers")
async def api_create_and_grade_homework(data: dict):
    subject = str(data.get("subject") or "").strip()
    if not subject:
        raise HTTPException(status_code=400, detail="请先选择作业卷所属科目")
    title = (data.get("title") or "").strip() or f"{subject}作业卷 · {datetime.now().strftime('%m-%d')}"
    grading_reference = str(data.get("grading_reference") or "").strip()
    if len(grading_reference) > db.HOMEWORK_REFERENCE_MAX_CHARS:
        raise HTTPException(
            status_code=400,
            detail=f"参考答案/评分细则最多支持 {db.HOMEWORK_REFERENCE_MAX_CHARS} 字，请精简后重试",
        )
    pages_input = data.get("pages") or []
    if not isinstance(pages_input, list) or len(pages_input) == 0:
        raise HTTPException(status_code=400, detail="请至少上传或粘贴 1 张作业卷图片")
    if len(pages_input) > _HW_MAX_PAGES:
        raise HTTPException(status_code=400, detail=f"单份作业卷最多支持 {_HW_MAX_PAGES} 页图片")

    hw_dir = db.get_effective_homework_dir()
    os.makedirs(hw_dir, exist_ok=True)

    # 先创建主记录获取 paper_id，便于整卷目录命名唯一且按科目分层
    paper = db.create_homework_paper(
        title=title,
        subject=subject,
        grading_reference=grading_reference,
    )
    paper_id = paper["id"]
    safe_subj = _sanitize_hw_segment(subject, "数学")
    safe_title = _sanitize_hw_segment(title, f"paper_{paper_id}")
    folder_name = f"{datetime.now().strftime('%Y%m%d')}_{paper_id}_{safe_title}"
    folder_rel = f"{safe_subj}/{folder_name}"
    folder_abs = os.path.join(hw_dir, safe_subj, folder_name)

    try:
        saved_pages_db, page_files_for_ai = await asyncio.to_thread(
            _save_homework_pages_sync, pages_input, folder_abs, folder_rel
        )
        db.update_homework_paper_pages_and_folder(paper_id, folder_rel, saved_pages_db)
    except ValueError as e:
        try:
            db.delete_homework_paper(paper_id)
        except Exception:
            pass
        shutil.rmtree(folder_abs, ignore_errors=True)
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"[homework] 保存作业卷图片失败 paper_id={paper_id}：{e}", exc_info=True)
        try:
            db.delete_homework_paper(paper_id)
        except Exception:
            pass
        shutil.rmtree(folder_abs, ignore_errors=True)
        raise HTTPException(status_code=500, detail="保存作业卷图片失败，请检查磁盘空间与目录权限")

    lock = _get_homework_paper_lock(paper_id)
    async with lock:
        try:
            result = await grade_homework_pages(
                page_files_for_ai,
                subject=subject,
                grading_reference=grading_reference,
            )
            detail = db.save_homework_grading_result(
                paper_id=paper_id,
                questions=result["questions"],
                teacher_comment=result["teacher_comment"],
                weak_points=result["weak_points"],
            )
            return {"paper": detail}
        except Exception as e:
            logger.error(f"[homework] AI 批改失败 paper_id={paper_id}：{e}", exc_info=True)
            safe_err = sanitize_grading_error(e)
            detail = db.mark_homework_paper_error(paper_id, safe_err)
            return {"paper": detail, "error": safe_err}


@app.get("/api/homework/papers/{paper_id}")
def api_get_homework_paper(paper_id: int):
    detail = db.get_homework_paper_detail(paper_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="作业卷不存在")
    return {"paper": detail}


@app.put("/api/homework/papers/{paper_id}")
def api_update_homework_paper(paper_id: int, data: dict):
    try:
        if "grading_reference" in data:
            detail = db.update_homework_paper_reference(
                paper_id, data.get("grading_reference") or ""
            )
        else:
            detail = db.get_homework_paper_detail(paper_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if detail is None:
        raise HTTPException(status_code=404, detail="作业卷不存在")
    return {"paper": detail}


@app.post("/api/homework/papers/{paper_id}/regrade")
async def api_regrade_homework_paper(paper_id: int):
    detail = db.get_homework_paper_detail(paper_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="作业卷不存在")
    page_files = []
    for pg in detail.get("pages") or []:
        abs_path = _resolve_homework_file(pg["file_path"])
        if not abs_path:
            raise HTTPException(status_code=404, detail=f"找不到第 {pg['page_index']} 页原图文件")
        page_files.append({"page_index": pg["page_index"], "abs_path": abs_path})

    lock = _get_homework_paper_lock(paper_id)
    if lock.locked():
        raise HTTPException(status_code=409, detail="该作业卷正在批改中，请稍候")

    async with lock:
        try:
            result = await grade_homework_pages(
                page_files,
                subject=detail["subject"],
                grading_reference=detail.get("grading_reference") or "",
            )
            updated = db.save_homework_grading_result(
                paper_id=paper_id,
                questions=result["questions"],
                teacher_comment=result["teacher_comment"],
                weak_points=result["weak_points"],
            )
            return {"paper": updated}
        except Exception as e:
            logger.error(f"[homework] 重新批改失败 paper_id={paper_id}：{e}", exc_info=True)
            safe_err = sanitize_grading_error(e)
            updated = db.mark_homework_paper_error(paper_id, safe_err)
            return {"paper": updated, "error": safe_err}


@app.put("/api/homework/papers/{paper_id}/questions/{question_id}")
def api_update_homework_question(paper_id: int, question_id: int, data: dict):
    try:
        updated = db.update_homework_question(
            paper_id=paper_id,
            question_id=question_id,
            manual_verdict=data.get("manual_verdict") if "manual_verdict" in data else None,
            teacher_note=data.get("teacher_note") if "teacher_note" in data else None,
            confirm_review=bool(data.get("confirm_review")) if "confirm_review" in data else None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if updated is None:
        raise HTTPException(status_code=404, detail="作业卷或题目不存在")
    return {"paper": updated}


@app.post("/api/homework/papers/{paper_id}/questions/{question_id}/import-mistake")
def api_import_homework_question_to_mistake(paper_id: int, question_id: int, data: dict):
    detail = db.get_homework_paper_detail(paper_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="作业卷不存在")
    target_q = next((q for q in detail.get("questions") or [] if q["id"] == question_id), None)
    if target_q is None:
        raise HTTPException(status_code=404, detail="题目不存在")

    # 幂等保护：若已导入且错题记录存在，直接返回既有结果避免重复文件与重复记录
    existing_imp = (target_q.get("imported_file_path") or "").strip()
    if existing_imp and not data.get("force") and db.has_indexed_image(existing_imp):
        return {"paper": detail, "imported_file_path": existing_imp, "already_imported": True}

    image_dir = (db.get_config_value("image_dir") or "").strip()
    if not image_dir:
        raise HTTPException(status_code=400, detail="请先在「配置&统计」中设置错题图片目录")

    subject = detail.get("subject") or "数学"
    cropped_data = (data.get("cropped_image_data") or "").strip()
    if cropped_data:
        try:
            img_bytes, ext = _decode_data_url_image(cropped_data, "png")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    else:
        pg = next((p for p in detail.get("pages") or [] if p["page_index"] == target_q["page_index"]), None)
        if not pg:
            raise HTTPException(status_code=404, detail="找不到该题对应的原卷页图")
        src_abs = _resolve_homework_file(pg["file_path"])
        if not src_abs:
            raise HTTPException(status_code=404, detail="原卷页图文件不存在")
        ext = os.path.splitext(src_abs)[1].lstrip(".").lower()
        if ext not in _HW_EXT_TO_MIME:
            raise HTTPException(status_code=400, detail="原卷图片格式不受支持")
        with open(src_abs, "rb") as f:
            img_bytes = f.read()

    safe_subj = _sanitize_hw_segment(subject, "数学")
    subj_dir = os.path.join(image_dir, safe_subj)
    os.makedirs(subj_dir, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    fname = f"hw_{paper_id}_q{question_id}_{ts}.{ext}"
    dst_abs = os.path.join(subj_dir, fname)
    with open(dst_abs, "wb") as f:
        f.write(img_bytes)

    rel_path = to_db_image_path(dst_abs, image_dir).replace("\\", "/")
    title = (data.get("title") or "").strip() or f"{detail['title']} 第{target_q['question_no']}题"
    content = (data.get("content") or target_q.get("stem_excerpt") or "").strip()
    summary = (data.get("summary") or "").strip()
    raw_tags = data.get("tags") if isinstance(data.get("tags"), list) else (target_q.get("knowledge_points") or [])
    norm_tags = _normalize_subject_tags(raw_tags, subject)

    try:
        updated = db.import_homework_question_to_mistake_atomic(
            paper_id=paper_id,
            question_id=question_id,
            file_path=dst_abs,
            rel_path=rel_path,
            title=title,
            summary=summary,
            content=content,
            tags=norm_tags,
            notes=target_q.get("teacher_note") or "",
            mastery="unfamiliar",
            practice_count=0,
            subject=subject,
            difficulty=3,
        )
    except Exception:
        try:
            if os.path.isfile(dst_abs):
                os.remove(dst_abs)
        except OSError:
            pass
        raise
    if updated is None:
        try:
            if os.path.isfile(dst_abs):
                os.remove(dst_abs)
        except OSError:
            pass
        raise HTTPException(status_code=404, detail="题目不存在")
    return {"paper": updated, "imported_file_path": rel_path}


@app.delete("/api/homework/papers/{paper_id}")
def api_delete_homework_paper(paper_id: int, delete_files: bool = False):
    deleted = db.delete_homework_paper(paper_id)
    if deleted is None:
        raise HTTPException(status_code=404, detail="作业卷不存在")
    if delete_files and deleted.get("folder_rel_path"):
        rel_folder = deleted["folder_rel_path"].replace("\\", "/")
        for root in db.get_homework_dir_candidates():
            folder_abs = os.path.normpath(os.path.join(root, rel_folder))
            if is_path_within_directory(folder_abs, root, allow_root=False) and os.path.isdir(folder_abs):
                shutil.rmtree(folder_abs, ignore_errors=True)
    return {"status": "ok"}


@app.post("/api/solution-image")
def upload_solution_image(data: dict):
    file_path = data.get("file_path", "")
    image_data = data.get("image_data", "")
    ext = (data.get("ext") or "png").lower().lstrip(".")

    if not file_path or not image_data:
        raise HTTPException(status_code=400, detail="file_path 和 image_data 不能为空")

    # 兼容数据库中的相对路径（如 物理/xxx.jpg）：按 image_dir 解析为绝对路径，
    # 避免相对路径按进程工作目录查找导致 404（与 /api/image-file 一致）
    image_dir = db.get_config_value("image_dir") or ""
    resolved_path = resolve_image_path(file_path, image_dir)
    if not resolved_path or not os.path.isfile(resolved_path):
        raise HTTPException(status_code=404, detail=f"原题图片不存在：{file_path}")

    directory = os.path.dirname(resolved_path)
    stem = Path(resolved_path).stem
    existing_indexes = []
    pattern = re.compile(rf"^{re.escape(stem)}_sol_(\d+)\.\w+$", re.IGNORECASE)
    for name in os.listdir(directory):
        match = pattern.match(name)
        if match:
            existing_indexes.append(int(match.group(1)))
    # 使用时间戳索引，避免删除后复用旧文件名导致浏览器缓存命中旧图片
    time_based_index = int(datetime.now().strftime("%Y%m%d%H%M%S%f"))
    seq_index = (max(existing_indexes) + 1) if existing_indexes else 1
    new_index = max(time_based_index, seq_index)

    filename = _generate_solution_filename(resolved_path, new_index, ext)
    save_path = os.path.join(directory, filename)
    while os.path.exists(save_path):
        new_index += 1
        filename = _generate_solution_filename(resolved_path, new_index, ext)
        save_path = os.path.join(directory, filename)
    base64_str = re.sub(r"^data:image/\w+;base64,", "", image_data.strip())

    try:
        raw = base64.b64decode(base64_str)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"无效图片数据：{exc}")

    with open(save_path, "wb") as f:
        f.write(raw)

    return {"filename": filename, "path": save_path}


@app.delete("/api/solution-image")
def delete_solution_image(path: str = Query(..., description="解答图片的绝对路径")):
    # 兼容相对路径（如 物理/xxx_sol_1.png）：按 image_dir 解析为绝对路径
    image_dir = db.get_config_value("image_dir") or ""
    resolved_path = resolve_image_path(path, image_dir)
    if not resolved_path or not os.path.isfile(resolved_path):
        # 幂等删除：文件已不存在时也返回成功，方便前端清理数据库中的历史引用
        logger.info(f"[solution-image] 文件不存在，按已删除处理：{path}")
        return {"status": "ok", "missing": True}
    os.remove(resolved_path)
    return {"status": "ok"}


# --- AI Config ---
# 所有 LLM 配置（URL / 模型名 / API Key）统一由 .env 管理，防止泄露。
# 此接口保留为只读兼容壳：GET 展示两套配置状态，PUT 不再写入数据库。


def _get_ai_config() -> dict:
    """获取 AI 配置，全部来自 .env（图片提取 + 解题分析两套）"""
    image_cfg = AiConfig.for_image_analysis()
    problem_cfg = AiConfig.for_problem_analysis()
    return {
        "image_analysis": {
            "api_url": image_cfg.api_url,
            "model": image_cfg.model,
            "has_api_key": bool(image_cfg.api_key),
        },
        "problem": {
            "api_url": problem_cfg.api_url,
            "model": problem_cfg.model,
            "has_api_key": bool(problem_cfg.api_key),
        },
    }


@app.get("/api/ai-config")
def get_ai_config():
    cfg = _get_ai_config()
    # 不返回完整的 api_key，只返回是否已设置
    return cfg


@app.put("/api/ai-config")
def update_ai_config(data: dict):
    # 配置页面保持不变；LLM 配置仅由 .env 管理，写请求不再落库
    logger.warning(
        "[ai-config] 写接口已废弃：LLM 配置仅由 .env 管理，本次修改请求已忽略"
    )
    return get_ai_config()


# --- 找相似题 ---

# LLM 精排最多只吃前 15 个本地候选（控制 prompt 规模与耗时）
_SMART_RERANK_CAP = 15
# 文本查询的最短长度（汉字/字符）；允许题目片段查询，靠 containment
# （查询覆盖率）召回包含该片段的题目；太短（<2）时连 bigram 都无法形成
_MIN_QUERY_TEXT_LEN = 2


@app.post("/api/images/find-similar")
async def find_similar(data: dict):
    """在题库中查找与一段题目文本（或与某道库内题）相似/相同/变体的题。

    两级检索：
      - 本地粗筛（similar.find_similar_problems）：字符 bigram + 数字/字母
        归一化 + 标签 IoU + 学科加分，毫秒级返回 Top K；
      - 可选智能精排（smart=true）：把候选的 title+summary+tags 交给文本
        LLM，让它挑出真正相关并给出理由；失败时自动降级为本地结果。

    body:
        text: 粘贴的题目文字（与 file_path 二选一，至少提供其一）
        file_path: 库内题路径（找这道题的相似题，自动排除自身）
        smart: 是否启用 LLM 精排（默认 false）
        top_k: 本地候选数上限 1~50（默认 15）

    returns:
        {"mode": "fast"|"smart"|"fast_degraded", "query_text": str,
         "results": [{...题目字段, score, match_kind, reason?}, ...]}
    """
    text = (data.get("text") or "").strip()
    file_path = (data.get("file_path") or "").strip()
    smart = bool(data.get("smart"))
    top_k = data.get("top_k")
    try:
        top_k = max(1, min(50, int(top_k or 15)))
    except (TypeError, ValueError):
        top_k = 15

    if not text and not file_path:
        raise HTTPException(
            status_code=400,
            detail="请提供题目内容（text），或选择题库中的一道题（file_path）",
        )

    query_text = text
    query_tags = None
    query_subject = ""
    exclude_file_path = ""
    source_label = "text"

    if file_path:
        meta = db.get_image_by_path(file_path)
        if not meta:
            raise HTTPException(status_code=404, detail=f"题库中不存在：{file_path}")
        # 用数据库规范路径做排除（兼容 Windows 分隔符差异）
        exclude_file_path = meta.get("file_path") or file_path
        query_text = (
            (meta.get("content") or "").strip()
            or (meta.get("summary") or "").strip()
            or (meta.get("title") or "").strip()
        )
        query_tags = meta.get("tags") or None
        query_subject = meta.get("subject") or ""
        source_label = f"file_path={file_path}"
        logger.info(
            f"[find-similar] 库内题找相似：{exclude_file_path}, "
            f"tags={query_tags}, subject={query_subject}"
        )

    query_text = query_text[:4000]
    if len(query_text) < _MIN_QUERY_TEXT_LEN:
        raise HTTPException(
            status_code=400,
            detail=f"题目内容太短（至少 {_MIN_QUERY_TEXT_LEN} 个字符），请提供更多题干文字",
        )

    logger.info(
        f"[find-similar] 请求：source={source_label}, smart={smart}, "
        f"top_k={top_k}, query_len={len(query_text)}"
    )

    try:
        results = similar.find_similar_problems(
            query_text,
            query_tags=query_tags,
            query_subject=query_subject,
            top_k=top_k,
            exclude_file_path=exclude_file_path,
        )
    except Exception as exc:  # 粗筛不应失败；万一失败给出可读错误
        logger.exception(f"[find-similar] 本地粗筛异常：{exc}")
        raise HTTPException(status_code=500, detail=f"本地粗筛失败：{exc}")

    if not smart or not results:
        return {"mode": "fast", "query_text": query_text, "results": results}

    # ---- LLM 智能精排（失败自动降级为本地结果） ----
    ai_view = results[:_SMART_RERANK_CAP]
    tail = results[_SMART_RERANK_CAP:]
    try:
        entries = await rerank_similar_problems(query_text, ai_view)
    except (ValueError, RuntimeError) as exc:
        logger.warning(f"[find-similar] LLM 精排不可用，降级为本地结果：{exc}")
        return {"mode": "fast_degraded", "query_text": query_text, "results": results}
    except Exception as exc:
        logger.exception(f"[find-similar] LLM 精排异常，降级为本地结果：{exc}")
        return {"mode": "fast_degraded", "query_text": query_text, "results": results}

    if not entries:
        logger.warning("[find-similar] LLM 未返回有效精排条目，降级为本地结果")
        return {"mode": "fast_degraded", "query_text": query_text, "results": results}

    # AI 命中的候选按 AI 相关度顺序排前（kind/reason 以 AI 为准），
    # 未入选的本地候选接在后面（kind 保持本地判断，reason 为空）
    picked: set[int] = set()
    ordered: list[dict] = []
    for entry in entries:
        idx = entry["index"]
        if idx < 0 or idx >= len(ai_view) or idx in picked:
            continue
        picked.add(idx)
        cand = ai_view[idx]
        cand["match_kind"] = entry["kind"]
        cand["reason"] = entry["reason"]
        ordered.append(cand)
    for idx, cand in enumerate(ai_view):
        if idx not in picked:
            ordered.append(cand)
    ordered.extend(tail)

    logger.info(
        f"[find-similar] 精排完成：命中 {len(picked)} 条，本地候选 {len(results)} 条"
    )
    return {"mode": "smart", "query_text": query_text, "results": ordered}


# --- AI Analyze ---


@app.post("/api/analyze")
async def analyze(data: dict):
    """对指定图片进行 AI 分析，返回 {title, summary, tags}"""
    file_path = data.get("file_path", "")
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    # 兼容数据库中的相对路径（如 物理/xxx.jpg）：按 image_dir 解析为绝对路径，
    # 与 /api/image-file 保持一致，避免相对路径按进程工作目录查找导致 404
    image_dir = db.get_config_value("image_dir") or ""
    resolved_path = resolve_image_path(file_path, image_dir)
    if not resolved_path or not os.path.isfile(resolved_path):
        raise HTTPException(status_code=404, detail=f"图片文件不存在：{file_path}")

    # 可选：调用方提供的题目内容（非空时跳过图片提取）
    content = (data.get("content") or "").strip() or None
    # 可选：用户自定义的解题方向/知识范围提示，附加到分析 prompt
    user_prompt = (data.get("user_prompt") or "").strip() or None
    # 可选：上一次 AI 生成的解题思路，重新分析时在此基础上改进
    previous_summary = (data.get("previous_summary") or "").strip() or None
    # 禁用知识点：学生配置（data.db）+ 本次请求临时追加，合并去重后注入 Prompt
    blacklist_knowledges = _normalize_blacklist_knowledges(
        _get_blacklist_knowledges()
        + _normalize_blacklist_knowledges(data.get("blacklist_knowledges"))
    )

    image_config = AiConfig.for_image_analysis()
    problem_config = AiConfig.for_problem_analysis()

    subject = _infer_subject(resolved_path)
    logger.info(
        f'[API] 收到分析请求：{file_path} -> {resolved_path}, subject={subject}, 提供 content={"是" if content else "否"}, 提供 user_prompt={"是" if user_prompt else "否"}, 提供 previous_summary={"是" if previous_summary else "否"}, 禁用知识点={len(blacklist_knowledges)} 条'
    )

    try:
        result = await analyze_image(
            resolved_path,
            image_config=image_config,
            problem_config=problem_config,
            subject=subject,
            content=content,
            user_prompt=user_prompt,
            previous_summary=previous_summary,
            blacklist_knowledges=blacklist_knowledges,
        )
        logger.info(f'[API] 分析完成：{file_path} -> tags={result.get("tags", [])}')
        return result
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    except Exception as e:
        logger.exception(f"[API] 分析异常：{file_path}")
        raise HTTPException(status_code=500, detail=str(e))


# ============================================================================
# --- sida-agent 知识库代理（/api/agent/* → sida-agent HTTP API，见其 README 3.4） ---
#
# 前端统一走同源 /api/agent/*，本后端用 httpx 转发到配置的 sida-agent 服务。
# 优点：host/port 存在本项目配置里、改配置即时生效、不依赖上游 CORS。
# JSON 端点用普通转发；SSE 端点（chat 消息 / build 进度）用流式逐帧透传。
# ============================================================================


def _agent_unreachable_detail(base: str) -> str:
    return f"无法连接 sida-agent 知识库服务（{base}）。请确认已启动：uv run python main.py --stage serve，或在「配置」页检查服务地址。"


# sida-agent 是本机/局域网服务，必须直连，不能走系统代理：
# Windows 开了系统代理（如 Clash 127.0.0.1:7892）时，httpx 默认 trust_env=True
# 会经 urllib.getproxies() 读注册表代理，但 httpx 不解析注册表的
# ProxyOverride（127.* 等本地地址例外），导致本机回环请求也被转发给代理，
# 代理拒绝回环目标返回 502 → 前端所有 /api/agent/* 全部 502。
# llm.py 的 AI 调用早已用 trust_env=False，这里保持一致。
# （若未来 sida-agent 部署到需要代理才能到达的外网，再改为可配置。）
def _agent_http_get(url: str, **kwargs) -> httpx.Response:
    """对 sida-agent 的 GET 转发：禁用环境/系统代理。"""
    return httpx.get(url, trust_env=False, **kwargs)


def _agent_http_post(url: str, **kwargs) -> httpx.Response:
    """对 sida-agent 的 POST 转发：禁用环境/系统代理。"""
    return httpx.post(url, trust_env=False, **kwargs)


@app.get("/api/agent/health")
def agent_health():
    """连通性测试：转发到 sida-agent /health。"""
    base = _sida_agent_base_url()
    try:
        r = _agent_http_get(base + "/health", timeout=8.0)
    except httpx.HTTPError as e:
        logger.warning(f"[agent] health 连接失败：{e}")
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


def _safe_detail(r) -> object:
    """尽量把上游错误响应转成可读 detail（保留 dict 结构，供前端展示 409 预估等）。"""
    try:
        j = r.json()
        return j.get("detail", j) if isinstance(j, dict) else j
    except Exception:
        return (r.text or f"HTTP {r.status_code}")[:500]


@app.get("/api/agent/books")
def agent_books():
    base = _sida_agent_base_url()
    try:
        r = _agent_http_get(base + "/books", timeout=30.0)
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


@app.get("/api/agent/chat/sessions")
def agent_chat_sessions_list(
    limit: int | None = Query(
        None, ge=1, le=200, description="每批条数，缺省透传给上游（上游缺省=全部）"
    ),
    offset: int = Query(0, ge=0, description="起始偏移"),
):
    """会话列表代理：透传 limit/offset 到 sida-agent 的分页接口（见其 README 6.10）。

    响应原样返回（含 total/count/limit/offset/has_more），不传参数时行为与旧版一致。"""
    base = _sida_agent_base_url()
    params = {}
    if limit is not None:
        params["limit"] = limit
    if offset > 0:
        params["offset"] = offset
    try:
        r = _agent_http_get(base + "/chat/sessions", params=params, timeout=30.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


@app.post("/api/agent/chat/sessions")
async def agent_chat_sessions_create(request: Request):
    base = _sida_agent_base_url()
    try:
        body = await request.json()
    except Exception:
        body = {}
    try:
        r = _agent_http_post(base + "/chat/sessions", json=body, timeout=30.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


@app.get("/api/agent/chat/sessions/{session_id}")
def agent_chat_session_detail(session_id: str):
    base = _sida_agent_base_url()
    try:
        r = _agent_http_get(base + f"/chat/sessions/{session_id}", timeout=30.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


@app.post("/api/agent/build/estimate")
async def agent_build_estimate(request: Request):
    base = _sida_agent_base_url()
    body = await request.json()
    if not (body.get("subject") or "").strip():
        raise HTTPException(
            status_code=400, detail="必须先选择学科（subject 不能为空）"
        )
    try:
        r = _agent_http_post(base + "/build/estimate", json=body, timeout=60.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


@app.post("/api/agent/build")
async def agent_build_submit(request: Request):
    base = _sida_agent_base_url()
    body = await request.json()
    if not (body.get("subject") or "").strip():
        raise HTTPException(
            status_code=400, detail="必须先选择学科（subject 不能为空）"
        )
    try:
        r = _agent_http_post(base + "/build", json=body, timeout=60.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        # 409 等：detail 常为 dict（含 message/estimate/active_task_id），原样透传
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


@app.get("/api/agent/build/tasks")
def agent_build_tasks():
    base = _sida_agent_base_url()
    try:
        r = _agent_http_get(base + "/build/tasks", timeout=30.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


@app.get("/api/agent/build/tasks/{task_id}")
def agent_build_task_status(task_id: str):
    base = _sida_agent_base_url()
    try:
        r = _agent_http_get(base + f"/build/tasks/{task_id}", timeout=30.0)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail=_agent_unreachable_detail(base))
    if r.status_code >= 400:
        raise HTTPException(status_code=r.status_code, detail=_safe_detail(r))
    return r.json()


# ---- SSE 透传端点 ----------------------------------------------------------


@app.post("/api/agent/chat/sessions/{session_id}/messages")
async def agent_chat_message_stream(session_id: str, request: Request):
    """转发一轮对话并以 SSE 逐帧透传（token/reasoning/result/end）。"""
    base = _sida_agent_base_url()
    body = await request.json()
    body["stream"] = True  # 强制走 SSE

    async def event_stream():
        try:
            async with httpx.AsyncClient(timeout=None, trust_env=False) as client:
                async with client.stream(
                    "POST", base + f"/chat/sessions/{session_id}/messages", json=body
                ) as upstream:
                    if upstream.status_code >= 400:
                        raw = await upstream.aread()
                        err = {
                            "type": "error",
                            "detail": f"上游返回 {upstream.status_code}：{raw.decode('utf-8', 'replace')[:300]}",
                        }
                        yield "data: " + json.dumps(err, ensure_ascii=False) + "\n\n"
                        yield "event: end\ndata: {}\n\n"
                        return
                    # 用 aiter_bytes（已解压）而非 aiter_raw：避免透传 gzip 后丢失 Content-Encoding 头导致前端解不开
                    async for chunk in upstream.aiter_bytes():
                        if chunk:
                            yield chunk
        except httpx.HTTPError:
            err = {"type": "error", "detail": _agent_unreachable_detail(base)}
            yield "data: " + json.dumps(err, ensure_ascii=False) + "\n\n"
            yield "event: end\ndata: {}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/agent/build/tasks/{task_id}/events")
async def agent_build_events_stream(task_id: str, since: int = Query(0, ge=0)):
    """转发 build 进度 SSE（progress 帧 → 终态 task_status 帧）。"""
    base = _sida_agent_base_url()

    async def event_stream():
        try:
            async with httpx.AsyncClient(timeout=None, trust_env=False) as client:
                async with client.stream(
                    "GET",
                    base + f"/build/tasks/{task_id}/events",
                    params={"since": since},
                ) as upstream:
                    if upstream.status_code >= 400:
                        raw = await upstream.aread()
                        err = {
                            "type": "error",
                            "detail": f"上游返回 {upstream.status_code}：{raw.decode('utf-8', 'replace')[:300]}",
                        }
                        yield "data: " + json.dumps(err, ensure_ascii=False) + "\n\n"
                        yield "event: end\ndata: {}\n\n"
                        return
                    async for chunk in upstream.aiter_bytes():
                        if chunk:
                            yield chunk
        except httpx.HTTPError:
            # 处理上游连接错误
            err = {"type": "error", "detail": _agent_unreachable_detail(base)}
            yield "data: " + json.dumps(err, ensure_ascii=False) + "\n\n"
            yield "event: end\ndata: {}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# --- Serve frontend static files (production build from dist/) ---
# 必须在所有 API 路由之后挂载，避免覆盖 API
dist_dir = Path(__file__).parent.parent / "dist"
if dist_dir.is_dir():
    app.mount("/", StaticFiles(directory=str(dist_dir), html=True), name="frontend")
    logger.info(f"前端静态文件已挂载：{dist_dir}")
else:
    logger.warning(f"未找到前端构建目录 {dist_dir}，请先执行 npm run build")
    logger.info("开发模式下请确保 Vite dev server (npm run dev) 正在运行")

if __name__ == "__main__":
    """启动服务器"""
    import uvicorn

    parser = argparse.ArgumentParser(description="Smart Mistake Lab Server")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址，默认 127.0.0.1")
    parser.add_argument("--port", type=int, default=8765, help="监听端口，默认 8765")
    args = parser.parse_args()
    logger.info("About to call uvicorn.run()...")
    uvicorn.run(app, host=args.host, port=args.port, log_level="debug")
