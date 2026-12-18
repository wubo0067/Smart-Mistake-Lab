import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { X, Plus, Search, Loader2, Sparkles, Trash2, BookOpen, AlertCircle, RefreshCw, FolderOpen, Settings, Edit3, Check, ChevronLeft, ChevronRight, ChevronDown, Target, History, ZoomIn, ZoomOut, Maximize, Maximize2, Minimize2, RotateCcw, RotateCw, Send, Square, MessageSquare, Upload, Activity, FileText, Link2, Images, Bold, Highlighter, Eraser, Layers, Wand2, ListChecks, ArrowUp, ArrowDown, ClipboardCheck } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { canonicalTagKey, filterAndSortTags, splitHighlightSegments } from './src/utils/tagSearch.js';
import { parseSummary, normalizeMathDelimiters, isCircledStepNum } from './src/utils/summaryFormat.js';
import { rehypeKbStructure } from './src/utils/kbFormat.js';
import {
  loadDraftBasket,
  saveDraftBasket,
  toggleDraftItem,
  addDraftItems,
  removeDraftItems,
  moveDraftItem,
  buildDefaultSetName,
} from './src/utils/practiceSets.js';
import {
  stripProblemKbContext,
  buildTagAskPrompt,
  buildSelectionAskPrompt,
} from './src/utils/problemKbChat.js';
import { PracticeSetsTab, SmartPickModal } from './src/components/PracticeSetsTab.jsx';
import { FloatingKbChatWindow } from './src/components/ProblemKbChat.jsx';
import { HomeworkGradingTab } from './src/components/HomeworkGradingTab.jsx';
import {
  THEME_LIST,
  getThemeMeta,
  loadSavedTheme,
  saveTheme,
} from './src/utils/themes.js';
import {
  DEFAULT_SPLIT_RATIO,
  getDefaultDetailModalSize,
  getMaximizedDetailModalSize,
  clampDetailModalSize,
  computeResizedModalSize,
  computeSplitRatio,
  computeProportionalMetrics,
  shouldInlineHeaderNav,
  computePreviewFitScale,
  computeFloatingLeftOffset,
  clampDetailModalOffset,
  computeDraggedModalOffset,
  loadSavedDetailLayout,
  saveDetailLayout,
} from './src/utils/detailLayout.js';
import {
  SOLUTION_DEFAULT_COLOR,
  SOLUTION_HIGHLIGHT_BG,
  SOLUTION_TEXT_COLORS,
  normalizeColorHex,
  sanitizeSolutionHtml,
  solutionHtmlToPlainText,
  getInitialSolutionHtml,
  serializeSolutionPayload,
} from './src/utils/solutionRichText.js';

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ============== TOKEN 统计辅助 ==============

const TOKEN_CATEGORIES = [
  { key: 'image_analysis', label: '图片题目提取', color: '#3b82f6' },
  { key: 'problem_ai', label: '解题分析', color: '#10b981' },
];

// 大数字缩写：1234 → 1.2K，1234567 → 1.23M
function fmtTokens(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return String(v);
}

function TokenStatCard({ label, value, sub, valueColor }) {
  return (
    <div style={{
      flex: '1 1 180px', minWidth: 160, padding: '12px 14px',
      border: '1.5px solid var(--grid)', borderRadius: 10, background: 'var(--card)'
    }}>
      <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: valueColor || 'var(--ink)' }}>
        {(Number(value) || 0).toLocaleString()}
      </div>
      {sub && <div style={{ fontSize: 11, color: 'var(--ink-soft)', marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

// 当月每日消耗柱状图：每天两根柱（两类），高度按当月单日最大值归一化
function TokenDailyChart({ daily }) {
  const days = daily || [];
  const max = Math.max(1, ...days.flatMap(d => TOKEN_CATEGORIES.map(c => d[c.key]?.total || 0)));
  if (days.length === 0) {
    return <div style={{ fontSize: 13, color: 'var(--ink-soft)' }}>本月暂无调用记录</div>;
  }
  return (
    <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, minHeight: 120, minWidth: days.length * 26 }}>
        {days.map((d) => {
          const dayTotal = TOKEN_CATEGORIES.reduce((s, c) => s + (d[c.key]?.total || 0), 0);
          return (
            <div key={d.date} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 22 }}
              title={`${d.date}　总计 ${dayTotal.toLocaleString()}` + TOKEN_CATEGORIES.map(c => `　${c.label} ${(d[c.key]?.total || 0).toLocaleString()}（缓存命中 ${(d[c.key]?.cached || 0).toLocaleString()}）`).join('')}>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 90 }}>
                {TOKEN_CATEGORIES.map((c) => {
                  const v = d[c.key]?.total || 0;
                  const h = v > 0 ? Math.max(3, Math.round((v / max) * 88)) : 0;
                  return (
                    <div key={c.key} style={{
                      width: 8, height: h, background: c.color, borderRadius: 2,
                      opacity: v > 0 ? 0.9 : 0.15, minHeight: 2
                    }} />
                  );
                })}
              </div>
              <div style={{ fontSize: 10, color: 'var(--ink-soft)', marginTop: 2 }}>{d.day}</div>
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: 14, marginTop: 8 }}>
        {TOKEN_CATEGORIES.map((c) => (
          <span key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--ink-soft)' }}>
            <span style={{ width: 10, height: 10, background: c.color, borderRadius: 2, display: 'inline-block' }} />
            {c.label}
          </span>
        ))}
      </div>
    </div>
  );
}

// AI 解题禁用知识点输入上限（与后端 llm.MAX_BLACKLIST_ITEMS / MAX_BLACKLIST_ITEM_CHARS 保持一致）
const BLACKLIST_MAX_ITEMS = 50;
const BLACKLIST_MAX_ITEM_CHARS = 30;

// ============== API HELPERS ==============

// 当前学生 id：存 localStorage，所有请求经 X-Student-Id 头带给后端
const STUDENT_LS_KEY = 'mnb_student_id';
function getStudentId() {
  try { return localStorage.getItem(STUDENT_LS_KEY) || ''; } catch (e) { return ''; }
}
function setStudentId(id) {
  try {
    if (id == null || id === '') localStorage.removeItem(STUDENT_LS_KEY);
    else localStorage.setItem(STUDENT_LS_KEY, String(id));
  } catch (e) { /* ignore */ }
}
function withStudentHeader(options = {}) {
  const headers = { ...(options.headers || {}) };
  const sid = getStudentId();
  if (sid) headers['X-Student-Id'] = sid;
  return { ...options, headers };
}

async function apiFetch(url, options = {}) {
  options = withStudentHeader(options);
  const method = options.method || 'GET';
  console.log(`[API] ${method} ${url}`, options.body ? JSON.parse(options.body) : '');
  const r = await fetch(url, options);
  console.log(`[API] ${method} ${url} → ${r.status} ${r.statusText}`);
  if (!r.ok) {
    const errBody = await r.text().catch(() => '(无法读取响应体)');
    console.error(`[API] ${method} ${url} 错误响应:`, errBody);
    let detail = `HTTP ${r.status}`;
    try { const j = JSON.parse(errBody); detail = j.detail || j.message || detail; } catch (e) { /* ignore */ }
    throw new Error(detail);
  }
  return r;
}

const API = {
  async getStudents() {
    return (await apiFetch('/api/students')).json();
  },
  async createStudent(name) {
    return (await apiFetch('/api/students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    })).json();
  },
  async renameStudent(id, name) {
    return (await apiFetch(`/api/students/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    })).json();
  },
  async deleteStudent(id) {
    return (await apiFetch(`/api/students/${id}`, { method: 'DELETE' })).json();
  },
  async getConfig() {
    return (await apiFetch('/api/config')).json();
  },
  async saveImageDir(dir) {
    return (await apiFetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_dir: dir })
    })).json();
  },
  async saveConfig(config) {
    return (await apiFetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config)
    })).json();
  },
  async getTokenStats(scope = 'student') {
    return (await apiFetch(`/api/token-stats?scope=${scope}`)).json();
  },
  async scan() {
    return (await apiFetch('/api/scan')).json();
  },
  async indexImage(filePath, title, summary, content, tags, notes, mastery, practiceCount, lastPracticedAt, difficulty) {
    return (await apiFetch('/api/images/index', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_path: filePath, title, summary, content, tags, notes, mastery, practice_count: practiceCount, last_practiced_at: lastPracticedAt, difficulty })
    })).json();
  },
  async updateImage(filePath, title, summary, content, tags, notes, mastery, practiceCount, lastPracticedAt, solution, difficulty, source) {
    return (await apiFetch('/api/images/update', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_path: filePath, title, summary, content, tags, notes, mastery, practice_count: practiceCount, last_practiced_at: lastPracticedAt, solution, difficulty, source })
    })).json();
  },
  async deleteImage(filePath) {
    return (await apiFetch(`/api/images/delete?file_path=${encodeURIComponent(filePath)}`, { method: 'DELETE' })).json();
  },
  async purgeImage(filePath) {
    return (await apiFetch(`/api/images/purge?file_path=${encodeURIComponent(filePath)}`, { method: 'DELETE' })).json();
  },
  async getAllImages(params = {}) {
    const qs = new URLSearchParams();
    if (params.query) qs.set('query', params.query);
    if (params.subject) qs.set('subject', params.subject);
    if (params.mastery) qs.set('mastery', params.mastery);
    if (params.dateEnabled) qs.set('date_enabled', '1');
    if (params.startDate) qs.set('start_date', params.startDate);
    if (params.endDate) qs.set('end_date', params.endDate);
    const qsStr = qs.toString();
    const url = '/api/images/all' + (qsStr ? '?' + qsStr : '');
    return (await apiFetch(url)).json();
  },
  async getFocusImages(subject) {
    const url = subject ? `/api/images/focus?subject=${encodeURIComponent(subject)}` : '/api/images/focus';
    return (await apiFetch(url)).json();
  },
  async toggleFocusPractice(filePath, enabled) {
    return (await apiFetch('/api/images/focus', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_path: filePath, enabled })
    })).json();
  },
  async getFocusReminders(items) {
    return (await apiFetch('/api/images/focus/reminders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    })).json();
  },
  async getTimeline(offset) {
    return (await apiFetch(`/api/timeline?offset=${offset}`)).json();
  },
  async findSimilar(payload) {
    return (await apiFetch('/api/images/find-similar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })).json();
  },
  async getKnowledgePoints(subject) {
    return (await apiFetch(`/api/knowledge-points?subject=${encodeURIComponent(subject)}`)).json();
  },
  async mergeTags(subject, sourceTags, targetTag) {
    return (await apiFetch('/api/tags/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject, source_tags: sourceTags, target_tag: targetTag })
    })).json();
  },
  imageUrl(filePath) {
    const sid = getStudentId();
    const sidQ = sid ? `&sid=${encodeURIComponent(sid)}` : '';
    return `/api/image-file?path=${encodeURIComponent(filePath)}${sidQ}`;
  },
  // --- 题集（组题与多轮训练）API ---
  async listPracticeSets(params = {}) {
    const qs = new URLSearchParams();
    if (params.subject) qs.set('subject', params.subject);
    if (params.q) qs.set('q', params.q);
    if (params.status) qs.set('status', params.status);
    if (params.includeArchived) qs.set('include_archived', '1');
    const qsStr = qs.toString();
    return (await apiFetch('/api/practice-sets' + (qsStr ? `?${qsStr}` : ''))).json();
  },
  async createPracticeSet(payload) {
    return (await apiFetch('/api/practice-sets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })).json();
  },
  async getPracticeSet(setId) {
    return (await apiFetch(`/api/practice-sets/${encodeURIComponent(setId)}`)).json();
  },
  async updatePracticeSet(setId, payload) {
    return (await apiFetch(`/api/practice-sets/${encodeURIComponent(setId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })).json();
  },
  async addPracticeSetItems(setId, filePaths) {
    return (await apiFetch(`/api/practice-sets/${encodeURIComponent(setId)}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_paths: filePaths }),
    })).json();
  },
  async removePracticeSetItem(setId, filePath) {
    return (await apiFetch(
      `/api/practice-sets/${encodeURIComponent(setId)}/items?file_path=${encodeURIComponent(filePath)}`,
      { method: 'DELETE' }
    )).json();
  },
  async cleanupMissingSetItems(setId) {
    return (await apiFetch(
      `/api/practice-sets/${encodeURIComponent(setId)}/items?cleanup_missing=true`,
      { method: 'DELETE' }
    )).json();
  },
  async deletePracticeSet(setId) {
    return (await apiFetch(`/api/practice-sets/${encodeURIComponent(setId)}`, {
      method: 'DELETE',
    })).json();
  },
  async startPracticeSession(setId, forceNew = false) {
    return (await apiFetch(`/api/practice-sets/${encodeURIComponent(setId)}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force_new: Boolean(forceNew) }),
    })).json();
  },
  async recordPracticeAnswer(sessionId, payload) {
    return (await apiFetch(`/api/practice-sets/sessions/${encodeURIComponent(sessionId)}/answer`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })).json();
  },
  async updatePracticeDuration(sessionId, durationSec) {
    return (await apiFetch(`/api/practice-sets/sessions/${encodeURIComponent(sessionId)}/duration`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ duration_sec: durationSec }),
    })).json();
  },
  async finishPracticeSession(sessionId, durationSec) {
    return (await apiFetch(`/api/practice-sets/sessions/${encodeURIComponent(sessionId)}/finish`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(durationSec != null ? { duration_sec: durationSec } : {}),
    })).json();
  },
  async retryWrongPracticeSet(setId, sessionId, name) {
    return (await apiFetch(`/api/practice-sets/${encodeURIComponent(setId)}/retry-wrong`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(name ? { session_id: sessionId, name } : { session_id: sessionId }),
    })).json();
  },
  // --- 错题与知识库会话绑定 API ---
  async listProblemKbSessions(filePath) {
    return (await apiFetch(`/api/problem-kb-sessions?file_path=${encodeURIComponent(filePath)}`)).json();
  },
  async bindProblemKbSession(filePath, threadId, title = '') {
    return (await apiFetch('/api/problem-kb-sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_path: filePath, thread_id: threadId, title }),
    })).json();
  },
  async unbindProblemKbSession(filePath, threadId) {
    return (await apiFetch(
      `/api/problem-kb-sessions?file_path=${encodeURIComponent(filePath)}&thread_id=${encodeURIComponent(threadId)}`,
      { method: 'DELETE' }
    )).json();
  },
  // --- 作业卷批改（初中老师多图联合批改）API ---
  homeworkImageUrl(relPath) {
    const sid = getStudentId();
    const sidQ = sid ? `&sid=${encodeURIComponent(sid)}` : '';
    return `/api/homework-image?path=${encodeURIComponent(relPath)}${sidQ}`;
  },
  async listHomeworkPapers(params = {}) {
    const qs = new URLSearchParams();
    if (params.subject) qs.set('subject', params.subject);
    if (params.q) qs.set('q', params.q);
    const qsStr = qs.toString();
    return (await apiFetch('/api/homework/papers' + (qsStr ? `?${qsStr}` : ''))).json();
  },
  async getHomeworkAnalytics(subject = '') {
    const qs = subject ? `?subject=${encodeURIComponent(subject)}` : '';
    return (await apiFetch(`/api/homework/analytics${qs}`)).json();
  },
  async createAndGradeHomework(payload) {
    return (await apiFetch('/api/homework/papers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })).json();
  },
  async getHomeworkPaper(paperId) {
    return (await apiFetch(`/api/homework/papers/${encodeURIComponent(paperId)}`)).json();
  },
  async updateHomeworkPaper(paperId, payload) {
    return (await apiFetch(`/api/homework/papers/${encodeURIComponent(paperId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })).json();
  },
  async regradeHomeworkPaper(paperId) {
    return (await apiFetch(`/api/homework/papers/${encodeURIComponent(paperId)}/regrade`, {
      method: 'POST',
    })).json();
  },
  async updateHomeworkQuestion(paperId, questionId, payload) {
    return (await apiFetch(
      `/api/homework/papers/${encodeURIComponent(paperId)}/questions/${encodeURIComponent(questionId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    )).json();
  },
  async importHomeworkQuestionToMistake(paperId, questionId, payload) {
    return (await apiFetch(
      `/api/homework/papers/${encodeURIComponent(paperId)}/questions/${encodeURIComponent(questionId)}/import-mistake`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    )).json();
  },
  async deleteHomeworkPaper(paperId, deleteFiles = false) {
    return (await apiFetch(
      `/api/homework/papers/${encodeURIComponent(paperId)}?delete_files=${deleteFiles ? 'true' : 'false'}`,
      { method: 'DELETE' }
    )).json();
  },
};

// ============== 本机文件系统 API（仅用于「选择文件」控件） ==============
// 浏览器出于安全限制拿不到所选文件的绝对路径，因此改为让后端列本机目录，
// 用户逐级点选后再把绝对路径回填到表单（sida-agent 需要的是服务端可读路径）。

const FsAPI = {
  async roots() { return (await apiFetch('/api/fs/roots')).json(); },
  async list(path) {
    const q = path ? `?path=${encodeURIComponent(path)}` : '';
    return (await apiFetch(`/api/fs/list${q}`)).json();
  },
};

function formatFileSize(bytes) {
  if (typeof bytes !== 'number' || !isFinite(bytes)) return '';
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

// ============== sida-agent 知识库 API（经本后端 /api/agent/* 代理） ==============

const AgentAPI = {
  async health() { return (await apiFetch('/api/agent/health')).json(); },
  async books() { return (await apiFetch('/api/agent/books')).json(); },
  async listSessions(limit, offset = 0) {
    // 不传 limit 时保持旧行为（上游缺省=全部）；传则走上游 SQL 层分页（README 6.10）
    const qs = limit ? `?limit=${limit}&offset=${offset}` : '';
    return (await apiFetch(`/api/agent/chat/sessions${qs}`)).json();
  },
  async createSession(sessionId) {
    return (await apiFetch('/api/agent/chat/sessions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sessionId ? { session_id: sessionId } : {})
    })).json();
  },
  async getSession(id) { return (await apiFetch(`/api/agent/chat/sessions/${encodeURIComponent(id)}`)).json(); },
  async buildEstimate(payload) {
    return (await apiFetch('/api/agent/build/estimate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })).json();
  },
  // 提交建库：409 等错误带出结构化 detail（message / estimate / active_task_id）
  async buildSubmit(payload) {
    const r = await apiFetch('/api/agent/build', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return r.json();
  },
  async buildTasks() { return (await apiFetch('/api/agent/build/tasks')).json(); },
  async buildTask(id) { return (await apiFetch(`/api/agent/build/tasks/${encodeURIComponent(id)}`)).json(); },
  buildEventsUrl(id, since = 0) {
    return `/api/agent/build/tasks/${encodeURIComponent(id)}/events?since=${since}`;
  }
};

// 从 apiFetch 抛错的响应里取结构化 detail 的辅助：apiFetch 只把 detail 转成 Error.message，
// 409 的 dict detail 会被 JSON.stringify 丢信息，因此 build 提交单独走这个函数。
async function agentBuildSubmitRaw(payload) {
  const r = await fetch('/api/agent/build', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  let body = null;
  try { body = await r.json(); } catch (e) { /* ignore */ }
  return { ok: r.ok, status: r.status, body };
}

// 手工解析 SSE 流（EventSource 不支持 POST）。逐帧回调 onEvent，收到 event: end 或流关闭即返回。
// 帧格式：`data: <json>\n\n` 若干 + 收尾 `event: end\ndata: {}\n\n`。
async function readSSEStream(response, onEvent, signal) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      // 按空行切帧（SSE 帧以 \n\n 分隔）
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let eventName = 'message';
        const dataLines = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
        }
        if (eventName === 'end') return;
        if (dataLines.length === 0) continue;
        const dataStr = dataLines.join('\n');
        if (!dataStr) continue;
        let evt;
        try { evt = JSON.parse(dataStr); } catch (e) { continue; }
        onEvent(evt);
        if (signal && signal.aborted) return;
      }
    }
  } finally {
    try { reader.releaseLock(); } catch (e) { /* ignore */ }
  }
}

// ============== 学生切换器（下拉菜单） ==============

// 按学生 id/名字哈希取一个稳定的头像底色
const STUDENT_AVATAR_COLORS = ['#4C9A8E', '#C74B4B', '#B98A2F', '#5B7FB9', '#9A6FB5', '#B58A5B', '#3E7E8E', '#B05574'];
function studentAvatarColor(s) {
  const key = String(s && (s.id != null ? s.id : s.name) || '');
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return STUDENT_AVATAR_COLORS[h % STUDENT_AVATAR_COLORS.length];
}

function StudentSwitcher({ students, currentStudentId, onSwitch, onManage }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  // 点击外部 / Esc 关闭下拉
  useEffect(() => {
    if (!open) return;
    function onDocDown(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = students.find((s) => s.id === currentStudentId) || students[0];
  if (!current) return null;

  return (
    <div className={'student-switch' + (open ? ' open' : '')} ref={wrapRef}>
      <button type="button" className="student-switch-trigger"
        title="切换学生，错题库/重点练/统计均按学生隔离"
        aria-haspopup="listbox" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>
        <span className="student-avatar" style={{ background: studentAvatarColor(current) }}>
          {(current.name || '?').trim().charAt(0)}
        </span>
        <span className="student-switch-name">{current.name}</span>
        <ChevronDown size={14} className="student-switch-chevron" />
      </button>
      {open && (
        <div className="student-switch-menu" role="listbox">
          <div className="student-switch-menu-title">切换学生</div>
          {students.map((s) => {
            const active = s.id === currentStudentId;
            return (
              <button key={s.id} type="button" role="option" aria-selected={active}
                className={'student-switch-item' + (active ? ' active' : '')}
                onClick={() => { setOpen(false); if (!active) onSwitch(s.id); }}>
                <span className="student-avatar sm" style={{ background: studentAvatarColor(s) }}>
                  {(s.name || '?').trim().charAt(0)}
                </span>
                <span className="student-switch-item-name">{s.name}</span>
                {active && <Check size={14} className="student-switch-item-check" />}
              </button>
            );
          })}
          <div className="student-switch-menu-divider" />
          <button type="button" className="student-switch-manage"
            onClick={() => { setOpen(false); onManage(); }}>
            <Settings size={13} /> 管理学生（添加 / 重命名 / 删除）
          </button>
        </div>
      )}
    </div>
  );
}

// ============== 主题调色盘切换器（与学生切换器同材质胶囊） ==============

function ThemeSwitcher({ theme, onSelect }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    function onDocDown(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    function onKey(e) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = getThemeMeta(theme);

  return (
    <div className={'theme-switch' + (open ? ' open' : '')} ref={wrapRef}>
      <button
        type="button"
        className="theme-switch-trigger"
        title="切换界面配色主题"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="theme-swatch-badge" aria-hidden="true">
          <span className="theme-swatch-dot primary" style={{ background: current.swatches[0] }} />
          <span className="theme-swatch-dot secondary" style={{ background: current.swatches[1] }} />
        </span>
        <span className="theme-switch-name">{current.name}</span>
        <ChevronDown size={14} className="theme-switch-chevron" />
      </button>
      {open && (
        <div className="theme-switch-menu" role="listbox" aria-label="界面主题选择">
          <div className="theme-switch-menu-title">界面主题</div>
          {THEME_LIST.map((item) => {
            const active = item.id === current.id;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                className={'theme-switch-item' + (active ? ' active' : '')}
                onClick={() => {
                  setOpen(false);
                  if (!active) onSelect(item.id);
                }}
              >
                <span className="theme-swatches" aria-hidden="true">
                  {item.swatches.map((hex, i) => (
                    <span key={i} className="theme-swatch-chip" style={{ background: hex }} />
                  ))}
                </span>
                <span className="theme-switch-item-info">
                  <span className="theme-switch-item-name">{item.name}</span>
                  <span className="theme-switch-item-desc">{item.desc}</span>
                </span>
                {active && <Check size={14} className="theme-switch-item-check" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============== CSS ==============

const CSS = `
.mnb {
  /* ---- 字体与 3 档正文尺度（现代轻手账工作台） ---- */
  --font-serif: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif;
  --text-heading: 15px;
  --text-body: 14px;
  --text-sm: 12.5px;
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);

  /* ---- 内容区核心语义色板（默认：暖纸手账） ---- */
  --paper: #F9F6EF;
  --card: #FFFFFF;
  --surface-soft: rgba(255, 255, 255, 0.82);
  --surface-muted: #F3EFE6;
  --surface-hover: #ECE7DC;
  --grid: #E4DFD4;
  --border-subtle: rgba(37, 54, 84, 0.11);
  --border-strong: rgba(37, 54, 84, 0.22);
  --panel-border: var(--border-subtle);
  --margin: #C74B4B;
  --ink: #253654;
  --ink-soft: #57648A;
  --pencil: #6B7484;
  --accent: #E3B341;
  --accent-2: #4C9A8E;
  --accent-2-deep: #3E7F74;
  --accent-2-ink: #1F5F54;
  --shadow: rgba(37, 54, 84, 0.08);
  --shadow-sm: 0 1px 3px rgba(37, 54, 84, 0.06), 0 1px 2px rgba(37, 54, 84, 0.04);
  --shadow-md: 0 6px 18px rgba(37, 54, 84, 0.08);
  --shadow-lg: 0 18px 44px rgba(15, 23, 42, 0.16);

  /* ---- 柔和纸感画布（去杂乱横格/打孔噪点） ---- */
  --page-grid: #E4DFD4;
  --page-margin: #C74B4B;
  --page-bg:
    radial-gradient(ellipse 80% 50% at 15% -10%, rgba(227, 179, 65, 0.11), transparent 60%),
    radial-gradient(ellipse 60% 45% at 88% 0%, rgba(76, 154, 142, 0.08), transparent 55%),
    #F8F5EE;
  --page-bg-color: #F8F5EE;
  --on-bg-title: #1F5F54;
  --on-bg-hl: #E3B341;
  --on-bg-subtitle: #57648A;

  /* ---- 顶栏磨砂表面与一体化分段导航 ---- */
  --topbar-bg: rgba(248, 245, 238, 0.86);
  --nav-track-bg: rgba(37, 54, 84, 0.055);
  --header-pill-bg: #FFFFFF;
  --header-pill-border: var(--border-subtle);
  --header-pill-text: #253654;
  --header-pill-shadow: none;
  --tab-active-accent: #4C9A8E;
  --tab-active-text: #1F5F54;
  --tab-inactive-bg: transparent;
  --tab-inactive-hover-bg: rgba(255, 255, 255, 0.65);
  --tab-inactive-border: transparent;
  --tab-inactive-text: #52627E;

  /* ---- 标签、AI 思路卡片与原图底板 ---- */
  --tag-bg: #FFF6E0;
  --tag-border: #E3B341;
  --tag-text: #6B5314;
  --tag-hover-bg: #FFEDB0;
  --ai-tag-bg: rgba(76, 154, 142, 0.10);
  --ai-tag-border: rgba(76, 154, 142, 0.28);
  --ai-tag-text: #1F5F54;
  --ai-tag-btn: #4C9A8E;
  --ai-card-bg: rgba(76, 154, 142, 0.08);
  --ai-card-bg-compact: rgba(76, 154, 142, 0.06);
  --ai-card-border: rgba(76, 154, 142, 0.32);
  --ai-card-accent: #4C9A8E;
  --ai-card-text: #1F4A44;
  --ai-card-title: #17403A;
  --ai-card-strong: #102E2A;
  --ai-card-box-bg: rgba(255, 255, 255, 0.76);
  --ai-card-badge-bg: #4C9A8E;
  --ai-sub-badge-bg: #FDECC8;
  --ai-sub-badge-border: #E5A93C;
  --ai-sub-badge-text: #8C4A08;
  --ai-sub-guide: rgba(229, 169, 60, 0.42);
  --ai-card-q-bg: rgba(76, 154, 142, 0.14);
  --ai-card-q-border: rgba(76, 154, 142, 0.34);
  --ai-fade-to: rgba(240, 248, 246, 0.96);
  --ai-concl-bg: rgba(76, 154, 142, 0.11);
  --ai-concl-border: rgba(76, 154, 142, 0.34);
  --ai-concl-text: #174B42;
  --ai-concl-strong: #103E36;
  --kb-sec-bg: #FFFFFF;
  --kb-sec-border: rgba(44, 62, 80, 0.22);
  --kb-sec-shadow: 0 2px 8px rgba(44, 62, 80, 0.06);
  --kb-title-bg: rgba(76, 154, 142, 0.09);
  --kb-hr-color: rgba(44, 62, 80, 0.28);
  --kb-sub-sep: rgba(44, 62, 80, 0.16);
  --kb-quote-bg: rgba(76, 154, 142, 0.06);
  --kb-warn-bg: #FFF7E6;
  --kb-warn-border: #E5992E;
  --kb-warn-text: #7A4304;
  --img-frame-bg: #FFFFFF;

  font-family: "PingFang SC", "Microsoft YaHei", -apple-system, sans-serif;
  font-size: var(--text-body);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
  background: var(--page-bg);
  background-color: var(--page-bg-color);
  min-height: 100%;
  padding: 0 20px 44px;
  position: relative;
  box-sizing: border-box;
  transition: background-color .2s var(--ease-out), color .15s var(--ease-out);
}

/* 主题 2：清岚青瓷（浅雾青蓝纸面 + 清透冷白面板 + 冰川青蓝） */
.mnb[data-theme='mist'] {
  --paper: #F4F9FC;
  --card: #FFFFFF;
  --surface-soft: rgba(242, 247, 250, 0.84);
  --surface-muted: #E8F1F7;
  --surface-hover: #DCEAF3;
  --grid: #D5E4EE;
  --border-subtle: rgba(20, 70, 92, 0.13);
  --border-strong: rgba(20, 70, 92, 0.25);
  --panel-border: var(--border-subtle);
  --margin: #B85C5C;
  --ink: #17354A;
  --ink-soft: #4D6C82;
  --pencil: #6B869A;
  --accent: #7CC6DE;
  --accent-2: #0E87A8;
  --accent-2-deep: #0B6E8B;
  --accent-2-ink: #0B556B;
  --shadow: rgba(20, 70, 92, 0.08);
  --shadow-sm: 0 1px 3px rgba(20, 70, 92, 0.06), 0 1px 2px rgba(20, 70, 92, 0.04);
  --shadow-md: 0 6px 18px rgba(20, 70, 92, 0.09);

  --page-grid: #CFE3EE;
  --page-margin: #CF7A78;
  --page-bg:
    radial-gradient(ellipse 75% 50% at 12% -10%, rgba(14, 135, 168, 0.10), transparent 58%),
    linear-gradient(180deg, #EEF6FA 0%, #E6F0F6 100%);
  --page-bg-color: #E6F0F6;
  --on-bg-title: #14465C;
  --on-bg-hl: #A6D8EC;
  --on-bg-subtitle: #466B7E;

  --topbar-bg: rgba(236, 246, 251, 0.86);
  --nav-track-bg: rgba(20, 70, 92, 0.065);
  --header-pill-bg: #FFFFFF;
  --header-pill-border: var(--border-subtle);
  --header-pill-text: #173A4E;
  --header-pill-shadow: none;
  --tab-active-accent: #0E87A8;
  --tab-active-text: #0B556B;
  --tab-inactive-bg: transparent;
  --tab-inactive-hover-bg: rgba(255, 255, 255, 0.68);
  --tab-inactive-border: transparent;
  --tab-inactive-text: #2C5B72;

  --tag-bg: #EBF5FA;
  --tag-border: #9FD0E4;
  --tag-text: #0F4B63;
  --tag-hover-bg: #DCEEF8;
  --ai-tag-bg: rgba(14, 135, 168, 0.09);
  --ai-tag-border: rgba(14, 135, 168, 0.28);
  --ai-tag-text: #0B556B;
  --ai-tag-btn: #0E87A8;
  --ai-card-bg: rgba(14, 135, 168, 0.06);
  --ai-card-bg-compact: rgba(14, 135, 168, 0.045);
  --ai-card-border: rgba(14, 135, 168, 0.26);
  --ai-card-accent: #0E87A8;
  --ai-card-text: #16445C;
  --ai-card-title: #0D3549;
  --ai-card-strong: #092B3D;
  --ai-card-box-bg: rgba(255, 255, 255, 0.85);
  --ai-card-badge-bg: #0E87A8;
  --ai-sub-badge-bg: #FEF0D1;
  --ai-sub-badge-border: #E8A63A;
  --ai-sub-badge-text: #944A06;
  --ai-sub-guide: rgba(232, 166, 58, 0.44);
  --ai-card-q-bg: rgba(14, 135, 168, 0.12);
  --ai-card-q-border: rgba(14, 135, 168, 0.30);
  --ai-fade-to: rgba(244, 250, 253, 0.96);
  --ai-concl-bg: rgba(13, 125, 111, 0.10);
  --ai-concl-border: rgba(13, 125, 111, 0.28);
  --ai-concl-text: #0F5249;
  --ai-concl-strong: #0B3E38;
  --kb-sec-bg: #FFFFFF;
  --kb-sec-border: rgba(14, 105, 134, 0.24);
  --kb-sec-shadow: 0 2px 8px rgba(14, 70, 92, 0.06);
  --kb-title-bg: rgba(14, 135, 168, 0.09);
  --kb-hr-color: rgba(14, 105, 134, 0.30);
  --kb-sub-sep: rgba(14, 105, 134, 0.16);
  --kb-quote-bg: rgba(14, 135, 168, 0.06);
  --kb-warn-bg: #FFF8E7;
  --kb-warn-border: #E29B2B;
  --kb-warn-text: #7C4405;
  --img-frame-bg: #FFFFFF;
}

/* 主题 3：松雾护眼（低饱和豆沙松绿 + 温润浅白面板） */
.mnb[data-theme='sage'] {
  --paper: #F2F7F3;
  --card: #FCFDFC;
  --surface-soft: rgba(242, 247, 243, 0.86);
  --surface-muted: #E7F0E9;
  --surface-hover: #DCE9DF;
  --grid: #D4E3D7;
  --border-subtle: rgba(31, 59, 48, 0.13);
  --border-strong: rgba(31, 59, 48, 0.24);
  --panel-border: var(--border-subtle);
  --margin: #BE4E45;
  --ink: #1F3B30;
  --ink-soft: #4F6E61;
  --pencil: #6A8579;
  --accent: #68A889;
  --accent-2: #3D7D65;
  --accent-2-deep: #2E6651;
  --accent-2-ink: #1F4E3D;
  --shadow: rgba(31, 59, 48, 0.08);
  --shadow-sm: 0 1px 3px rgba(31, 59, 48, 0.06), 0 1px 2px rgba(31, 59, 48, 0.04);
  --shadow-md: 0 6px 18px rgba(31, 59, 48, 0.08);

  --page-grid: #D5E4D8;
  --page-margin: #B86A52;
  --page-bg:
    radial-gradient(ellipse 75% 50% at 15% -10%, rgba(61, 125, 101, 0.10), transparent 58%),
    linear-gradient(180deg, #EFF5F0 0%, #E8F0EA 100%);
  --page-bg-color: #E8F0EA;
  --on-bg-title: #1F4E3D;
  --on-bg-hl: #9BD0B7;
  --on-bg-subtitle: #4D6B5D;

  --topbar-bg: rgba(237, 244, 239, 0.86);
  --nav-track-bg: rgba(31, 59, 48, 0.06);
  --header-pill-bg: #FCFDFC;
  --header-pill-border: var(--border-subtle);
  --header-pill-text: #1F3B30;
  --header-pill-shadow: none;
  --tab-active-accent: #3D7D65;
  --tab-active-text: #1F4E3D;
  --tab-inactive-bg: transparent;
  --tab-inactive-hover-bg: rgba(252, 253, 252, 0.72);
  --tab-inactive-border: transparent;
  --tab-inactive-text: #355C4C;

  --tag-bg: #EAF4EE;
  --tag-border: #9DC8B2;
  --tag-text: #1F4E3D;
  --tag-hover-bg: #DBEDE2;
  --ai-tag-bg: rgba(61, 125, 101, 0.10);
  --ai-tag-border: rgba(61, 125, 101, 0.28);
  --ai-tag-text: #1F4E3D;
  --ai-tag-btn: #3D7D65;
  --ai-card-bg: rgba(61, 125, 101, 0.07);
  --ai-card-bg-compact: rgba(61, 125, 101, 0.05);
  --ai-card-border: rgba(61, 125, 101, 0.28);
  --ai-card-accent: #3D7D65;
  --ai-card-text: #1E4436;
  --ai-card-title: #17372B;
  --ai-card-strong: #102B21;
  --ai-card-box-bg: rgba(252, 253, 252, 0.86);
  --ai-card-badge-bg: #3D7D65;
  --ai-sub-badge-bg: #FBEBD0;
  --ai-sub-badge-border: #DDA146;
  --ai-sub-badge-text: #8A4A0B;
  --ai-sub-guide: rgba(221, 161, 70, 0.42);
  --ai-card-q-bg: rgba(61, 125, 101, 0.13);
  --ai-card-q-border: rgba(61, 125, 101, 0.32);
  --ai-fade-to: rgba(244, 249, 246, 0.96);
  --ai-concl-bg: rgba(16, 138, 106, 0.10);
  --ai-concl-border: rgba(16, 138, 106, 0.30);
  --ai-concl-text: #14503E;
  --ai-concl-strong: #0D3C2E;
  --kb-sec-bg: #FFFFFF;
  --kb-sec-border: rgba(46, 102, 81, 0.24);
  --kb-sec-shadow: 0 2px 8px rgba(31, 59, 48, 0.06);
  --kb-title-bg: rgba(61, 125, 101, 0.09);
  --kb-hr-color: rgba(46, 102, 81, 0.30);
  --kb-sub-sep: rgba(46, 102, 81, 0.16);
  --kb-quote-bg: rgba(61, 125, 101, 0.06);
  --kb-warn-bg: #FDF6E6;
  --kb-warn-border: #D99530;
  --kb-warn-text: #744208;
  --img-frame-bg: #FFFFFF;
}

/* 主题 4：静夜星墨（深邃蓝灰暗色护眼模式） */
.mnb[data-theme='midnight'] {
  color-scheme: dark;
  --paper: #162033;
  --card: #111A2B;
  --surface-soft: #182338;
  --surface-muted: #1D2A42;
  --surface-hover: #243350;
  --grid: #293852;
  --border-subtle: rgba(148, 163, 184, 0.16);
  --border-strong: rgba(148, 163, 184, 0.30);
  --panel-border: var(--border-subtle);
  --margin: #F87171;
  --ink: #E2EAF6;
  --ink-soft: #9AA9C2;
  --pencil: #7C8CA8;
  --accent: #38BDF8;
  --accent-2: #2DD4BF;
  --accent-2-deep: #0D9488;
  --accent-2-ink: #5EEAD4;
  --shadow: rgba(0, 0, 0, 0.40);
  --shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.28);
  --shadow-md: 0 8px 22px rgba(0, 0, 0, 0.36);
  --shadow-lg: 0 22px 52px rgba(0, 0, 0, 0.56);

  --page-grid: rgba(148, 163, 184, 0.08);
  --page-margin: rgba(56, 189, 248, 0.38);
  --page-bg:
    radial-gradient(ellipse 80% 50% at 18% -10%, rgba(45, 212, 191, 0.09), transparent 58%),
    radial-gradient(ellipse 60% 45% at 85% 0%, rgba(56, 189, 248, 0.07), transparent 55%),
    #0B1220;
  --page-bg-color: #0B1220;
  --on-bg-title: #E8F0FA;
  --on-bg-hl: rgba(45, 212, 191, 0.35);
  --on-bg-subtitle: #93A5C2;

  --topbar-bg: rgba(11, 18, 32, 0.86);
  --nav-track-bg: rgba(255, 255, 255, 0.05);
  --header-pill-bg: rgba(22, 32, 51, 0.94);
  --header-pill-border: var(--border-subtle);
  --header-pill-text: #E2EAF6;
  --header-pill-shadow: none;
  --tab-active-accent: #2DD4BF;
  --tab-active-text: #5EEAD4;
  --tab-inactive-bg: transparent;
  --tab-inactive-hover-bg: rgba(255, 255, 255, 0.06);
  --tab-inactive-border: transparent;
  --tab-inactive-text: #9AA9C2;

  --tag-bg: rgba(56, 189, 248, 0.14);
  --tag-border: rgba(56, 189, 248, 0.36);
  --tag-text: #93D5FB;
  --tag-hover-bg: rgba(56, 189, 248, 0.22);
  --ai-tag-bg: rgba(56, 189, 248, 0.13);
  --ai-tag-border: rgba(56, 189, 248, 0.32);
  --ai-tag-text: #BAE6FD;
  --ai-tag-btn: #7DD3FC;
  --ai-card-bg: rgba(30, 58, 95, 0.32);
  --ai-card-bg-compact: rgba(30, 58, 95, 0.24);
  --ai-card-border: rgba(56, 189, 248, 0.28);
  --ai-card-accent: #38BDF8;
  --ai-card-text: #DCE8F8;
  --ai-card-title: #F0F6FF;
  --ai-card-strong: #FFFFFF;
  --ai-card-box-bg: rgba(17, 26, 43, 0.76);
  --ai-card-badge-bg: #0284C7;
  --ai-sub-badge-bg: rgba(245, 158, 11, 0.22);
  --ai-sub-badge-border: rgba(251, 191, 36, 0.52);
  --ai-sub-badge-text: #FDE68A;
  --ai-sub-guide: rgba(251, 191, 36, 0.34);
  --ai-card-q-bg: rgba(56, 189, 248, 0.14);
  --ai-card-q-border: rgba(56, 189, 248, 0.34);
  --ai-fade-to: rgba(17, 28, 46, 0.96);
  --ai-concl-bg: rgba(45, 212, 191, 0.12);
  --ai-concl-border: rgba(45, 212, 191, 0.32);
  --ai-concl-text: #99F6E4;
  --ai-concl-strong: #CCFBF1;
  --kb-sec-bg: rgba(22, 34, 54, 0.88);
  --kb-sec-border: rgba(56, 189, 248, 0.26);
  --kb-sec-shadow: 0 3px 12px rgba(0, 0, 0, 0.28);
  --kb-title-bg: rgba(56, 189, 248, 0.12);
  --kb-hr-color: rgba(148, 163, 184, 0.36);
  --kb-sub-sep: rgba(148, 163, 184, 0.22);
  --kb-quote-bg: rgba(56, 189, 248, 0.08);
  --kb-warn-bg: rgba(245, 158, 11, 0.14);
  --kb-warn-border: rgba(251, 191, 36, 0.60);
  --kb-warn-text: #FDE68A;
  --img-frame-bg: #DCE3EC;
}
.mnb *, .mnb *::before, .mnb *::after { box-sizing: border-box; }
.mnb button:focus-visible, .mnb input:focus-visible, .mnb select:focus-visible,
.mnb textarea:focus-visible, .mnb [tabindex]:focus-visible {
  outline: 2px solid var(--accent-2); outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .mnb *, .mnb *::before, .mnb *::after {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
}
.mnb .shell {
  max-width: 1560px; margin: 0 auto; padding-left: 0; padding-top: 16px;
  display: flex; flex-direction: column;
  min-height: calc(100vh - 64px);
}
/* 吸顶单行一体化工作台顶栏 */
.mnb .app-topbar {
  position: sticky; top: 0; z-index: 45;
  margin: 0 -20px; padding: 10px 24px;
  background: var(--topbar-bg);
  backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--border-subtle);
}
.mnb .app-topbar-inner {
  max-width: 1560px; margin: 0 auto;
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
}
.mnb .topbar-brand { display: flex; align-items: center; flex-shrink: 0; }
.mnb h1, .mnb .brand-wordmark {
  font-family: var(--font-serif);
  font-size: 22px; font-weight: 900; margin: 0; letter-spacing: -0.01em;
  position: relative; display: inline-block; white-space: nowrap;
  color: var(--on-bg-title);
}
.mnb h1 .hl, .mnb .brand-wordmark .hl {
  background: linear-gradient(transparent 62%, var(--on-bg-hl) 62%);
  padding: 0 2px;
}
/* 中央一体化分段导航 */
.mnb .top-nav {
  display: flex; align-items: center; gap: 2px;
  padding: 3px; border-radius: var(--radius-md);
  background: var(--nav-track-bg); border: 1px solid var(--border-subtle);
  min-width: 0; overflow-x: auto; scrollbar-width: none;
}
.mnb .top-nav::-webkit-scrollbar { display: none; }
.mnb .top-nav-btn {
  display: inline-flex; align-items: center; gap: 5px;
  height: 32px; padding: 0 12px; border-radius: 9px;
  border: none; background: transparent;
  color: var(--tab-inactive-text); font-family: inherit;
  font-size: var(--text-body); font-weight: 600; cursor: pointer;
  white-space: nowrap; flex-shrink: 0; position: relative;
  transition: background-color .16s var(--ease-out), color .16s var(--ease-out), box-shadow .16s var(--ease-out);
}
.mnb .top-nav-btn:hover:not(.active) {
  background: var(--tab-inactive-hover-bg); color: var(--ink);
}
.mnb .top-nav-btn.active {
  background: var(--card); color: var(--tab-active-text); font-weight: 700;
  box-shadow: var(--shadow-sm);
}
.mnb .top-nav-count {
  font-size: var(--text-sm); font-weight: 600;
  color: var(--ink-soft); opacity: 0.85;
}
.mnb .top-nav-btn.active .top-nav-count { color: var(--tab-active-text); opacity: 1; }
/* 顶栏右侧统一工具区：配置图标 + 主题胶囊 + 学生胶囊 */
.mnb .header-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.mnb .topbar-icon-btn {
  width: 34px; height: 34px; border-radius: 999px;
  border: 1px solid var(--border-subtle); background: var(--header-pill-bg);
  color: var(--ink-soft); display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer; padding: 0; flex-shrink: 0;
  transition: border-color .15s var(--ease-out), color .15s var(--ease-out), background-color .15s var(--ease-out), box-shadow .15s var(--ease-out);
}
.mnb .topbar-icon-btn:hover {
  border-color: var(--border-strong); color: var(--ink); box-shadow: var(--shadow-sm);
}
.mnb .topbar-icon-btn.active {
  border-color: var(--accent-2); background: var(--ai-card-bg); color: var(--accent-2-ink);
}
.mnb .theme-switch { position: relative; }
.mnb .theme-switch-trigger {
  display: flex; align-items: center; gap: 7px; height: 34px;
  background: var(--header-pill-bg); border: 1px solid var(--header-pill-border);
  border-radius: 999px; padding: 4px 11px 4px 8px; cursor: pointer;
  font-family: inherit; color: var(--header-pill-text);
  box-shadow: var(--header-pill-shadow);
  transition: border-color .15s var(--ease-out), box-shadow .15s var(--ease-out), background-color .15s var(--ease-out);
}
.mnb .theme-switch-trigger:hover { border-color: var(--border-strong); box-shadow: var(--shadow-sm); }
.mnb .theme-switch.open .theme-switch-trigger { border-color: var(--accent-2); }
.mnb .theme-swatch-badge {
  position: relative; width: 22px; height: 20px; flex-shrink: 0; display: inline-block;
}
.mnb .theme-swatch-dot {
  position: absolute; top: 2px; width: 15px; height: 15px; border-radius: 50%;
  border: 1.5px solid var(--card);
  box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.18);
}
.mnb .theme-swatch-dot.primary { left: 0; z-index: 2; }
.mnb .theme-swatch-dot.secondary { left: 7px; z-index: 1; }
.mnb .theme-switch-name {
  font-size: 13px; font-weight: 600; white-space: nowrap;
}
.mnb .theme-switch-chevron {
  opacity: 0.7; transition: transform .18s var(--ease-out); flex-shrink: 0;
}
.mnb .theme-switch.open .theme-switch-chevron { transform: rotate(180deg); }
.mnb .theme-switch-menu {
  position: absolute; right: 0; top: calc(100% + 8px); z-index: 65;
  min-width: 268px; background: var(--card);
  border: 1px solid var(--border-strong); border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  padding: 6px; animation: mnb-pop .14s var(--ease-out);
}
.mnb .theme-switch-menu-title {
  font-size: var(--text-sm); color: var(--ink-soft); font-weight: 700;
  padding: 6px 10px 4px;
}
.mnb .theme-switch-item {
  display: flex; align-items: center; gap: 10px; width: 100%;
  border: none; background: none; cursor: pointer; font-family: inherit;
  padding: 8px 10px; border-radius: var(--radius-sm); color: var(--ink); text-align: left;
  transition: background-color .12s var(--ease-out);
}
.mnb .theme-switch-item:hover { background: var(--surface-hover); }
.mnb .theme-switch-item.active { background: var(--surface-muted); }
.mnb .theme-swatches {
  display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0;
  padding: 3px 5px; border-radius: 999px;
  background: var(--paper); border: 1px solid var(--border-subtle);
}
.mnb .theme-swatch-chip {
  width: 11px; height: 11px; border-radius: 50%;
  border: 1px solid rgba(15, 23, 42, 0.16);
}
.mnb .theme-switch-item-info {
  flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px;
}
.mnb .theme-switch-item-name {
  font-size: 13.5px; font-weight: 700; color: var(--ink);
}
.mnb .theme-switch-item-desc {
  font-size: 12px; color: var(--ink-soft);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.mnb .theme-switch-item-check { color: var(--accent-2); flex-shrink: 0; }
/* 学生切换器：头像胶囊按钮 + 下拉菜单 */
.mnb .student-switch { position: relative; }
.mnb .student-switch-trigger {
  display: flex; align-items: center; gap: 7px; height: 34px;
  background: var(--header-pill-bg); border: 1px solid var(--header-pill-border);
  border-radius: 999px; padding: 3px 11px 3px 5px; cursor: pointer;
  font-family: inherit; color: var(--header-pill-text);
  box-shadow: var(--header-pill-shadow);
  transition: border-color .15s var(--ease-out), box-shadow .15s var(--ease-out), background-color .15s var(--ease-out);
}
.mnb .student-switch-trigger:hover { border-color: var(--border-strong); box-shadow: var(--shadow-sm); }
.mnb .student-switch.open .student-switch-trigger { border-color: var(--accent-2); }
.mnb .student-avatar {
  width: 24px; height: 24px; border-radius: 50%; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  color: #fff; font-size: 12.5px; font-weight: 700;
  box-shadow: inset 0 -1px 2px rgba(0, 0, 0, 0.16);
}
.mnb .student-avatar.sm { width: 22px; height: 22px; font-size: 11.5px; }
.mnb .student-switch-name {
  font-size: 13px; font-weight: 600;
  max-width: 112px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .student-switch-chevron { color: var(--ink-soft); transition: transform .18s var(--ease-out); flex-shrink: 0; }
.mnb .student-switch.open .student-switch-chevron { transform: rotate(180deg); }
.mnb .student-switch-menu {
  position: absolute; right: 0; top: calc(100% + 8px); z-index: 60;
  min-width: 220px; background: var(--card);
  border: 1px solid var(--border-strong); border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  padding: 6px; animation: mnb-pop .14s var(--ease-out);
}
@keyframes mnb-pop { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.mnb .student-switch-menu-title {
  font-size: var(--text-sm); color: var(--ink-soft); font-weight: 700;
  padding: 6px 10px 4px;
}
.mnb .student-switch-item {
  display: flex; align-items: center; gap: 9px; width: 100%;
  border: none; background: none; cursor: pointer; font-family: inherit;
  padding: 7px 10px; border-radius: var(--radius-sm); color: var(--ink); text-align: left;
  transition: background-color .12s var(--ease-out);
}
.mnb .student-switch-item:hover { background: var(--surface-hover); }
.mnb .student-switch-item.active { background: var(--surface-muted); }
.mnb .student-switch-item-name {
  flex: 1; min-width: 0; font-size: var(--text-body); font-weight: 600;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .student-switch-item.active .student-switch-item-name { font-weight: 700; }
.mnb .student-switch-item-check { color: var(--accent-2); flex-shrink: 0; }
.mnb .student-switch-menu-divider { height: 1px; background: var(--border-subtle); margin: 6px 4px; }
.mnb .student-switch-manage {
  display: flex; align-items: center; gap: 7px; width: 100%;
  border: none; background: none; cursor: pointer; font-family: inherit;
  padding: 7px 10px; border-radius: var(--radius-sm); color: var(--ink-soft);
  font-size: var(--text-sm); font-weight: 600; text-align: left;
  transition: background-color .12s var(--ease-out), color .12s var(--ease-out);
}
.mnb .student-switch-manage:hover { background: var(--surface-hover); color: var(--accent-2-ink); }
@media (max-width: 1080px) {
  .mnb .app-topbar { padding: 8px 16px; }
  .mnb .app-topbar-inner { gap: 10px; }
  .mnb .top-nav-btn { padding: 0 9px; font-size: 13px; }
  .mnb .theme-switch-name { display: none; }
}
@media (max-width: 720px) {
  .mnb { padding: 0 12px 36px; }
  .mnb .app-topbar { margin: 0 -12px; padding: 8px 12px; }
  .mnb .app-topbar-inner { flex-wrap: wrap; row-gap: 8px; }
  .mnb .top-nav { order: 3; width: 100%; }
  .mnb .brand-wordmark { font-size: 20px; }
}
.mnb .panel {
  background: var(--card); border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg); padding: 22px 24px;
  box-shadow: var(--shadow-sm);
}
.mnb .config-box {
  border: 1px solid var(--border-subtle); border-radius: var(--radius-md); padding: 16px 18px;
  margin-bottom: 16px; background: var(--surface-soft);
}
.mnb .config-title {
  font-family: var(--font-serif);
  font-size: var(--text-heading); font-weight: 800; margin: 0 0 6px;
  color: var(--accent-2-ink);
}
.mnb .config-hint {
  color: var(--ink-soft); font-size: var(--text-sm); line-height: 1.6; margin: 0 0 12px;
}
.mnb .field-label {
  font-size: 12px; color: var(--ink-soft); font-weight: 700;
  letter-spacing: .5px; margin-bottom: 6px; display: block;
}
/* 醒目标题徽标：掌握程度 / 难度评分 / 练习次数 / 解答 */
.mnb .field-label-hl {
  display: inline-flex; align-items: center; gap: 5px;
  border-radius: 5px; padding: 3px 9px;
  font-size: 12.5px; font-weight: 800; letter-spacing: .5px;
  margin-bottom: 8px;
  color: var(--hl-ink, #1F5F54);
  background: var(--hl-bg, rgba(31, 95, 84, 0.09));
  border: 1px solid var(--hl-line, rgba(31, 95, 84, 0.28));
}
.mnb .field-label-hl.hl-mastery { --hl-ink: #2A8B52; --hl-bg: rgba(46, 158, 91, 0.10); --hl-line: rgba(46, 158, 91, 0.32); }
.mnb .field-label-hl.hl-difficulty { --hl-ink: #A96508; --hl-bg: rgba(217, 160, 19, 0.14); --hl-line: rgba(217, 160, 19, 0.38); }
.mnb .field-label-hl.hl-practice { --hl-ink: #1F5F54; --hl-bg: rgba(31, 95, 84, 0.09); --hl-line: rgba(31, 95, 84, 0.28); }
.mnb .field-label-hl.hl-solution { --hl-ink: #C74B4B; --hl-bg: rgba(199, 75, 75, 0.09); --hl-line: rgba(199, 75, 75, 0.30); }
.mnb .field-label-hl.hl-tags { --hl-ink: #6B4E9B; --hl-bg: rgba(107, 78, 155, 0.10); --hl-line: rgba(107, 78, 155, 0.30); }
.mnb .field-label-hl.hl-title { --hl-ink: #315E9E; --hl-bg: rgba(49, 94, 158, 0.09); --hl-line: rgba(49, 94, 158, 0.28); }
/* 错题详情底部三栏：标题与内容高度统一对齐 */
.mnb .meta-row {
  display: flex; gap: 18px; flex-wrap: wrap; align-items: flex-start; margin-bottom: 14px;
}
.mnb .meta-item { margin-bottom: 0; display: flex; flex-direction: column; align-items: flex-start; }
.mnb .meta-item-mastery { flex: 1 1 200px; }
.mnb .meta-item-center { flex: 0 0 auto; align-items: center; }
.mnb .meta-value { display: flex; align-items: center; gap: 8px; min-height: 36px; }
.mnb input[type="text"], .mnb input[type="password"], .mnb textarea {
  width: 100%; border: none; border-bottom: 1.5px solid var(--grid);
  background: transparent; padding: 7px 2px;
  font-size: 14px; color: var(--ink); font-family: inherit; outline: none;
}
.mnb textarea { resize: vertical; }
.mnb input[type="text"]:focus, .mnb input[type="password"]:focus, .mnb textarea:focus {
  border-bottom-color: var(--margin);
}
.mnb .field { margin-bottom: 16px; }
.mnb .save-btn {
  margin-top: 18px; padding: 9px 20px; border-radius: var(--radius-sm);
  border: 1px solid var(--accent-2-deep); background: var(--accent-2-deep);
  color: #fff; font-weight: 700; font-size: var(--text-body); cursor: pointer;
  transition: background-color .15s var(--ease-out), border-color .15s var(--ease-out), box-shadow .15s var(--ease-out);
}
.mnb .save-btn:hover:not(:disabled) { filter: brightness(0.95); box-shadow: var(--shadow-sm); }
.mnb .save-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.mnb .save-btn.secondary {
  background: var(--card); color: var(--ink); border: 1px solid var(--border-strong);
}
.mnb .save-btn.secondary:hover:not(:disabled) {
  background: var(--surface-hover); border-color: var(--accent-2); filter: none;
}
.mnb .save-msg { font-size: var(--text-sm); color: var(--accent-2); margin-top: 8px; font-weight: 600; }
.mnb .save-msg.error { color: var(--margin); }

/* 学生管理 */
.mnb .student-list { display: flex; flex-direction: column; gap: 6px; }
.mnb .student-row {
  display: flex; align-items: center; gap: 10px;
  border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); padding: 9px 12px;
  background: var(--card);
}
.mnb .student-row.current { border-color: var(--accent-2); background: var(--ai-card-bg); }
.mnb .mini-btn {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: var(--text-sm); padding: 5px 10px; border-radius: 7px;
  border: 1px solid var(--border-strong); background: var(--card); color: var(--ink);
  cursor: pointer; font-weight: 600;
  transition: background-color .14s var(--ease-out), border-color .14s var(--ease-out), color .14s var(--ease-out);
}
.mnb .mini-btn:hover:not(:disabled) { background: var(--surface-hover); border-color: var(--ink-soft); }
.mnb .mini-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.mnb .mini-btn.danger { border-color: rgba(199, 75, 75, 0.45); color: var(--margin); }
.mnb .mini-btn.danger:hover:not(:disabled) { background: var(--margin); border-color: var(--margin); color: #fff; }
.mnb .confirm-bar {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  margin-top: 10px; padding: 10px 12px; border-radius: var(--radius-sm);
  border: 1px solid rgba(199, 75, 75, 0.35); background: rgba(229, 83, 75, 0.08);
  font-size: var(--text-sm); color: var(--ink);
}
.mnb .scope-toggle {
  display: inline-flex; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); overflow: hidden;
  background: var(--surface-muted); padding: 2px; gap: 2px;
}
.mnb .scope-btn {
  font-size: var(--text-sm); padding: 4px 11px; border: none; border-radius: 6px; cursor: pointer;
  background: transparent; color: var(--ink-soft); font-family: inherit; font-weight: 600;
  transition: background-color .14s var(--ease-out), color .14s var(--ease-out);
}
.mnb .scope-btn + .scope-btn { border-left: none; }
.mnb .scope-btn.active { background: var(--card); color: var(--ink); font-weight: 700; box-shadow: var(--shadow-sm); }

/* AI 重新分析的自定义提示输入 */
.mnb .reanalyze-prompt { margin: 0 0 14px; }
.mnb .reanalyze-prompt-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px dashed var(--grid);
  background: none;
  color: var(--ink-soft);
  font-size: 12.5px;
  font-weight: 600;
  padding: 5px 10px;
  border-radius: 6px;
  cursor: pointer;
  transition: all .15s;
}
.mnb .reanalyze-prompt-toggle:hover { border-color: var(--accent-2); color: var(--accent-2); }
.mnb .reanalyze-prompt-toggle.open { border-color: var(--accent-2); color: var(--accent-2); background: rgba(59, 130, 246, .06); }
.mnb .reanalyze-prompt-chevron { transition: transform .2s; }
.mnb .reanalyze-prompt-toggle.open .reanalyze-prompt-chevron { transform: rotate(180deg); }
.mnb .error-msg {
  display: flex; align-items: center; gap: 6px;
  font-size: 12.5px; color: var(--margin); margin-top: 8px; font-weight: 600;
}
.mnb .tag-pill {
  display: inline-flex; align-items: center; gap: 5px;
  background: var(--tag-bg); border: 1px solid var(--tag-border); color: var(--tag-text);
  border-radius: 999px; padding: 4px 10px 4px 12px;
  font-size: 12.5px; font-weight: 600;
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
  cursor: default;
}
.mnb .tag-pill.editable { cursor: pointer; }
.mnb .tag-pill.editable:hover { background: var(--tag-hover-bg); }
.mnb .tag-pill button {
  background: none; border: none; cursor: pointer;
  color: var(--tag-text); opacity: 0.78; display: flex; padding: 0;
}
.mnb .tag-pill input {
  border: none; background: transparent; font: inherit; color: inherit;
  width: auto; min-width: 40px; outline: none; padding: 0;
  border-bottom: 1px dashed var(--accent);
}
.mnb .tag-list { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.mnb .tag-list-vertical { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
.mnb .tag-row { display: flex; align-items: center; }
.mnb .tag-add-row { display: flex; gap: 8px; align-items: center; }
.mnb .tag-add-row input {
  border: 1.5px dashed var(--grid); border-radius: 999px;
  padding: 5px 12px; font-size: 12.5px; flex: 1;
}
.mnb .tag-add-row button {
  border: 1.5px solid var(--ink); background: var(--paper);
  border-radius: 999px; width: 28px; height: 28px;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; flex-shrink: 0;
}

/* Knowledge-point autocomplete input */
.mnb .tag-ac-wrap { position: relative; flex: 1; min-width: 0; }
.mnb .tag-ac-row { display: flex; gap: 8px; align-items: center; width: 100%; }
.mnb .tag-ac-row input {
  border: 1.5px dashed var(--grid); border-radius: 999px;
  padding: 5px 12px; font-size: 12.5px; flex: 1; min-width: 0;
  background: var(--paper); color: var(--ink); font-family: inherit; outline: none;
}
.mnb .tag-ac-row input:focus { border-color: var(--accent-2); border-style: solid; }
.mnb .tag-ac-btn {
  border: 1.5px solid var(--ink); background: var(--paper); color: var(--ink);
  border-radius: 999px; width: 28px; height: 28px;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; flex-shrink: 0; transition: all .12s;
}
.mnb .tag-ac-btn:hover { background: var(--ink); color: var(--paper); }
.mnb .tag-ac-dropdown {
  position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 60;
  background: var(--card); border: 1.5px solid var(--ink); border-radius: 8px;
  box-shadow: 0 8px 22px rgba(37, 54, 84, 0.16);
  max-height: 240px; overflow-y: auto; padding: 4px;
}
.mnb .tag-ac-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  width: 100%; padding: 6px 8px; border: none; border-radius: 6px;
  background: transparent; color: var(--ink); font-size: 12.5px;
  text-align: left; cursor: pointer; font-family: inherit;
}
.mnb .tag-ac-item:hover, .mnb .tag-ac-item.active {
  background: rgba(76, 154, 142, 0.12);
}
.mnb .tag-ac-name {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: var(--text-sm);
}
.mnb .tag-ac-badge {
  font-size: 10.5px; font-weight: 600; padding: 1px 6px; border-radius: 999px;
  flex-shrink: 0; white-space: nowrap;
}
.mnb .tag-ac-badge.std {
  background: rgba(76, 154, 142, 0.16); color: var(--accent-2-ink);
  border: 1px solid rgba(76, 154, 142, 0.35);
}
.mnb .tag-ac-badge.custom {
  background: var(--paper); color: var(--ink-soft);
  border: 1px solid var(--grid);
}
.mnb .tag-ac-create {
  color: var(--margin); font-weight: 600;
  border-top: 1px dashed var(--grid); margin-top: 2px; padding-top: 7px;
}
.mnb .tag-ac-empty {
  padding: 8px 10px; font-size: 12px; color: var(--pencil); text-align: center;
}

/* Config tab: Tag manager */
.mnb .tag-mgr-controls {
  display: flex; align-items: center; justify-content: space-between;
  gap: 10px; flex-wrap: wrap; margin-bottom: 10px;
}
.mnb .tag-mgr-search {
  border: 1.5px solid var(--grid); border-radius: 6px;
  padding: 5px 10px; font-size: 12.5px; color: var(--ink);
  background: var(--paper); font-family: inherit; outline: none; min-width: 200px;
}
.mnb .tag-mgr-search:focus { border-color: var(--accent-2); }
.mnb .tag-mgr-list {
  max-height: 260px; overflow-y: auto;
  border: 1.5px solid var(--grid); border-radius: 8px; background: var(--paper);
  padding: 6px; display: flex; flex-direction: column; gap: 3px;
}
.mnb .tag-mgr-row {
  display: flex; align-items: center; gap: 8px;
  padding: 5px 8px; border-radius: 6px; cursor: pointer; font-size: 12.5px;
  transition: background .1s;
}
.mnb .tag-mgr-row:hover { background: var(--surface-hover); }
.mnb .tag-mgr-row.checked { background: rgba(199, 75, 75, 0.08); }
.mnb .tag-mgr-row input[type="checkbox"] {
  accent-color: var(--margin); cursor: pointer; flex-shrink: 0;
}
.mnb .tag-mgr-name {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: var(--text-sm); color: var(--ink);
}
.mnb .tag-mgr-count {
  font-size: 11.5px; color: var(--ink-soft); flex-shrink: 0;
}
.mnb .tag-mgr-merge-bar {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 12px;
}
.mnb .tag-mgr-confirm {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  margin-top: 10px; padding: 8px 12px; border-radius: 8px;
  background: rgba(227, 179, 65, 0.16); border: 1.5px solid var(--accent);
  font-size: 12.5px; color: var(--ink);
}

/* Scan tab */
.mnb .scan-header {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 18px;
}
.mnb .scan-dir {
  font-size: 13px; color: var(--ink-soft);
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
  background: var(--paper); padding: 4px 10px; border-radius: 4px;
  border: 1px solid var(--grid);
}
.mnb .refresh-btn {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 15px; border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong); background: var(--card);
  color: var(--ink); font-weight: 700; font-size: var(--text-sm); cursor: pointer;
  transition: background-color .15s var(--ease-out), border-color .15s var(--ease-out), box-shadow .15s var(--ease-out);
}
.mnb .refresh-btn:hover:not(:disabled) { background: var(--surface-hover); border-color: var(--accent-2); box-shadow: var(--shadow-sm); }
.mnb .refresh-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.mnb .scan-stats {
  font-size: var(--text-sm); color: var(--ink-soft); margin-left: auto;
}
.mnb .section-title {
  font-family: var(--font-serif);
  font-size: 16px; font-weight: 800; margin: 0 0 12px;
  display: flex; align-items: center; gap: 8px;
  color: var(--accent-2-ink);
}
.mnb .section-title .badge {
  font-size: var(--text-sm); background: var(--margin); color: #fff;
  border-radius: 999px; padding: 1px 8px; font-family: inherit;
}
.mnb .section-title .badge.green { background: var(--accent-2); }

.mnb .scan-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
  gap: 16px;
  margin-bottom: 24px;
}
.mnb .scan-card {
  background: var(--card); border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md); overflow: hidden; cursor: pointer;
  transition: transform .16s var(--ease-out), box-shadow .16s var(--ease-out), border-color .16s var(--ease-out);
}
.mnb .scan-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-md); border-color: var(--border-strong); }
.mnb .scan-card.unindexed { border-color: var(--accent); }
.mnb .scan-card .thumb {
  height: auto; overflow: hidden; background: var(--grid);
  display: flex; align-items: center; justify-content: center;
}
.mnb .scan-card .thumb img { width: 100%; height: auto; display: block; max-height: 720px; object-fit: contain; }
.mnb .scan-card .info {
  padding: 10px 12px; font-size: 12px; color: var(--ink-soft);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .scan-card .info .status { font-weight: 600; font-size: 11.5px; }
.mnb .scan-card .info .status.new { color: var(--margin); }
.mnb .scan-card .info .status.indexed { color: var(--accent-2); }
.mnb .scan-card-delete-btn {
  position: absolute; top: 4px; right: 4px; z-index: 5;
  width: 28px; height: 28px; border-radius: 50%;
  border: none; background: rgba(199,75,75,0.78); color: #fff;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; padding: 0; opacity: 0; transition: opacity .15s;
}
.mnb .scan-card:hover .scan-card-delete-btn { opacity: 1; }
/* 触屏设备无 hover，删除按钮常显 */
@media (hover: none) {
  .mnb .scan-card-delete-btn { opacity: 1; }
}
.mnb .scan-card-delete-btn:hover { background: var(--margin); }
.mnb .scan-preview-close {
  position: absolute; top: 14px; right: 14px;
  width: 30px; height: 30px; border-radius: 50%;
  border: 1.5px solid var(--ink); background: var(--paper);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; z-index: 62;
}

/* Subject page header */
.mnb .subject-page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  flex-wrap: wrap;
  margin-bottom: 14px; padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
}
.mnb .subject-title-block {
  display: flex; align-items: baseline; gap: 10px;
  flex-shrink: 0; white-space: nowrap;
}
.mnb .subject-page-title {
  margin: 0; font-family: var(--font-serif); font-size: 19px; font-weight: 900; color: var(--accent-2-ink);
}
.mnb .subject-page-stats {
  font-size: var(--text-sm); color: var(--ink-soft); font-weight: 500;
}
.mnb .subject-filtered-hint { color: var(--margin); font-weight: 600; }

/* Library */
.mnb .panel.library-panel {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}
.mnb .library-panel .subject-page-header { flex-shrink: 0; }
.mnb .library-panel .library-layout { flex: 1; min-height: 0; }
.mnb .library-toolbar {
  display: flex; gap: 10px; flex-wrap: wrap; align-items: center;
  position: sticky; top: 0; z-index: 20;
  background: var(--card);
  padding: 2px 0 12px;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--border-subtle);
}
.mnb .search-box {
  display: flex; align-items: center; gap: 7px;
  border: 1px solid var(--border-subtle); border-radius: 10px;
  background: var(--surface-muted); padding: 4px 11px;
  flex: 1 1 220px; min-width: 180px;
  transition: border-color .15s var(--ease-out), background-color .15s var(--ease-out), box-shadow .15s var(--ease-out);
}
.mnb .search-box:focus-within {
  border-color: var(--accent-2); background: var(--card);
  box-shadow: 0 0 0 3px rgba(76, 154, 142, 0.12);
}
.mnb .search-box input { border: none; padding: 3px 0; font-size: var(--text-body); }
.mnb .date-filter-check {
  display: flex; align-items: center; gap: 5px;
  font-size: var(--text-sm); color: var(--ink-soft); font-weight: 600;
  white-space: nowrap; cursor: pointer; user-select: none;
}
.mnb .date-filter-check input[type="checkbox"] {
  width: 15px; height: 15px; cursor: pointer; accent-color: var(--accent-2);
}
.mnb .date-input {
  border: 1px solid var(--border-subtle); border-radius: var(--radius-sm);
  padding: 5px 8px; font-size: var(--text-sm); color: var(--ink);
  background: var(--surface-soft); font-family: inherit;
  outline: none; width: 132px;
}
.mnb .date-input:focus { border-color: var(--accent-2); }
.mnb .date-input:disabled { opacity: 0.4; cursor: not-allowed; }
.mnb .date-sep {
  font-size: var(--text-sm); color: var(--pencil); font-weight: 600;
}
.mnb .clear-filter-btn {
  border: 1px solid rgba(199, 75, 75, 0.35); background: none; color: var(--margin);
  border-radius: 999px; padding: 5px 12px; font-size: var(--text-sm); font-weight: 600;
  cursor: pointer; white-space: nowrap;
  transition: background-color .14s var(--ease-out), color .14s var(--ease-out), border-color .14s var(--ease-out);
}
.mnb .clear-filter-btn:hover { background: var(--margin); border-color: var(--margin); color: #fff; }
.mnb .date-error {
  font-size: var(--text-sm); color: var(--margin); font-weight: 600; white-space: nowrap;
}
.mnb .tag-filter-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px; }
.mnb .filter-pill {
  border: 1px solid var(--border-subtle); background: var(--surface-muted); color: var(--ink-soft);
  border-radius: 999px; padding: 5px 13px; font-size: var(--text-sm); font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: background-color .14s var(--ease-out), border-color .14s var(--ease-out), color .14s var(--ease-out);
}
.mnb .filter-pill:hover:not(.active) { border-color: var(--border-strong); color: var(--ink); background: var(--surface-hover); }
.mnb .filter-pill.active {
  border-color: var(--accent-2-deep); background: var(--accent-2-deep); color: #fff;
}
.mnb .count-badge { opacity: 0.72; font-weight: 500; margin-left: 3px; }
.mnb .grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
}
.mnb .card {
  background: var(--card); border: 1px solid var(--border-subtle); border-radius: var(--radius-md);
  overflow: hidden; cursor: pointer;
  transition: transform .16s var(--ease-out), box-shadow .16s var(--ease-out), border-color .16s var(--ease-out);
  display: flex; flex-direction: column; position: relative;
}
.mnb .card:hover { transform: translateY(-2px); border-color: var(--border-strong); box-shadow: var(--shadow-md); }
.mnb .card-thumb {
  height: 196px; overflow: hidden; border-bottom: 1px solid var(--border-subtle);
  background: var(--img-frame-bg);
}
.mnb .card-thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
.mnb .card-body { padding: 11px 13px 13px; flex: 1; display: flex; flex-direction: column; gap: 6px; }
.mnb .card-title {
  font-weight: 700; font-size: var(--text-body); line-height: 1.45; margin: 0;
  overflow: hidden; text-overflow: ellipsis; display: -webkit-box;
  -webkit-line-clamp: 2; -webkit-box-orient: vertical;
}
.mnb .card-tags { display: flex; flex-wrap: wrap; gap: 5px; margin-top: auto; }
.mnb .card-tags span {
  font-size: var(--text-sm); font-family: inherit;
  background: var(--tag-bg); border: 1px solid var(--tag-border); color: var(--tag-text);
  border-radius: 999px; padding: 2px 8px;
}
.mnb .card-meta {
  display: flex; justify-content: space-between; align-items: center;
  margin-top: 2px; gap: 6px;
}
.mnb .card-mastery {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: var(--text-sm); font-weight: 600; color: var(--ink);
}
.mnb .card-practice { font-size: var(--text-sm); color: var(--ink-soft); }

/* Star Rating */
.mnb .star-rating { display: inline-flex; gap: 2px; align-items: center; vertical-align: middle; }
.mnb .star-rating-star { color: #d4d4d4; transition: color 0.15s; }
.mnb .star-rating-star.filled { color: #f5a623; }
.mnb .star-rating-star.clickable:hover { color: #f5a623; }

/* Analysis overlay */
.mnb .analyze-overlay {
  margin-top: 16px; padding: 16px;
  border: 1.5px dashed var(--grid); border-radius: 10px;
  background: var(--surface-soft);
}
.mnb .analyze-overlay.analyze-workspace {
  margin-top: 12px; padding: 0;
  border: 1.5px solid var(--panel-border); border-radius: 10px;
  background: var(--card);
  display: flex; flex-direction: column;
  height: clamp(540px, calc(100vh - 235px), 880px);
  overflow: hidden;
  box-shadow: 0 4px 16px var(--shadow);
}
.mnb .analyze-workspace .detail-header-close {
  position: static; flex-shrink: 0;
  width: 28px; height: 28px;
}
.mnb .analyze-filename {
  max-width: 240px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .detail-header-main input.analyze-title-input {
  border-bottom: 1.5px solid var(--grid);
}
.mnb .detail-header-main input.analyze-title-input:focus {
  border-bottom-color: var(--accent-2);
}
.mnb .detail-header-main input.analyze-title-input::placeholder {
  color: var(--pencil); font-weight: 400; font-family: "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 14px;
}
.mnb .analyze-workspace .detail-img-card img {
  max-height: 44vh; cursor: zoom-in;
}
.mnb .analyze-difficulty-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
}
.mnb .analyze-difficulty-val {
  font-size: 12px; color: var(--ink-soft);
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
}
.mnb .analyze-summary-textarea {
  width: 100%;
  background: var(--card);
  border: 1.5px solid var(--ai-card-border);
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 13.5px; line-height: 1.7; color: var(--ink);
  resize: vertical;
}
.mnb .analyze-summary-textarea:focus {
  border-color: var(--ai-card-accent);
}
.mnb .analyze-workspace .detail-collapsible-body textarea {
  width: 100%;
  background: var(--paper); border: 1.5px solid var(--grid); border-radius: 8px;
  padding: 10px 12px; font-size: 13.5px; line-height: 1.65;
}
.mnb .analyze-workspace .detail-collapsible-body textarea:focus {
  border-color: var(--accent-2);
}
.mnb .analyze-workspace .detail-footer-actions .save-btn {
  margin-top: 0;
  display: inline-flex; align-items: center; gap: 6px;
}
.mnb .analyze-footer-hint {
  font-size: 12px; color: var(--pencil);
}
.mnb .analyze-overlay.analyze-pending {
  max-width: 760px; margin: 14px auto 0; padding: 0;
  border: 1.5px solid var(--grid); border-radius: 10px;
  background: var(--card); overflow: hidden;
  box-shadow: 0 4px 14px var(--shadow);
}
.mnb .analyze-pending .detail-header-close {
  position: static; flex-shrink: 0;
  width: 28px; height: 28px;
}
.mnb .analyze-pending-body {
  padding: 18px 20px;
  display: flex; flex-direction: column; gap: 14px; align-items: center;
}
.mnb .analyze-pending-body .detail-img-card {
  width: 100%;
}
.mnb .analyze-pending-body .detail-img-card img {
  max-height: 52vh; cursor: zoom-in;
}
.mnb .analyze-pending-actions {
  display: flex; align-items: center; justify-content: center;
  gap: 10px; flex-wrap: wrap; width: 100%;
}
.mnb .analyze-pending-actions .analyze-btn {
  width: auto; min-width: 168px;
}
.mnb .analyze-img {
  width: 88%; max-height: 640px; object-fit: contain;
  display: block; margin: 0 auto 14px;
  border-radius: 8px; border: 1.5px solid var(--grid);
  cursor: zoom-in;
}
.mnb .analyze-btn {
  width: 100%; padding: 10px 14px; border-radius: 7px;
  border: 1.5px solid var(--ink); background: var(--ink); color: var(--paper);
  font-weight: 700; font-size: 14px; cursor: pointer;
  display: flex; align-items: center; justify-content: center; gap: 8px;
  transition: opacity .15s;
}
.mnb .analyze-btn.secondary {
  background: var(--paper); color: var(--ink);
}
.mnb .analyze-btn:hover { opacity: 0.85; }
.mnb .analyze-btn:disabled { opacity: 0.5; cursor: not-allowed; }

/* 分析中：tab 上的呼吸小圆点指示器 */
.mnb .tab-analyzing-dot {
  display: inline-block; width: 7px; height: 7px; border-radius: 50%;
  background: #f59e0b; margin-left: 5px; vertical-align: 1px;
  animation: mnb-pulse 1.2s ease-in-out infinite;
}
@keyframes mnb-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }

.mnb .empty { text-align: center; padding: 50px 20px; color: var(--ink-soft); }
.mnb .empty svg { opacity: 0.4; margin-bottom: 10px; }

/* Modal */
.mnb .modal-overlay {
  position: fixed; inset: 0; background: rgba(15, 23, 42, 0.36);
  backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
  display: flex; align-items: center; justify-content: center;
  padding: 20px; z-index: 50;
}
.mnb .modal-container {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}
.mnb .modal {
  background: var(--card); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  max-width: 820px; width: 100%; max-height: 88vh; overflow-y: auto;
  padding: 28px; position: relative;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
}
.mnb .modal-close {
  position: absolute; top: 14px; right: 14px;
  width: 30px; height: 30px; border-radius: 50%;
  border: 1px solid var(--border-strong); background: var(--card);
  display: flex; align-items: center; justify-content: center; cursor: pointer;
  font: inherit; padding: 0; color: var(--ink-soft);
  transition: background-color .14s var(--ease-out), color .14s var(--ease-out), border-color .14s var(--ease-out);
}
.mnb .modal-close:hover { background: var(--surface-hover); color: var(--ink); border-color: var(--ink-soft); }
.mnb .modal img {
  width: 100%; border-radius: var(--radius-sm); border: 1px solid var(--border-subtle); margin-bottom: 14px;
}
/* 详情弹窗：统一顶栏 + 左右均衡独立滚动体 + 固定底栏（支持自由缩放与比例联动） */
.mnb .modal.detail-modal {
  width: min(94vw, 1400px);
  max-width: none;
  height: min(90vh, 920px);
  max-height: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
}
.mnb .modal.detail-modal.maximized { border-radius: var(--radius-md); }
.mnb .modal.detail-modal.resizing { user-select: none; }
.mnb .detail-header {
  display: flex; align-items: center; justify-content: space-between; gap: 8px 16px;
  flex-wrap: wrap;
  padding: 12px 20px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-soft);
  flex-shrink: 0;
}
.mnb .detail-header-main {
  display: flex; align-items: center; gap: 10px; flex: 1 1 240px; min-width: 0;
}
.mnb .detail-subject-badge {
  flex-shrink: 0;
  font-size: var(--text-sm); font-weight: 700;
  color: var(--accent-2-ink);
  background: rgba(76, 154, 142, 0.14);
  border: 1px solid rgba(76, 154, 142, 0.30);
  border-radius: 6px; padding: 2px 9px;
}
.mnb .detail-header-meta {
  display: flex; align-items: center; gap: 10px; flex-shrink: 0; flex-wrap: wrap;
}
.mnb .detail-meta-chip {
  font-size: var(--text-sm); color: var(--ink-soft);
  font-family: inherit;
  white-space: nowrap;
}
.mnb .detail-inline-nav {
  display: inline-flex; align-items: center; gap: 4px;
  background: var(--paper);
  border: 1px solid var(--grid);
  border-radius: 999px;
  padding: 2px 6px;
}
.mnb .detail-inline-nav-btn {
  width: 22px; height: 22px; border-radius: 50%;
  border: none; background: transparent; color: var(--ink);
  display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer; padding: 0; transition: background .12s, color .12s;
}
.mnb .detail-inline-nav-btn:hover:not(:disabled) {
  background: rgba(76, 154, 142, 0.16); color: var(--accent-2-ink);
}
.mnb .detail-inline-nav-btn:disabled {
  opacity: 0.3; cursor: not-allowed;
}
.mnb .detail-header-tool-btn {
  width: 28px; height: 28px; border-radius: 50%;
  border: 1px solid var(--grid); background: var(--card);
  color: var(--ink-soft);
  display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer; padding: 0; flex-shrink: 0;
  transition: border-color .12s, color .12s, background .12s;
}
.mnb .detail-header-tool-btn:hover {
  border-color: var(--accent-2); color: var(--accent-2-ink);
  background: rgba(76, 154, 142, 0.09);
}
.mnb .modal.detail-modal .detail-header-close {
  position: static; flex-shrink: 0;
  width: 28px; height: 28px;
}
.mnb .detail-body {
  flex: 1; min-height: 0; overflow: hidden;
  padding: 16px 20px;
}
.mnb .detail-layout {
  display: grid;
  grid-template-columns: minmax(0, var(--detail-left-fr, 46fr)) 14px minmax(0, var(--detail-right-fr, 54fr));
  gap: 0;
  height: 100%;
  align-items: stretch;
}
.mnb .detail-splitter {
  width: 14px;
  cursor: col-resize;
  display: flex; align-items: center; justify-content: center;
  user-select: none; touch-action: none;
  position: relative;
}
.mnb .detail-splitter::after {
  content: '';
  width: 3px; height: 48px; border-radius: 999px;
  background: var(--accent-2);
  opacity: 0;
  transition: opacity .15s, height .15s;
}
.mnb .detail-splitter:hover::after,
.mnb .detail-splitter.dragging::after {
  opacity: 0.88;
  height: 72px;
}
.mnb .detail-visual,
.mnb .detail-content {
  min-width: 0; min-height: 0; height: 100%;
  overflow-y: auto;
  padding-right: 4px;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.mnb .detail-img-card {
  position: relative;
  background: var(--img-frame-bg);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 10px;
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
}
.mnb .detail-img-card img {
  width: 100%; max-height: 44vh;
  object-fit: contain; display: block;
  margin-bottom: 0; border: none; border-radius: 6px;
}
.mnb .modal.detail-modal .detail-img-card {
  flex: 1 1 auto;
  min-height: var(--detail-img-min-h, 240px);
}
.mnb .modal.detail-modal .detail-img-card img {
  width: 100%; height: auto;
  max-height: var(--detail-img-max-h, 449px);
  object-fit: contain;
}
.mnb .detail-img-zoom-hint {
  position: absolute; right: 10px; bottom: 10px;
  font-size: 12px; color: #475569;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid #CBD5E1;
  border-radius: 999px; padding: 2px 8px;
  pointer-events: none; opacity: 0.85;
}
.mnb .detail-card {
  background: var(--surface-soft);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 13px 15px;
  flex-shrink: 0;
}
.mnb .detail-card-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin-bottom: 10px;
}
.mnb .detail-card-title {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: var(--text-body); font-weight: 700; color: var(--ink);
}
.mnb .detail-card-meta {
  font-size: var(--text-sm); color: var(--ink-soft);
  font-family: inherit;
}
.mnb .detail-tags { margin-top: 0; }
.mnb .detail-tags .tag-flow {
  display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px;
}
.mnb .detail-tags .tag-pill { max-width: 100%; overflow-wrap: anywhere; }
.mnb .modal.detail-modal .detail-tags .tag-pill,
.mnb .analyze-workspace .detail-tags .tag-pill {
  background: var(--ai-tag-bg);
  border: 1px solid var(--ai-tag-border);
  color: var(--ai-tag-text);
  border-radius: 999px;
  font-size: 12px;
  padding: 3px 9px;
}
.mnb .modal.detail-modal .detail-tags .tag-pill button,
.mnb .analyze-workspace .detail-tags .tag-pill button { color: var(--ai-tag-btn); }
.mnb .modal.detail-modal .detail-tags .tag-pill .tag-edit-input,
.mnb .analyze-workspace .detail-tags .tag-pill .tag-edit-input { color: var(--ai-tag-text); }
.mnb .detail-status-row {
  display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px;
}
.mnb .detail-status-label {
  font-size: 12px; font-weight: 600; color: var(--ink-soft);
}
.mnb .detail-status-split {
  display: flex; align-items: center; justify-content: space-between;
  gap: 14px; flex-wrap: wrap;
  padding-top: 10px; border-top: 1px dashed var(--grid);
}
.mnb .detail-status-metric {
  display: flex; align-items: center; gap: 8px;
}
.mnb .modal.detail-modal .ai-sum-card,
.mnb .analyze-workspace .ai-sum-card {
  margin-bottom: 0;
  border-radius: 10px;
}
.mnb .detail-solution-card .solution-add-btn { margin-top: 0; }
.mnb .detail-solution-card textarea {
  background: var(--paper); border: 1.5px solid var(--grid); border-radius: 8px;
  font-size: 13.5px; line-height: 1.65;
}
.mnb .modal.detail-modal .detail-solution-card textarea {
  min-height: var(--detail-solution-min-h, 130px);
}
.mnb .detail-solution-card textarea:focus { border-color: var(--accent-2); }
.mnb .solution-editor-wrap {
  display: flex; flex-direction: column;
}
.mnb .solution-toolbar {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding: 6px 8px;
  background: var(--surface-muted);
  border: 1.5px solid var(--grid);
  border-bottom: none;
  border-radius: 8px 8px 0 0;
}
.mnb .solution-tool-btn {
  width: 26px; height: 26px; padding: 0;
  border: 1px solid transparent; border-radius: 6px;
  background: transparent; color: var(--ink-soft);
  display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer; transition: background .12s, border-color .12s, color .12s;
}
.mnb .solution-tool-btn:hover {
  background: var(--card);
  border-color: var(--grid);
  color: var(--ink);
}
.mnb .solution-tool-btn.active {
  background: rgba(76, 154, 142, 0.16);
  border-color: rgba(76, 154, 142, 0.45);
  color: var(--accent-2-ink);
}
.mnb .solution-tool-btn.highlight.active {
  background: #FFF0A8;
  border-color: #E3B341;
  color: #6B5314;
}
.mnb .solution-tool-sep {
  width: 1px; height: 16px; background: var(--grid); margin: 0 2px;
}
.mnb .solution-color-dot {
  width: 18px; height: 18px; padding: 0; border-radius: 50%;
  border: 1.5px solid rgba(255, 255, 255, 0.9);
  box-shadow: 0 0 0 1px rgba(37, 54, 84, 0.22);
  cursor: pointer; transition: transform .12s, box-shadow .12s;
}
.mnb .solution-color-dot:hover {
  transform: scale(1.12);
}
.mnb .solution-color-dot.active {
  transform: scale(1.14);
  box-shadow: 0 0 0 2px #fff, 0 0 0 3.5px var(--accent-2);
}
.mnb .solution-rich-editor {
  min-height: var(--detail-solution-min-h, 130px);
  max-height: 360px; overflow-y: auto;
  padding: 10px 12px;
  background: var(--paper);
  border: 1.5px solid var(--grid);
  border-radius: 0 0 8px 8px;
  font-size: 13.5px; line-height: 1.7; color: var(--ink);
  outline: none; white-space: pre-wrap; word-break: break-word;
}
.mnb .solution-rich-editor:focus {
  border-color: var(--accent-2);
}
.mnb .solution-rich-editor[data-empty="true"]::before {
  content: attr(data-placeholder);
  color: var(--pencil);
  pointer-events: none;
}
.mnb .solution-rich-editor b,
.mnb .solution-rich-editor strong { font-weight: 700; }
.mnb .solution-rich-editor mark {
  border-radius: 3px; padding: 0 2px; color: inherit;
}
.mnb .detail-collapsible-card {
  background: var(--surface-soft);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  flex-shrink: 0;
  overflow: hidden;
}
.mnb .detail-collapsible-head {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 14px; cursor: pointer; user-select: none;
  background: var(--surface-muted);
  transition: background-color .12s var(--ease-out);
}
.mnb .detail-collapsible-head:hover { background: var(--surface-hover); }
.mnb .detail-collapsible-chevron {
  color: var(--ink-soft); transition: transform .18s var(--ease-out);
}
.mnb .detail-collapsible-chevron.collapsed { transform: rotate(-90deg); }
.mnb .detail-collapsible-hint {
  font-size: var(--text-sm); color: var(--pencil); margin-left: 6px; font-weight: 400;
}
.mnb .detail-collapsible-body {
  padding: 12px 14px; border-top: 1px solid var(--border-subtle); background: var(--card);
}
.mnb .detail-ocr-preview {
  font-size: var(--text-body); line-height: 1.75; color: var(--ink);
  max-height: var(--detail-ocr-max-h, 280px); overflow-y: auto; padding-right: 4px;
}
.mnb .detail-ocr-preview hr {
  border: none; border-top: 1px dashed var(--border-subtle); margin: 8px 0;
}
.mnb .detail-footer {
  flex-shrink: 0;
  border-top: 1px solid var(--border-subtle);
  background: var(--surface-soft);
  padding: 10px 20px;
}
.mnb .detail-prompt-drawer {
  margin-bottom: 10px; padding: 10px 12px;
  border-radius: 8px; border: 1.5px solid rgba(76, 154, 142, 0.35);
  background: rgba(76, 154, 142, 0.06);
}
.mnb .detail-prompt-drawer-head {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 12.5px; font-weight: 700; color: var(--accent-2-ink);
  margin-bottom: 6px;
}
.mnb .detail-footer-bar {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; flex-wrap: wrap;
}
.mnb .detail-footer-status {
  flex: 1; min-width: 140px; font-size: 12.5px;
  display: flex; align-items: center; gap: 8px;
}
.mnb .detail-dirty-dot {
  color: #b45309; font-weight: 600; font-size: 12px;
}
.mnb .detail-footer-actions {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
}
.mnb .save-btn.primary-save {
  background: var(--accent-2); border-color: var(--accent-2-deep); color: #fff;
}
.mnb .save-btn.primary-save:hover:not(:disabled) {
  background: var(--accent-2-deep);
}
/* 弹窗 8 方向自由缩放热区与实时尺寸 HUD */
.mnb .detail-resize-handle {
  position: absolute; z-index: 25; touch-action: none;
}
.mnb .detail-resize-handle.n { top: 0; left: 12px; right: 12px; height: 6px; cursor: ns-resize; }
.mnb .detail-resize-handle.s { bottom: 0; left: 12px; right: 12px; height: 6px; cursor: ns-resize; }
.mnb .detail-resize-handle.e { right: 0; top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; }
.mnb .detail-resize-handle.w { left: 0; top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; }
.mnb .detail-resize-handle.ne { top: 0; right: 0; width: 14px; height: 14px; cursor: nesw-resize; }
.mnb .detail-resize-handle.nw { top: 0; left: 0; width: 14px; height: 14px; cursor: nwse-resize; }
.mnb .detail-resize-handle.se { bottom: 0; right: 0; width: 14px; height: 14px; cursor: nwse-resize; }
.mnb .detail-resize-handle.sw { bottom: 0; left: 0; width: 14px; height: 14px; cursor: nesw-resize; }
.mnb .detail-resize-handle.se::after {
  content: '';
  position: absolute; right: 4px; bottom: 4px;
  width: 8px; height: 8px;
  background: linear-gradient(135deg,
    transparent 0 42%, rgba(37, 54, 84, 0.35) 42% 54%,
    transparent 54% 72%, rgba(37, 54, 84, 0.35) 72% 84%, transparent 84%);
  opacity: 0.7; transition: opacity .15s;
}
.mnb .detail-resize-handle.se:hover::after { opacity: 1; }
.mnb .detail-size-hud {
  position: absolute; right: 16px; bottom: 14px; z-index: 30;
  pointer-events: none;
  background: rgba(37, 54, 84, 0.86); color: #fff;
  font-size: 11.5px; font-weight: 600;
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
  padding: 3px 9px; border-radius: 999px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
}
.mnb .modal.detail-modal:not(.maximized) .detail-header { cursor: grab; }
.mnb .modal.detail-modal.moving .detail-header { cursor: grabbing; }
.mnb .modal.detail-modal .detail-header button,
.mnb .modal.detail-modal .detail-header .detail-inline-nav,
.mnb .modal.detail-modal .detail-header h2.detail-title { cursor: pointer; }
.mnb .modal.detail-modal .detail-header input.detail-title { cursor: text; }
@media (max-width: 1099px) {
  .mnb .modal.detail-modal {
    width: min(94vw, 100%) !important;
    height: auto !important;
    max-height: 90vh;
    overflow-y: auto;
  }
  .mnb .modal.detail-modal .detail-header,
  .mnb .modal.detail-modal:not(.maximized) .detail-header { cursor: default; }
  .mnb .analyze-overlay.analyze-workspace { height: auto; overflow: visible; }
  .mnb .detail-header { flex-wrap: wrap; padding: 12px 16px; }
  .mnb .detail-header-meta { width: 100%; justify-content: space-between; }
  .mnb .detail-body { overflow: visible; padding: 14px 16px; }
  .mnb .detail-layout { display: flex; flex-direction: column; gap: 14px; height: auto; }
  .mnb .detail-splitter,
  .mnb .detail-resize-handle,
  .mnb .detail-size-hud,
  .mnb .detail-header-tool-btn { display: none; }
  .mnb .modal.detail-modal .detail-img-card { flex: 0 0 auto; min-height: 0; }
  .mnb .detail-visual,
  .mnb .detail-content { height: auto; overflow: visible; padding-right: 0; }
  .mnb .detail-footer { padding: 10px 16px; }
}
.mnb .modal h2 {
  font-family: "Songti SC", "STSong", serif;
  font-size: 19px; margin: 0 0 10px; padding-right: 30px;
}
/* 错题标题：阅读态 h2 与编辑态 input 共用同一套盒模型（行高/内边距/边框/外边距完全一致），
   切换编辑状态时标题区高度不变，垂直居中的弹窗边框就不会上下位移。
   阅读态用透明底边框占位，保证与输入框的 1.5px 边框等宽等高。 */
.mnb .detail-header-main .detail-title {
  font-family: "Songti SC", "STSong", serif;
  font-size: 18px; font-weight: 700; line-height: 26px;
  flex: 1; min-width: 0; margin: 0; padding: 4px 6px;
  border: none; border-bottom: 1.5px solid transparent;
  background: transparent; outline: none;
  min-height: 35.5px;
  color: var(--ink);
}
.mnb .detail-header-main h2.detail-title {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .detail-header-main input.detail-title { border-bottom-color: var(--grid); }
.mnb .detail-header-main input.detail-title:focus { border-bottom-color: var(--margin); }
.mnb .modal .summary {
  font-size: 15px; line-height: 1.9;
  color: var(--ai-card-text);
  margin-bottom: 16px;
  background: var(--ai-card-bg);
  border: 1.5px solid var(--ai-card-border);
  border-left: 4px solid var(--ai-card-accent);
  border-radius: 8px;
  padding: 16px 18px;
  max-height: 420px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
}
.mnb .ai-badge {
  display: inline-block;
  font-size: 11px; font-weight: 700;
  color: #ffffff;
  background: var(--ai-card-badge-bg);
  border-radius: 4px;
  padding: 2px 8px;
  margin-right: 8px;
  vertical-align: 1px;
}
/* Structured AI summary card */
.mnb .ai-sum-card {
  position: relative;
  font-size: 14.5px; line-height: 1.75;
  color: var(--ai-card-text);
  margin-bottom: 16px;
  background: var(--ai-card-bg);
  border: 1.5px solid var(--ai-card-border);
  border-left: 4px solid var(--ai-card-accent);
  border-radius: 8px;
  padding: 14px 16px;
  word-break: break-word;
}
.mnb .ai-sum-card.compact {
  margin-bottom: 0;
  background: var(--ai-card-bg-compact);
}
.mnb .ai-sum-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  margin-bottom: 10px;
}
.mnb .ai-sum-head-left {
  display: inline-flex; align-items: center; gap: 6px;
}
.mnb .ai-sum-head-right {
  display: inline-flex; align-items: center; gap: 8px; margin-left: auto;
}
.mnb .ai-sum-head .ai-badge { margin-right: 0; }
.mnb .ai-sum-count {
  font-size: 11.5px; font-weight: 600; color: var(--ai-tag-text);
  background: var(--ai-card-q-bg);
  padding: 1px 8px; border-radius: 999px;
}
.mnb .ai-sum-body { position: relative; }
.mnb .ai-sum-body.clamped { overflow: hidden; }
.mnb .ai-sum-section + .ai-sum-section {
  margin-top: 14px; padding-top: 14px;
  border-top: 1.5px dashed var(--ai-card-border);
}
.mnb .ai-sum-q-header {
  display: flex; align-items: center; gap: 8px; margin-bottom: 8px;
}
.mnb .ai-sum-q-badge {
  display: inline-flex; align-items: center;
  font-size: 12px; font-weight: 700;
  color: var(--ai-card-text); background: var(--ai-card-q-bg);
  border: 1px solid var(--ai-card-q-border);
  border-radius: 6px; padding: 1px 9px;
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
}
.mnb .ai-sum-idea {
  display: flex; align-items: flex-start; gap: 8px;
  background: var(--ai-card-box-bg);
  border: 1px solid var(--ai-card-border);
  border-radius: 6px; padding: 8px 11px; margin-bottom: 10px;
}
.mnb .ai-sum-conclusion {
  display: flex; align-items: flex-start; gap: 8px;
  background: var(--ai-concl-bg);
  border: 1px solid var(--ai-concl-border);
  border-radius: 6px; padding: 8px 11px; margin-top: 10px;
  color: var(--ai-concl-text);
}
.mnb .ai-sum-tag {
  flex-shrink: 0; font-size: 11px; font-weight: 700;
  border-radius: 4px; padding: 2px 7px; margin-top: 2px;
  line-height: 1.4;
}
.mnb .ai-sum-tag.idea { background: var(--ai-card-badge-bg); color: #fff; }
.mnb .ai-sum-tag.conclusion { background: var(--accent-2-deep); color: #fff; }
.mnb .ai-sum-block-text { flex: 1; min-width: 0; }
.mnb .ai-sum-step {
  display: flex; align-items: flex-start; gap: 9px;
  margin-bottom: 9px;
}
.mnb .ai-sum-step:last-child { margin-bottom: 0; }
.mnb .ai-sum-step.is-nested {
  margin-left: 10px;
  padding-left: 12px;
  border-left: 2px solid var(--ai-sub-guide);
}
.mnb .ai-sum-step-num {
  flex-shrink: 0; min-width: 22px; height: 22px; padding: 0 5px;
  border-radius: 999px; background: var(--ai-card-badge-bg); color: #fff;
  font-size: 11.5px; font-weight: 700;
  display: inline-flex; align-items: center; justify-content: center;
  margin-top: 3px;
}
.mnb .ai-sum-step-num.circled {
  min-width: 24px;
  border-radius: 6px;
  background: var(--ai-sub-badge-bg);
  border: 1px solid var(--ai-sub-badge-border);
  color: var(--ai-sub-badge-text);
  font-size: 13px;
  line-height: 1;
}
.mnb .ai-sum-step-body { flex: 1; min-width: 0; }
.mnb .ai-sum-step-title {
  font-weight: 700; color: var(--ai-card-title); font-size: 14px; margin-bottom: 2px;
}
.mnb .ai-sum-para { margin-bottom: 8px; }
.mnb .ai-sum-para:last-child { margin-bottom: 0; }
.mnb .ai-sum-md p { margin: 0; }
.mnb .ai-sum-md p + p { margin-top: 6px; }
.mnb .ai-sum-md ul, .mnb .ai-sum-md ol { margin: 4px 0 2px 18px; padding: 0; }
.mnb .ai-sum-md li { margin: 2px 0; }
.mnb .ai-sum-md strong { color: var(--ai-card-strong); }
.mnb .ai-sum-conclusion .ai-sum-md strong { color: var(--ai-concl-strong); }
.mnb .ai-sum-md .katex { font-size: 1.02em; }
.mnb .ai-sum-fade {
  position: absolute; left: 0; right: 0; bottom: 0; height: 48px;
  background: linear-gradient(to bottom, transparent, var(--ai-fade-to));
  pointer-events: none;
}
.mnb .ai-sum-expand-bar {
  display: flex; justify-content: center; margin-top: 8px;
  padding-top: 6px; border-top: 1px solid var(--ai-card-border);
}
.mnb .ai-sum-expand-btn {
  border: 1px solid var(--ai-tag-border);
  background: var(--card);
  color: var(--ai-tag-text); font-size: 12px; font-weight: 600;
  border-radius: 999px; padding: 3px 14px; cursor: pointer;
  font-family: inherit; transition: all .12s;
}
.mnb .ai-sum-expand-btn:hover {
  background: var(--ai-card-badge-bg); color: #fff; border-color: var(--ai-card-badge-bg);
}
.mnb .field-label-ai {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ai-tag-text);
  background: var(--ai-tag-bg);
  border: 1px solid var(--ai-tag-border);
  border-radius: 5px;
  padding: 3px 9px;
  font-size: 12.5px;
  font-weight: 800;
  letter-spacing: .5px;
  margin-bottom: 8px;
}
.mnb .timestamp-row {
  display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 14px;
}
.mnb .timestamp {
  font-size: 12px; color: var(--pencil);
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
}
.mnb .modal .tag-list { margin-bottom: 18px; }
.mnb .modal-actions {
  display: flex; justify-content: flex-end; gap: 10px;
  border-top: 1px dashed var(--grid); padding-top: 14px;
}
.mnb .del-btn {
  display: flex; align-items: center; gap: 6px;
  border: 1.5px solid var(--margin); background: none; color: var(--margin);
  padding: 7px 14px; border-radius: 7px; font-size: 13px; font-weight: 600; cursor: pointer;
}

/* Image preview overlay (modal-over-modal) */
.mnb .image-preview-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.65);
  display: flex; align-items: center; justify-content: center;
  padding: 20px; z-index: 60;
}
.mnb .image-preview-overlay.floating {
  background: transparent;
  pointer-events: none;
}
.mnb .image-preview-overlay.floating .image-preview-modal {
  pointer-events: auto;
  border: 1.5px solid var(--panel-border);
  box-shadow: 0 18px 48px rgba(15, 23, 42, 0.28), 0 4px 14px rgba(15, 23, 42, 0.14);
}
/* Detail nav arrows */
.mnb .detail-nav-btn {
  position: absolute; top: 50%; transform: translateY(-50%);
  width: 44px; height: 44px; border-radius: 50%;
  border: 1.5px solid var(--ink); background: var(--paper);
  color: var(--ink); display: flex; align-items: center;
  justify-content: center; cursor: pointer; z-index: 55;
  transition: all .15s; box-shadow: 0 2px 8px var(--shadow);
}
.mnb .detail-nav-btn:hover { background: var(--ink); color: var(--paper); }
.mnb .detail-nav-btn:disabled { opacity: 0.25; cursor: not-allowed; }
.mnb .detail-nav-btn:disabled:hover { background: var(--paper); color: var(--ink); }
.mnb .detail-nav-btn.left { left: -58px; }
.mnb .detail-nav-btn.right { right: -58px; }
.mnb .detail-position {
  font-size: 12.5px; color: var(--pencil); font-weight: 600;
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
  margin-left: auto; white-space: nowrap;
}
/* 弹窗宽度 min(94vw,1400px) + overlay padding 20px：视口 < 1560px 时外侧箭头必然被裁剪，统一内置 */
@media (max-width: 1560px) {
  .mnb .detail-nav-btn.left { left: 6px; }
  .mnb .detail-nav-btn.right { right: 6px; }
  .mnb .detail-nav-btn { width: 36px; height: 36px; }
}

.mnb .image-preview-modal {
  position: relative; max-width: 90vw; max-height: 90vh;
  padding: 12px; background: var(--card); border-radius: 10px;
  box-shadow: 0 8px 32px rgba(0,0,0,0.3);
}
.mnb .image-preview-modal img {
  max-width: 90vw;
  max-height: calc(90vh - 40px);
  width: auto; height: auto;
  object-fit: contain; display: block;
  border-radius: 6px;
  margin-bottom: 0; border: none;
}

/* ===== Zoomable image preview (窗口随图片整体缩放) ===== */
.mnb .image-preview-modal.zoomable {
  padding: 10px;
  max-width: none; max-height: none;
  display: flex; flex-direction: column;
}
/* 放大预览：关闭按钮向右上偏移并缩小，避免遮挡题目图片 */
.mnb .image-preview-modal.zoomable .modal-close {
  top: 6px; right: 6px;
  width: 26px; height: 26px;
}
/* 拖拽手柄：可按住移动整个预览窗口 */
.mnb .image-preview-modal.zoomable .zoom-preview-handle {
  display: flex; align-items: center; gap: 8px;
  height: 24px; padding: 2px 36px 0 10px;
  cursor: move; user-select: none; -webkit-user-select: none;
  color: var(--ink-soft); font-size: 12px;
  border-radius: 8px 8px 0 0;
  flex-shrink: 0;
}
.mnb .image-preview-modal.zoomable .zoom-preview-handle:hover {
  background: var(--surface-hover);
}
.mnb .image-preview-modal.zoomable .zoom-preview-handle:active {
  cursor: grabbing;
}
.mnb .zoom-preview-handle-title {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  max-width: 55vw;
}
.mnb .zoom-preview-handle-hint {
  margin-left: auto; font-size: 12px; color: var(--pencil); white-space: nowrap;
}
.mnb .zoom-preview-scroll {
  overflow: auto;
  max-width: 92vw;
  /* 顶部为拖拽手柄让位，底部为工具栏预留空间，避免遮挡图片 */
  margin-top: 6px;
  max-height: calc(92vh - 116px);
  border-radius: 8px;
  background:
    repeating-conic-gradient(#f0ede4 0% 25%, #faf8f2 0% 50%) 0 0 / 20px 20px;
  overscroll-behavior: contain;
}
.mnb .zoom-preview-scroll img {
  display: block;
  max-width: none; max-height: none;
  border-radius: 4px;
  user-select: none;
  -webkit-user-drag: none;
  margin: 0; border: none;
}
.mnb .zoom-preview-image-frame {
  position: relative;
  flex-shrink: 0;
}
.mnb .zoom-preview-toolbar {
  /* 放在图片滚动区下方，作为常规流布局，不再悬浮遮挡图片 */
  position: static;
  flex-shrink: 0;
  align-self: center;
  margin-top: 10px;
  display: flex; align-items: center; gap: 4px;
  background: var(--card);
  border: 1.5px solid var(--panel-border);
  border-radius: 999px;
  padding: 4px 8px;
  box-shadow: 0 2px 10px var(--shadow);
}
.mnb .zoom-tool-btn {
  display: flex; align-items: center; justify-content: center;
  min-width: 28px; height: 28px; padding: 0 6px;
  border: none; background: none; border-radius: 999px;
  color: var(--ink); cursor: pointer;
  transition: background .12s;
}
.mnb .zoom-tool-btn:hover { background: var(--grid); }
.mnb .zoom-tool-btn:disabled { opacity: 0.35; cursor: not-allowed; }
.mnb .zoom-tool-btn:disabled:hover { background: none; }
/* 图片预览翻页箭头（覆盖层两侧） */
.mnb .zoom-preview-nav {
  position: absolute; top: 50%; transform: translateY(-50%);
  width: 46px; height: 46px; border-radius: 50%;
  border: 1.5px solid rgba(255,255,255,0.8); background: rgba(255,255,255,0.14);
  color: #fff; display: flex; align-items: center; justify-content: center;
  cursor: pointer; transition: all .15s; box-shadow: 0 2px 8px rgba(0,0,0,0.25);
}
.mnb .zoom-preview-nav:hover { background: rgba(255,255,255,0.35); }
.mnb .zoom-preview-nav.left { left: 24px; }
.mnb .zoom-preview-nav.right { right: 24px; }
@media (max-width: 860px) {
  .mnb .zoom-preview-nav { width: 38px; height: 38px; }
  .mnb .zoom-preview-nav.left { left: 8px; }
  .mnb .zoom-preview-nav.right { right: 8px; }
}
.mnb .zoom-tool-label {
  font-size: 12px; font-weight: 700; color: var(--ink);
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
  min-width: 48px; text-align: center;
  cursor: pointer; user-select: none;
  border-radius: 4px; padding: 2px 0;
}
.mnb .zoom-tool-label:hover { background: var(--grid); }
.mnb .zoom-tool-sep {
  width: 1px; height: 16px; background: var(--grid); margin: 0 2px;
}

.mnb .spin { animation: mnbspin 0.9s linear infinite; }
@keyframes mnbspin { to { transform: rotate(360deg); } }

/* Mastery & Practice */
.mnb .mastery-light {
  display: inline-block; border-radius: 50%;
  box-shadow: 0 0 0 2px rgba(255,255,255,0.85), 0 1px 3px rgba(0,0,0,0.3),
    inset 0 -2px 3px rgba(0,0,0,0.3), inset 0 2px 2px rgba(255,255,255,0.4);
  flex-shrink: 0; vertical-align: middle;
}
.mnb .mastery-group { display: flex; flex-wrap: wrap; gap: 8px; }
.mnb .mastery-option {
  display: flex; align-items: center; gap: 5px;
  padding: 6px 12px; border-radius: 7px;
  border: 1.5px solid var(--grid); cursor: pointer;
  font-size: 13px; transition: all .15s;
}
.mnb .mastery-option:hover { border-color: var(--ink-soft); }
.mnb .mastery-option.active { border-color: var(--accent-2); background: #E8F5F2; }
.mnb .mastery-option input[type="radio"] { display: none; }
.mnb .practice-count {
  font-size: 28px; font-weight: 700; color: var(--ink);
  font-family: "Songti SC", "STSong", serif;
  min-width: 36px; text-align: center;
}
.mnb .practice-btn {
  padding: 8px 14px; border-radius: 7px;
  border: 1.5px solid var(--accent-2-deep); background: var(--accent-2-deep);
  color: #fff; font-weight: 700; font-size: 14px; cursor: pointer;
  transition: opacity .15s;
}
.mnb .practice-btn:hover { opacity: 0.85; }

/* Solution section */
.mnb .solution-section textarea {
  background: #FAFAF5; border: 1.5px dashed var(--grid);
  border-radius: 8px; padding: 10px 12px;
  font-size: 13.5px; min-height: 80px;
}
.mnb .solution-images {
  display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px;
}
.mnb .solution-img-wrapper {
  position: relative; width: 100px; height: 80px;
  border: 1.5px solid var(--grid); border-radius: 6px;
  overflow: hidden; background: var(--grid);
}
.mnb .solution-img-wrapper img {
  width: 100%; height: 100%; object-fit: cover; display: block;
  margin-bottom: 0; border: none; border-radius: 0;
}
.mnb .solution-img-delete {
  position: absolute; top: 2px; right: 2px;
  width: 28px; height: 28px; border-radius: 50%;
  border: none; background: rgba(199,75,75,0.85); color: #fff;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; font-size: 10px; padding: 0;
}
.mnb .solution-img-delete:hover { background: var(--margin); }
.mnb .solution-add-btn {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 6px 14px; border-radius: 7px;
  border: 1.5px dashed var(--pencil); background: var(--paper);
  color: var(--ink-soft); font-size: 12.5px; font-weight: 600;
  cursor: pointer; transition: all .15s;
}
.mnb .solution-add-btn:hover {
  border-color: var(--accent-2); color: var(--accent-2);
}

/* Inline tag edit */
.mnb .tag-edit-input {
  width: 80px; border: none; background: transparent;
  font-size: 12.5px; font-family: ui-monospace, "SF Mono", Consolas, monospace;
  color: var(--tag-text); font-weight: 600; outline: none; padding: 0;
  border-bottom: 1px dashed var(--tag-border);
}

@media (max-width: 520px) {
  .mnb .scan-grid { grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); }
}

/* Subject tab bar (library)：与学科标题同行显示，占满剩余空间靠右排列 */
.mnb .subject-tab-bar {
  display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px;
  flex: 1; min-width: 0; margin-bottom: 0; padding-bottom: 0;
  border-bottom: none;
}

/* Focus subject sections */
.mnb .focus-subject-section { margin-bottom: 28px; }
.mnb .focus-subject-header {
  display: flex; align-items: baseline; gap: 10px;
  padding: 6px 0 10px; margin-bottom: 6px;
  border-bottom: 2px solid var(--accent-2);
}
.mnb .focus-subject-label {
  font-family: "Songti SC", "STSong", serif;
  font-size: 18px; font-weight: 900; color: var(--accent-2-ink);
  letter-spacing: 0.5px;
  padding: 2px 10px 2px 0;
}
.mnb .focus-subject-count {
  font-size: 13px; color: var(--ink-soft); font-weight: 600;
  background: var(--paper); padding: 1px 10px; border-radius: 4px;
  border: 1px solid var(--grid);
}

/* Library layout: sidebar + main */
.mnb .library-layout { display: flex; gap: 24px; align-items: stretch; }

/* Tag sidebar */
.mnb .tag-sidebar {
  flex: 0 0 240px; max-height: none;
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--border-subtle); border-radius: var(--radius-md);
  padding: 14px 12px; background: var(--surface-soft);
}
.mnb .tag-sidebar-header {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 10px; padding-bottom: 8px;
  border-bottom: 1px solid var(--grid);
  flex-shrink: 0;
}
.mnb .tag-sidebar-title {
  font-family: "Songti SC", "STSong", serif;
  font-size: 15px; font-weight: 700; color: var(--ink);
  display: inline-flex; align-items: center; gap: 4px;
}
.mnb .tag-sidebar-sel-count {
  font-family: inherit; font-size: 12px; font-weight: 600; color: var(--margin);
}
.mnb .tag-sidebar-clear {
  border: 1px dashed var(--pencil); background: none; color: var(--pencil);
  border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600;
  cursor: pointer; transition: all .12s;
}
.mnb .tag-sidebar-clear:hover { border-color: var(--margin); color: var(--margin); }
.mnb .tag-mode-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  margin-bottom: 8px; flex-shrink: 0;
}
.mnb .tag-mode-label {
  font-size: 11.5px; color: var(--ink-soft); font-weight: 600; white-space: nowrap;
}
.mnb .tag-mode-group {
  display: inline-flex; border: 1px solid var(--grid); border-radius: 6px;
  overflow: hidden; background: var(--paper);
}
.mnb .tag-mode-btn {
  border: none; background: transparent; color: var(--ink-soft);
  padding: 3px 8px; font-size: 11.5px; font-weight: 600;
  cursor: pointer; font-family: inherit; transition: all .12s;
}
.mnb .tag-mode-btn + .tag-mode-btn { border-left: 1px solid var(--grid); }
.mnb .tag-mode-btn:hover { background: var(--surface-hover); color: var(--ink); }
.mnb .tag-mode-btn.active {
  background: var(--accent-2-deep); color: #fff;
}
.mnb .tag-sidebar-search {
  display: flex; align-items: center; gap: 6px;
  padding: 5px 8px; margin-bottom: 8px; flex-shrink: 0;
  border: 1.5px solid var(--grid); border-radius: 7px;
  background: var(--paper); transition: border-color .15s;
}
.mnb .tag-sidebar-search:focus-within { border-color: var(--accent-2); }
.mnb .tag-sidebar-search-icon { color: var(--ink-soft); flex-shrink: 0; }
.mnb .tag-sidebar-search input {
  border: none; background: transparent; outline: none;
  width: 100%; min-width: 0; font-size: 12.5px; color: var(--ink);
  font-family: inherit; padding: 1px 0;
}
.mnb .tag-sidebar-search input::placeholder { color: var(--pencil); }
.mnb .tag-sidebar-search-clear {
  border: none; background: none; color: var(--pencil);
  padding: 2px; border-radius: 4px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.mnb .tag-sidebar-search-clear:hover { color: var(--margin); background: rgba(199,75,75,0.08); }
.mnb .tag-sidebar-match-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  margin-bottom: 8px; padding: 0 2px; flex-shrink: 0;
}
.mnb .tag-sidebar-match-info {
  font-size: 11.5px; color: var(--ink-soft);
}
.mnb .tag-sidebar-select-all {
  border: 1px solid var(--accent-2); background: var(--paper); color: var(--accent-2-ink);
  border-radius: 999px; padding: 2px 9px; font-size: 11.5px; font-weight: 600;
  cursor: pointer; font-family: inherit; transition: all .12s; white-space: nowrap;
}
.mnb .tag-sidebar-select-all:hover { background: var(--accent-2); color: #fff; }
.mnb .tag-sidebar-select-all.active {
  border-color: var(--margin); color: var(--margin); background: var(--paper);
}
.mnb .tag-sidebar-select-all.active:hover { background: var(--margin); color: #fff; }
.mnb .tag-sidebar-list {
  display: flex; flex-direction: column; gap: 4px;
  flex: 1; min-height: 0; overflow-y: auto; padding-right: 2px;
}
.mnb .tag-sidebar-divider {
  height: 1px; background: var(--grid); margin: 4px 2px; flex-shrink: 0;
}
.mnb .sidebar-tag {
  display: flex; align-items: center; justify-content: space-between;
  width: 100%; padding: 7px 10px; border-radius: 7px;
  border: 1px solid transparent; background: none;
  cursor: pointer; text-align: left; transition: all .12s;
  font-family: inherit; font-size: 13px; color: var(--ink-soft);
}
.mnb .sidebar-tag:hover { background: var(--surface-hover); border-color: var(--grid); }
.mnb .sidebar-tag.kb-focus {
  border-color: var(--accent-2); background: rgba(76, 154, 142, 0.10);
}
.mnb .sidebar-tag.active {
  background: var(--accent-2-deep); color: #fff; border-color: var(--accent-2-deep); font-weight: 600;
}
.mnb .sidebar-tag.active.kb-focus {
  box-shadow: 0 0 0 2px var(--accent-2);
}
.mnb .sidebar-tag.active .sidebar-tag-count { color: rgba(255,255,255,0.75); }
.mnb .sidebar-tag-name {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;
  font-family: inherit; font-size: var(--text-sm);
}
.mnb .tag-hl {
  background: rgba(227, 179, 65, 0.42); color: inherit;
  border-radius: 2px; padding: 0 1px;
}
.mnb .sidebar-tag.active .tag-hl {
  background: rgba(255, 255, 255, 0.28); color: #fff;
}

/* View type select */
.mnb .view-type-select {
  border: 1.5px solid var(--grid); border-radius: 6px;
  padding: 5px 8px; font-size: 12.5px; color: var(--ink);
  background: var(--paper); font-family: inherit; outline: none;
}
.mnb .view-type-select:focus { border-color: var(--accent-2); }

/* Date section grouping */
.mnb .date-section { margin-bottom: 24px; }
.mnb .date-section-header {
  display: flex; align-items: baseline; gap: 10px;
  padding: 6px 0 10px; margin-bottom: 6px;
  border-bottom: 2px solid var(--accent-2);
}
.mnb .date-section-label {
  font-family: "Songti SC", "STSong", serif;
  font-size: 18px; font-weight: 900; color: var(--accent-2-ink);
  letter-spacing: 0.5px;
  padding: 2px 10px 2px 0;
}
.mnb .date-section-count {
  font-size: 13px; color: var(--ink-soft); font-weight: 600;
  background: var(--paper); padding: 1px 10px; border-radius: 4px;
  border: 1px solid var(--grid);
}
.mnb .sidebar-tag-count {
  font-size: 12px; color: var(--pencil); font-weight: 400; margin-left: 6px; flex-shrink: 0;
}
.mnb .tag-sidebar-empty {
  font-size: 12.5px; color: var(--pencil); text-align: center; padding: 20px 6px;
  display: flex; flex-direction: column; align-items: center; gap: 8px;
}
.mnb .tag-sidebar-reset-search {
  border: 1px dashed var(--accent-2); background: none; color: var(--accent-2-ink);
  border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600;
  cursor: pointer; font-family: inherit; transition: all .12s;
}
.mnb .tag-sidebar-reset-search:hover { background: var(--accent-2); color: #fff; }

/* Library main area：卡片列表在此区域内部滚动 */
.mnb .library-main { flex: 1; min-width: 0; overflow-y: auto; }

/* mastery select */
.mnb .mastery-select {
  border: 1.5px solid var(--grid); border-radius: 6px;
  padding: 5px 8px; font-size: 12.5px; color: var(--ink);
  background: var(--paper); font-family: inherit; outline: none;
}
.mnb .mastery-select:focus { border-color: var(--accent-2); }

/* responsive: sidebar collapses on narrow screens */
@media (max-width: 860px) {
  /* 窄屏下恢复页面整体滚动，避免面板内容被截断 */
  .mnb .shell { min-height: 0; }
  .mnb .panel.library-panel { flex: 0 0 auto; min-height: 0; height: auto; max-height: none; overflow: visible; }
  .mnb .library-layout { flex-direction: column; align-items: flex-start; }
  .mnb .tag-sidebar { flex: none; width: 100%; max-height: none; position: static; overflow: visible; }
  .mnb .tag-sidebar-list { flex-direction: row; flex-wrap: wrap; gap: 6px; overflow-y: visible; }
  .mnb .tag-sidebar-divider { width: 100%; margin: 2px 0; }
  .mnb .sidebar-tag { width: auto; }
  .mnb .library-main { overflow-y: visible; }
}

/* ========= Focus Practice ========= */
.mnb .card-focus-badge {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 2;
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 4px;
  box-shadow: 0 1px 4px rgba(245, 158, 11, .35);
  line-height: 1.5;
  letter-spacing: .5px;
}

.mnb .focus-page { padding: 0 4px; }

.mnb .focus-page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 20px;
  gap: 16px;
}

.mnb .focus-page-title {
  font-size: 20px;
  font-weight: 900;
  margin: 0 0 6px;
  color: var(--accent-2-ink);
}

.mnb .focus-page-desc {
  font-size: 13px;
  color: var(--ink-soft);
  margin: 0;
  line-height: 1.6;
}

.mnb .focus-count-badge {
  display: flex;
  align-items: baseline;
  gap: 2px;
  flex-shrink: 0;
  padding: 8px 14px;
  background: var(--tag-bg);
  border-radius: 10px;
  border: 1px solid var(--tag-border);
}

.mnb .focus-count-num {
  font-size: 26px;
  font-weight: 800;
  color: var(--tag-text);
  line-height: 1;
}
.mnb .focus-count-unit {
  font-size: 14px;
  color: var(--ink-soft);
  margin-left: 2px;
}

.mnb .focus-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 12px;
  border: 1px solid var(--grid);
  border-radius: 6px;
  background: var(--paper);
  color: var(--ink);
  font-size: 12.5px;
  cursor: pointer;
  transition: all .15s;
  white-space: nowrap;
}
.mnb .focus-btn:hover { border-color: #f59e0b; color: #f59e0b; }
.mnb .focus-btn.active {
  background: #fef3c7;
  border-color: #f59e0b;
  color: #d97706;
}
.mnb .focus-btn.active:hover {
  background: #fde68a;
  border-color: #d97706;
  color: #b45309;
}

/* (focus-reminder-banner removed per user request) */

/* ========= Overdue Card ========= */
.mnb .card-overdue {
  border-color: #ef4444 !important;
  box-shadow: 0 0 0 1.5px #ef4444, 0 4px 12px rgba(239, 68, 68, .15) !important;
}
.mnb .card-overdue:hover {
  box-shadow: 0 0 0 2px #dc2626, 0 8px 18px rgba(239, 68, 68, .25) !important;
}

.mnb .card-overdue-info {
  margin-top: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: #dc2626;
  line-height: 1.4;
}

.mnb .card-reminder {
  margin-top: 6px;
  font-size: 12px;
  font-weight: 600;
  color: #b91c1c;
  line-height: 1.4;
  padding: 6px 10px;
  background: #fef2f2;
  border: 1px solid #fca5a5;
  border-radius: 6px;
  font-family: "PingFang SC", "Microsoft YaHei", sans-serif;
}
.mnb .card-reminder.loading {
  color: var(--ink-soft);
  background: var(--surface-muted);
  font-weight: 400;
}

.mnb .card-focus-context .card-body {
  padding-bottom: 8px;
}

/* ===== Timeline ===== */
.mnb .timeline-page {
  position: relative;
  padding-left: 20px;
  max-width: 1400px;
  margin: 0 auto;
}
.mnb .timeline-day {
  position: relative;
  margin-bottom: 28px;
}
.mnb .timeline-day-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  position: relative;
}
.mnb .timeline-day-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--accent);
  border: 2px solid var(--paper);
  box-shadow: 0 0 0 2px var(--accent);
  flex-shrink: 0;
  z-index: 1;
}
/* 纵向连接线 */
.mnb .timeline-day::before {
  content: '';
  position: absolute;
  left: -16px;
  top: 18px;
  bottom: -10px;
  width: 2px;
  background: var(--grid);
}
.mnb .timeline-day:last-child::before {
  display: none;
}
.mnb .timeline-day-date {
  font-family: "Songti SC", "STSong", serif;
  font-size: 16px;
  font-weight: 800;
  color: var(--accent-2-ink);
}
.mnb .timeline-day-weekday {
  font-size: 12px;
  color: var(--ink-soft);
}
.mnb .timeline-day-count {
  font-size: 20px;
  font-weight: 800;
  color: var(--margin);
  margin-left: auto;
  font-family: "Songti SC", "STSong", serif;
  letter-spacing: 0.5px;
}
.mnb .timeline-day-count .count-unit {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-soft);
  margin-left: 4px;
}
.mnb .timeline-day-items {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 18px;
  margin-left: 20px;
}
.mnb .timeline-card-footer {
  font-size: 11.5px;
  color: var(--ink-soft);
  margin-top: 6px;
  display: flex;
  gap: 4px;
  align-items: center;
}
.mnb .card-extra-footer {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--grid);
}
.mnb .timeline-sentinel {
  display: flex;
  justify-content: center;
  padding: 20px 0;
}
.mnb .timeline-loading {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--ink-soft);
}
.mnb .timeline-end {
  font-size: 12px;
  color: var(--pencil);
}

/* ===== 找相似题 ===== */
.mnb .similar-open-btn {
  display: inline-flex; align-items: center; gap: 6px;
  border: 1.5px solid var(--accent-2); background: var(--surface-muted); color: var(--accent-2-ink);
  border-radius: 7px; padding: 6px 13px; font-size: 12.5px; font-weight: 700;
  cursor: pointer; white-space: nowrap; transition: all .12s;
  font-family: inherit;
}
.mnb .similar-open-btn:hover { background: var(--accent-2-deep); color: #fff; }
.mnb .similar-open-btn:active { transform: translateY(1px); }

.mnb .similar-modal-overlay { z-index: 58; }
.mnb .similar-modal { max-width: 940px; }
.mnb .similar-desc b { color: var(--accent-2); }

.mnb .similar-source-row { }
.mnb .similar-source-chip {
  display: inline-flex; align-items: center; gap: 5px; max-width: 440px;
  background: var(--tag-bg); border: 1px solid var(--tag-border); color: var(--tag-text);
  border-radius: 999px; padding: 4px 13px; font-size: 12.5px; font-weight: 600;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .similar-small-btn {
  border: 1.5px solid var(--grid); background: var(--paper); color: var(--ink-soft);
  border-radius: 6px; padding: 4px 11px; font-size: 12px; font-weight: 600;
  cursor: pointer; font-family: inherit; transition: all .12s;
}
.mnb .similar-small-btn:hover { border-color: var(--accent-2); color: var(--accent-2); }

.mnb .similar-options {
  display: flex; flex-wrap: wrap; align-items: center; gap: 18px; margin: 8px 0 2px;
}
.mnb .similar-check {
  display: inline-flex; align-items: center; gap: 7px;
  font-size: 13px; font-weight: 600; color: var(--ink); cursor: pointer; user-select: none;
}
.mnb .similar-check input[type="checkbox"] {
  width: 16px; height: 16px; accent-color: var(--accent-2); cursor: pointer;
}
.mnb .similar-check-hint { font-size: 11.5px; color: var(--pencil); font-weight: 400; }
.mnb .similar-topk {
  border: 1.5px solid var(--grid); border-radius: 6px; padding: 3px 6px;
  font-size: 12.5px; color: var(--ink); background: var(--paper);
  font-family: inherit; outline: none; cursor: pointer;
}
.mnb .similar-topk:focus { border-color: var(--accent-2); }
.mnb .similar-topk:disabled { opacity: .5; cursor: not-allowed; }

.mnb .similar-loading {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 26px 0; color: var(--ink-soft); font-size: 13px;
}

.mnb .similar-result { margin-top: 14px; border-top: 1px dashed var(--grid); padding-top: 14px; }
.mnb .similar-result-head {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px;
}
.mnb .similar-mode-badge {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 12px; font-weight: 700; border-radius: 999px; padding: 4px 12px;
  border: 1.5px solid var(--grid); color: var(--ink-soft); background: var(--paper);
}
.mnb .similar-mode-badge.smart { border-color: var(--accent-2); color: #1F6F63; background: #E8F5F2; }
.mnb .similar-mode-badge.degraded { border-color: var(--margin); color: #a83232; background: #FDF0F0; }
.mnb .similar-result-count { font-size: 12px; color: var(--ink-soft); }
.mnb .similar-degraded-banner {
  background: #FDF3E3; border: 1.5px solid #E6C98A; color: #7A5A12;
  border-radius: 8px; padding: 9px 13px; font-size: 12.5px; line-height: 1.6; margin-bottom: 12px;
}

.mnb .similar-list { display: flex; flex-direction: column; gap: 10px; }
.mnb .similar-item {
  display: flex; gap: 12px; align-items: stretch;
  border: 1.5px solid var(--grid); border-radius: 10px; padding: 10px;
  background: var(--card); cursor: pointer; transition: all .13s;
}
.mnb .similar-item:hover {
  border-color: var(--accent-2); box-shadow: 0 4px 14px var(--shadow);
  transform: translateY(-1px);
}
.mnb .similar-item-thumb {
  width: 200px; min-width: 200px; height: 150px; border-radius: 7px; overflow: hidden;
  background: var(--grid); border: 1px solid var(--grid);
  display: flex; align-items: center; justify-content: center;
}
.mnb .similar-item-thumb img {
  width: 100%; height: 100%; object-fit: contain; display: block;
  border: none; border-radius: 4px; margin: 0; padding: 2px; box-sizing: border-box;
}
.mnb .similar-item-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.mnb .similar-item-title {
  font-weight: 700; font-size: 14px; display: flex; align-items: center; gap: 8px;
  color: var(--ink);
}
.mnb .similar-item-title .similar-rank {
  font-size: 12px; color: var(--pencil);
  font-family: ui-monospace, "SF Mono", Consolas, monospace; font-weight: 600;
}
.mnb .similar-item-title .similar-score {
  margin-left: auto; font-size: 11.5px; color: var(--ink-soft); font-weight: 600; white-space: nowrap;
}
.mnb .similar-item-tags { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
.mnb .similar-subject-chip {
  font-size: 12px; font-weight: 700; background: var(--ink); color: var(--paper);
  border-radius: 999px; padding: 2px 8px;
}
.mnb .similar-tag-chip {
  font-size: 12px; font-family: ui-monospace, "SF Mono", Consolas, monospace;
  background: var(--tag-bg); border: 1px solid var(--tag-border); color: var(--tag-text);
  border-radius: 999px; padding: 2px 7px;
}
.mnb .similar-item-summary {
  font-size: 12.5px; color: var(--ai-card-text); line-height: 1.6;
  overflow: hidden; text-overflow: ellipsis; display: -webkit-box;
  -webkit-line-clamp: 2; -webkit-box-orient: vertical; opacity: .92;
}
.mnb .similar-item-reason {
  font-size: 12px; color: var(--ink-soft); background: var(--paper); border: 1px solid var(--grid);
  border-radius: 7px; padding: 5px 9px; line-height: 1.5;
}
.mnb .similar-item-side {
  display: flex; align-items: center; justify-content: center;
  padding-left: 4px; border-left: 1px dashed var(--grid);
}
.mnb .similar-kind {
  font-size: 11.5px; font-weight: 700; border-radius: 999px; padding: 4px 11px; white-space: nowrap;
  border: 1.5px solid currentColor;
}
.mnb .similar-kind.same { color: #1f8a55; background: #E9F7EF; }
.mnb .similar-kind.variant { color: #a97f12; background: #FBF3DC; }
.mnb .similar-kind.similar { color: #3b6cc4; background: #EAF1FC; }
.mnb .similar-kind.weak { color: #7b8494; background: #F1F2F5; }
@media (max-width: 700px) {
  .mnb .similar-item { flex-wrap: wrap; }
  .mnb .similar-item-thumb { width: 100%; height: 200px; min-width: 0; }
  .mnb .similar-item-side { border-left: none; padding-left: 0; justify-content: flex-start; }
}

/* ============ 知识库（sida-agent） ============ */
/* 数字输入原本只有一条下划线，宽度沿用浏览器默认（约 20 字符），会把整行撑开、列宽无法对齐；
   这里补齐与文本输入一致的宽度 / 内边距，并允许在 grid / flex 中收缩。 */
.mnb input[type="number"] {
  width: 100%; min-width: 0; border: none; border-bottom: 1.5px solid var(--grid);
  background: transparent; padding: 7px 2px; font-size: 14px;
  font-family: inherit; color: var(--ink); outline: none;
}
.mnb input[type="number"]:focus { border-bottom-color: var(--margin); }
.mnb input[type="password"], .mnb select {
  border-bottom: 1.5px solid var(--grid);
}
.mnb .kb-head {
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 16px;
}
.mnb .kb-subtabs { display: flex; gap: 6px; }
.mnb .kb-subtab {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 6px 14px; border-radius: var(--radius-sm); cursor: pointer;
  border: 1px solid var(--border-subtle); background: var(--surface-muted); color: var(--ink-soft);
  font-size: var(--text-body); font-weight: 600; font-family: inherit;
  transition: background-color .14s var(--ease-out), border-color .14s var(--ease-out), color .14s var(--ease-out);
}
.mnb .kb-subtab.active { border-color: var(--accent-2-deep); background: var(--accent-2-deep); color: #fff; font-weight: 700; }
.mnb .kb-subtab:hover:not(.active) { border-color: var(--border-strong); color: var(--ink); background: var(--surface-hover); }

.mnb .kb-banner {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12.5px; font-weight: 600; padding: 6px 12px; border-radius: 999px;
  border: 1.5px solid var(--grid);
}
.mnb .kb-banner.ok { color: #1f8a55; background: #E9F7EF; border-color: #bfe4cd; }
.mnb .kb-banner.error { color: var(--margin); background: #FBECEC; border-color: #e6bcbc; }
.mnb .kb-banner.info { color: var(--ink-soft); background: #F1F2F5; }
.mnb .kb-banner-retry {
  margin-left: 6px; border: none; background: none; color: inherit; cursor: pointer;
  font-weight: 700; text-decoration: underline; font-family: inherit; font-size: 12.5px;
}

.mnb .kb-toolbar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px;
}
.mnb .kb-toolbar-title { font-size: 14px; font-weight: 800; color: var(--accent-2-ink); }
.mnb .kb-btn {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 7px 13px; border-radius: 8px; cursor: pointer;
  border: 1.5px solid var(--ink); background: var(--paper); color: var(--ink);
  font-size: 13px; font-weight: 700; font-family: inherit;
}
.mnb .kb-btn:hover:not(:disabled) { background: var(--ink); color: #fff; }
.mnb .kb-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.mnb .kb-btn.primary { border-color: var(--accent-2-deep); background: var(--accent-2-deep); color: #fff; }
.mnb .kb-btn.primary:hover:not(:disabled) { filter: brightness(0.94); background: var(--accent-2-deep); color: #fff; }
.mnb .kb-btn.stop { border-color: var(--margin); color: var(--margin); }
.mnb .kb-btn.stop:hover:not(:disabled) { background: var(--margin); color: #fff; }
.mnb .kb-link-btn {
  border: none; background: none; color: var(--ink-soft); cursor: pointer;
  font-size: 12.5px; font-weight: 600; font-family: inherit; padding: 2px 0;
}
.mnb .kb-link-btn:hover { color: var(--ink); }

/* 教材清单 */
.mnb .kb-books-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; margin-top: 4px; }
.mnb .kb-book-card {
  border: 1.5px solid var(--grid); border-radius: 10px; padding: 14px 16px; background: var(--card);
}
.mnb .kb-book-name { font-size: 14.5px; font-weight: 700; color: var(--ink); margin-bottom: 6px; word-break: break-all; }
.mnb .kb-book-id { font-size: 11.5px; color: var(--ink-soft); font-family: monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 对话 */
.mnb .kb-chat-layout { display: flex; gap: 16px; align-items: stretch; height: calc(100vh - 200px); min-height: 520px; }
.mnb .kb-sessions { width: 224px; flex-shrink: 0; display: flex; flex-direction: column; border-right: 1px solid var(--border-subtle); padding-right: 14px; }
.mnb .kb-session-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }
.mnb .kb-session-item {
  padding: 9px 10px; border-radius: var(--radius-sm); cursor: pointer; border: 1px solid transparent;
  transition: background-color .14s var(--ease-out), border-color .14s var(--ease-out);
}
.mnb .kb-session-item:hover { background: var(--surface-hover); }
.mnb .kb-session-item.active { border-color: var(--border-strong); background: var(--surface-muted); }
.mnb .kb-session-title { font-size: 13px; font-weight: 700; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mnb .kb-session-meta { font-size: 12px; color: var(--ink-soft); margin-top: 2px; }
.mnb .kb-chat-main { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.mnb .kb-messages { flex: 1; overflow-y: auto; padding: 4px 2px 12px; display: flex; flex-direction: column; gap: 16px; min-height: 0; }
.mnb .kb-turn {
  position: relative; display: flex; flex-direction: column; gap: 14px;
  padding-top: 24px; border-top: 2px dashed var(--kb-hr-color);
}
.mnb .kb-turn:first-child { padding-top: 0; border-top: none; }
.mnb .kb-turn-label {
  position: absolute; top: -11px; left: 50%; transform: translateX(-50%);
  background: var(--card); border: 1.5px solid var(--accent-2); border-radius: 999px;
  padding: 1px 14px; font-size: 11.5px; font-weight: 800; color: var(--ai-tag-text);
  letter-spacing: 1px; white-space: nowrap;
}
.mnb .kb-msg { display: flex; flex-direction: column; }
.mnb .kb-msg-role {
  align-self: flex-start; display: inline-flex; align-items: center;
  font-size: 15px; font-weight: 800; letter-spacing: 1px;
  margin-bottom: 6px; padding: 1px 10px; border-radius: 8px;
}
.mnb .kb-msg.user { border-left: 3px solid #1F7A3D; padding-left: 10px; }
.mnb .kb-msg.user .kb-msg-role { color: #1F7A3D; background: #E6F4EA; }
.mnb .kb-msg-user { font-size: 16.5px; line-height: 1.65; font-weight: 700; color: var(--ink); white-space: pre-wrap; }
.mnb .kb-msg.assistant { align-self: stretch; max-width: 860px; border-left: 3px solid var(--margin); padding-left: 10px; }
.mnb .kb-msg.assistant .kb-msg-role { color: var(--margin); background: #FDECEA; }
.mnb .kb-msg.assistant .kb-md { font-size: 16px; line-height: 1.8; color: var(--ink); }
.mnb .kb-thinking { margin-bottom: 6px; font-size: 13px; color: var(--ink-soft); }
.mnb .kb-thinking summary { cursor: pointer; font-weight: 600; }
.mnb .kb-thinking > div { margin-top: 4px; padding: 6px 8px; background: var(--paper); border-radius: 6px; white-space: pre-wrap; max-height: 180px; overflow-y: auto; }
.mnb .kb-streaming-hint { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--ink-soft); margin-top: 4px; }
.mnb .kb-msg-meta { font-size: 12px; color: var(--ink-soft); margin-top: 6px; }
.mnb .kb-composer { display: flex; gap: 10px; align-items: flex-end; border-top: 1px solid var(--border-subtle); padding-top: 12px; margin-top: 8px; flex-shrink: 0; }
.mnb .kb-input {
  flex: 1; min-height: 60px;
  border: 1px solid var(--border-strong); border-bottom-width: 1px; border-radius: var(--radius-md);
  background: var(--card); color: var(--ink); padding: 10px 13px; resize: vertical;
  box-shadow: var(--shadow-sm);
  transition: border-color .15s var(--ease-out), box-shadow .15s var(--ease-out);
}
.mnb .kb-input:focus { border-color: var(--accent-2); box-shadow: 0 0 0 3px rgba(76, 154, 142, 0.15); }
.mnb .kb-input::placeholder { color: var(--pencil); }

/* Markdown 内容 */
.mnb .kb-md > *:first-child { margin-top: 0; }
.mnb .kb-md > *:last-child { margin-bottom: 0; }
.mnb .kb-md .kb-sec-card {
  background: var(--kb-sec-bg);
  border: 1px solid var(--kb-sec-border);
  border-radius: var(--radius-md);
  padding: 15px 18px;
  margin: 0 0 14px;
  box-shadow: var(--kb-sec-shadow);
}
.mnb .kb-md .kb-sec-card:last-child { margin-bottom: 0; }
.mnb .kb-md .kb-sec-card > *:first-child { margin-top: 0; }
.mnb .kb-md .kb-sec-card > *:last-child { margin-bottom: 0; }
.mnb .kb-md p { margin: 0 0 10px; }
.mnb .kb-md h1, .mnb .kb-md h2, .mnb .kb-md h3, .mnb .kb-md h4 { font-weight: 700; line-height: 1.5; color: var(--ink); }
.mnb .kb-md h1 { margin: 22px 0 10px; font-size: 20px; }
.mnb .kb-md h2 { margin: 20px 0 10px; font-size: 18px; padding-left: 10px; border-left: 4px solid var(--accent-2); }
.mnb .kb-md h3, .mnb .kb-md .kb-sec-title {
  margin: 16px 0 10px;
  font-size: 16.5px; font-weight: 700; line-height: 1.55; color: var(--ai-card-title);
  padding: 6px 12px;
  border-left: 4px solid var(--accent-2);
  background: var(--kb-title-bg);
  border-radius: 0 6px 6px 0;
}
.mnb .kb-md .kb-sec-card > .kb-sec-title:first-child,
.mnb .kb-md .kb-sec-card > h3:first-child { margin-top: 0; }
.mnb .kb-md h4 {
  margin: 14px 0 8px; font-size: 15.5px;
  padding-left: 9px; border-left: 3px solid var(--accent-2);
}
.mnb .kb-md hr { border: none; border-top: 2px solid var(--kb-hr-color); margin: 22px 0; }
.mnb .kb-md ul { margin: 0 0 10px; padding-left: 24px; }
.mnb .kb-md ul > li { margin: 4px 0; }
.mnb .kb-md ol {
  list-style: none; padding-left: 0; margin: 10px 0 12px;
  counter-reset: kb-ol;
}
.mnb .kb-md ol > li {
  position: relative; padding-left: 34px; margin: 10px 0;
  counter-increment: kb-ol;
}
.mnb .kb-md ol > li + li {
  padding-top: 10px; border-top: 1px dashed var(--kb-sub-sep);
}
.mnb .kb-md ol > li::before {
  content: counter(kb-ol);
  position: absolute; left: 0; top: 4px;
  min-width: 22px; height: 22px; padding: 0 5px;
  border-radius: 999px;
  background: var(--ai-card-badge-bg); color: #fff;
  font-size: 12px; font-weight: 700; line-height: 1;
  display: inline-flex; align-items: center; justify-content: center;
}
.mnb .kb-md ol > li + li::before { top: 14px; }
.mnb .kb-md ol ol { counter-reset: kb-ol-sub; margin: 6px 0 0; }
.mnb .kb-md ol ol > li { counter-increment: kb-ol-sub; padding-left: 30px; margin: 6px 0; padding-top: 0; border-top: none; }
.mnb .kb-md ol ol > li::before {
  content: counter(kb-ol-sub);
  top: 3px; border-radius: 6px;
  background: var(--ai-sub-badge-bg);
  border: 1px solid var(--ai-sub-badge-border);
  color: var(--ai-sub-badge-text);
}
.mnb .kb-md ol ol > li + li::before { top: 3px; }
.mnb .kb-md li > p { margin: 0 0 4px; }
.mnb .kb-md li > p:last-child { margin-bottom: 0; }
.mnb .kb-md li > ul, .mnb .kb-md li > ol { margin: 4px 0 0; }
.mnb .kb-md .kb-subitem {
  display: flex; align-items: flex-start; gap: 11px;
  margin: 10px 0;
}
.mnb .kb-md .kb-subitem + .kb-subitem {
  margin-top: 12px; padding-top: 12px;
  border-top: 1px dashed var(--kb-sub-sep);
}
.mnb .kb-md .kb-subitem-badge {
  flex-shrink: 0;
  min-width: 26px; height: 24px; padding: 0 6px;
  border-radius: 6px;
  background: var(--ai-sub-badge-bg);
  border: 1px solid var(--ai-sub-badge-border);
  color: var(--ai-sub-badge-text);
  font-size: 14px; font-weight: 700; line-height: 1;
  display: inline-flex; align-items: center; justify-content: center;
  margin-top: 3px;
}
.mnb .kb-md .kb-subitem-body {
  flex: 1; min-width: 0;
  padding-left: 11px;
  border-left: 2px solid var(--ai-sub-guide);
}
.mnb .kb-md .kb-subitem-body > *:first-child { margin-top: 0; }
.mnb .kb-md .kb-subitem-body > *:last-child { margin-bottom: 0; }
.mnb .kb-md .kb-subitem-body p { margin: 0 0 8px; }
.mnb .kb-md .kb-callout-warn {
  background: var(--kb-warn-bg);
  border: 1px solid var(--kb-warn-border);
  border-left: 4px solid var(--kb-warn-border);
  border-radius: 7px;
  padding: 9px 13px;
  color: var(--kb-warn-text);
  margin: 10px 0;
}
.mnb .kb-md .kb-callout-tip {
  background: var(--ai-card-bg);
  border: 1px solid var(--ai-card-border);
  border-left: 4px solid var(--ai-card-accent);
  border-radius: 7px;
  padding: 9px 13px;
  color: var(--ai-card-text);
  margin: 10px 0;
}
.mnb .kb-md .kb-callout-concl {
  background: var(--ai-concl-bg);
  border: 1px solid var(--ai-concl-border);
  border-left: 4px solid var(--accent-2-deep);
  border-radius: 7px;
  padding: 9px 13px;
  color: var(--ai-concl-text);
  margin: 12px 0 4px;
}
.mnb .kb-md .kb-callout-concl strong { color: var(--ai-concl-strong); }
.mnb .kb-md .kb-source-note {
  font-size: 14px;
  color: var(--ink-soft);
  line-height: 1.65;
}
.mnb .kb-md code { background: var(--paper); padding: 1px 5px; border-radius: 4px; font-size: 14px; font-family: monospace; }
.mnb .kb-md pre { background: var(--paper); padding: 10px 12px; border-radius: 8px; overflow-x: auto; margin: 0 0 10px; }
.mnb .kb-md pre code { background: none; padding: 0; }
.mnb .kb-md blockquote {
  border-left: 3.5px solid var(--accent-2);
  background: var(--kb-quote-bg);
  border-radius: 0 8px 8px 0;
  margin: 0 0 12px;
  padding: 9px 14px;
  color: var(--ink);
}
.mnb .kb-md blockquote > :last-child { margin-bottom: 0; }
.mnb .kb-md table { border-collapse: collapse; margin: 0 0 10px; font-size: 15px; display: block; width: max-content; max-width: 100%; overflow-x: auto; }
.mnb .kb-md th, .mnb .kb-md td { border: 1px solid var(--grid); padding: 7px 12px; text-align: left; vertical-align: middle; }
.mnb .kb-md th { background: var(--surface-muted); font-weight: 700; white-space: nowrap; }
.mnb .kb-md tr:nth-child(even) td { background: var(--paper); }
.mnb .kb-md a { color: var(--accent-2); }
.mnb .kb-md img { max-width: 100%; border-radius: 6px; }
.mnb .kb-md .katex { font-size: 1.15em; }
.mnb .kb-md .katex-display { margin: 14px 0; overflow-x: auto; overflow-y: hidden; }

/* 关联教材原图：缩略图一行（横向滚动），点击放大 + 左右翻页 */
.mnb .kb-textbook-images { margin-top: 10px; }
.mnb .kb-textbook-images-head {
  display: flex; align-items: center; gap: 5px;
  font-size: 12px; font-weight: 700; color: var(--ink-soft); margin-bottom: 6px;
}
.mnb .kb-thumb-strip {
  display: flex; flex-direction: row; flex-wrap: nowrap; gap: 8px;
  overflow-x: auto; padding-bottom: 6px;
}
.mnb .kb-thumb {
  flex: 0 0 auto; width: 96px; padding: 0; border: 1.5px solid var(--grid);
  border-radius: 8px; background: var(--card); cursor: zoom-in; overflow: hidden;
  font-family: inherit; text-align: center;
}
.mnb .kb-thumb:hover { border-color: var(--accent-2); box-shadow: 0 2px 8px var(--shadow); }
.mnb .kb-thumb img {
  display: block; width: 96px; height: 120px; object-fit: cover; object-position: top;
}
.mnb .kb-thumb-label {
  display: block; font-size: 12px; color: var(--ink-soft); padding: 3px 4px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* 导入 */
.mnb .kb-build-layout { display: flex; gap: 20px; align-items: flex-start; flex-wrap: wrap; }
.mnb .kb-build-form { flex: 1; min-width: 320px; }
.mnb .kb-build-progress { flex: 1; min-width: 320px; border-left: 1px dashed var(--grid); padding-left: 20px; }

/* 表单分区：教材文件 / 教材信息 / 高级选项 */
.mnb .kb-form-section { margin-bottom: 16px; }
.mnb .kb-form-section-title {
  font-family: "Songti SC", "STSong", serif;
  font-size: 13.5px; font-weight: 700; color: var(--ink);
  margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px dashed var(--grid);
}
.mnb .kb-form-advanced { margin-bottom: 14px; }
.mnb .kb-field-hint { font-size: 11.5px; color: var(--ink-soft); margin-top: 6px; line-height: 1.5; }

/* 路径行：输入框占满、按钮不被压缩 */
.mnb .kb-path-row { display: flex; gap: 10px; align-items: flex-end; }
.mnb .kb-path-row > input[type="text"] { flex: 1; min-width: 0; }
.mnb .kb-path-row > .kb-btn { flex-shrink: 0; }

/* 教材信息：显名自适应 + 页码固定窄列 + 学科一列，底部基线对齐 */
.mnb .kb-form-grid {
  display: grid; gap: 10px 14px; align-items: end;
  grid-template-columns: minmax(0, 1fr) 84px 84px 112px;
}
.mnb .kb-form-grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.mnb .kb-form-grid .field { margin-bottom: 0; }
.mnb .kb-select {
  width: 100%; padding: 7px 9px; border: 1.5px solid var(--grid); border-radius: 8px;
  background: var(--card); font-family: inherit; font-size: 14px; color: var(--ink);
  outline: none; cursor: pointer;
}
.mnb .kb-select:focus { border-color: var(--margin); }
.mnb .kb-estimate { margin-top: 14px; border: 1.5px solid var(--grid); border-radius: 10px; padding: 12px 14px; background: var(--paper); }
.mnb .kb-estimate-title { font-size: 12.5px; font-weight: 700; color: var(--ink-soft); margin-bottom: 8px; }
.mnb .kb-estimate-grid { display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 13px; color: var(--ink); }
.mnb .kb-estimate-grid b { color: var(--margin); }
.mnb .kb-estimate-total { width: 100%; margin-top: 4px; }
.mnb .kb-hint { font-size: 12px; color: #a97f12; margin-top: 8px; }
.mnb .kb-notice { font-size: 12.5px; color: var(--accent-2); margin-top: 10px; font-weight: 600; }
.mnb .kb-status-line { font-size: 13px; margin-bottom: 10px; }
.mnb .kb-status-badge {
  display: inline-block; font-size: 11.5px; font-weight: 700; border-radius: 999px; padding: 2px 10px;
  border: 1.5px solid currentColor; text-transform: uppercase;
}
.mnb .kb-status-badge.running { color: #3b6cc4; background: #EAF1FC; }
.mnb .kb-status-badge.queued { color: #7b8494; background: #F1F2F5; }
.mnb .kb-status-badge.done { color: #1f8a55; background: #E9F7EF; }
.mnb .kb-status-badge.failed { color: var(--margin); background: #FBECEC; }
.mnb .kb-status-badge.cancelled { color: #a97f12; background: #FBF3DC; }
.mnb .kb-progress { margin-bottom: 12px; }
.mnb .kb-progress-head { display: flex; justify-content: space-between; font-size: 12.5px; color: var(--ink-soft); margin-bottom: 4px; }
.mnb .kb-progress-track { height: 8px; border-radius: 999px; background: var(--grid); overflow: hidden; }
.mnb .kb-progress-fill { height: 100%; background: var(--accent-2); border-radius: 999px; transition: width 0.3s ease; }
.mnb .kb-progress-fill.active { background: linear-gradient(90deg, var(--accent-2), #6fb8ac); }
.mnb .kb-log { margin-top: 12px; max-height: 260px; overflow-y: auto; background: #2b2b2b; border-radius: 8px; padding: 10px 12px; }
.mnb .kb-log-line { font-family: monospace; font-size: 11.5px; color: #d7d7d7; line-height: 1.5; white-space: pre-wrap; word-break: break-all; }
.mnb .kb-tasks-history { margin-top: 8px; }
.mnb .kb-task-row {
  display: flex; align-items: center; gap: 10px; padding: 7px 8px; border-radius: 7px; cursor: pointer; font-size: 12.5px;
}
.mnb .kb-task-row:hover { background: var(--paper); }
.mnb .kb-task-id { font-family: monospace; color: var(--ink-soft); flex-shrink: 0; }
.mnb .kb-task-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); }
.mnb .kb-task-time { color: var(--ink-soft); flex-shrink: 0; }

/* 本机文件选择弹窗 */
.mnb .kb-picker { max-width: 780px; display: flex; flex-direction: column; overflow: hidden; }
.mnb .kb-picker h2 { margin-bottom: 12px; }
.mnb .kb-picker-bar { display: flex; gap: 8px; align-items: flex-end; margin-bottom: 10px; }
.mnb .kb-picker-bar > .kb-btn { flex-shrink: 0; }
.mnb .kb-picker-bar > input[type="text"] {
  flex: 1; min-width: 0; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px;
}
.mnb .kb-picker-body { display: flex; gap: 12px; min-height: 280px; max-height: 50vh; }
.mnb .kb-picker-side {
  width: 136px; flex-shrink: 0; overflow-y: auto; padding-right: 10px;
  border-right: 1px dashed var(--grid); display: flex; flex-direction: column; gap: 4px;
}
.mnb .kb-picker-side-title {
  font-size: 11.5px; font-weight: 700; color: var(--ink-soft); letter-spacing: .5px; margin-bottom: 2px;
}
.mnb .kb-picker-drive {
  display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: 7px;
  border: 1.5px solid transparent; background: none; cursor: pointer; text-align: left;
  color: var(--ink); font-family: inherit; font-size: 13px; font-weight: 600;
}
.mnb .kb-picker-drive:hover { background: var(--paper); }
.mnb .kb-picker-drive.active { border-color: var(--ink); background: var(--paper); }
.mnb .kb-picker-list { flex: 1; min-width: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.mnb .kb-picker-row {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 9px;
  border: 1.5px solid transparent; border-radius: 7px; background: none; cursor: pointer;
  color: var(--ink); font-family: inherit; font-size: 13.5px; text-align: left;
}
.mnb .kb-picker-row:hover { background: var(--paper); }
.mnb .kb-picker-row.selected { border-color: var(--accent-2); background: #EAF4F1; }
.mnb .kb-picker-icon { flex-shrink: 0; color: var(--ink-soft); }
.mnb .kb-picker-row.dir .kb-picker-icon { color: #c99a2e; }
.mnb .kb-picker-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mnb .kb-picker-size { flex-shrink: 0; font-size: 11.5px; color: var(--ink-soft); }
.mnb .kb-picker-arrow { flex-shrink: 0; color: var(--ink-soft); }
.mnb .kb-picker-hint { display: flex; align-items: center; gap: 6px; padding: 14px 10px; font-size: 12.5px; color: var(--ink-soft); }
.mnb .kb-picker-hint.error { color: var(--margin); }
.mnb .kb-picker-foot {
  display: flex; align-items: center; gap: 10px; margin-top: 14px;
  border-top: 1px dashed var(--grid); padding-top: 12px;
}
.mnb .kb-picker-foot > .kb-btn { flex-shrink: 0; }
.mnb .kb-picker-selected {
  flex: 1; min-width: 0; font-family: ui-monospace, Consolas, monospace; font-size: 12px;
  color: var(--ink-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
@media (max-width: 720px) {
  .mnb .kb-chat-layout { flex-direction: column; height: auto; min-height: 0; }
  .mnb .kb-messages { max-height: 60vh; }
  .mnb .kb-sessions { width: 100%; border-right: none; padding-right: 0; border-bottom: 1px dashed var(--grid); padding-bottom: 12px; max-height: 200px; }
  .mnb .kb-build-progress { border-left: none; padding-left: 0; border-top: 1px dashed var(--grid); padding-top: 16px; }
  /* 窄屏：教材信息改为两列，路径行按钮单独一行 */
  .mnb .kb-form-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .mnb .kb-grid-name { grid-column: 1 / -1; }
  .mnb .kb-path-row { flex-wrap: wrap; }
  .mnb .kb-path-row > input[type="text"] { flex: 1 1 100%; }
  .mnb .kb-picker-body { flex-direction: column; max-height: 56vh; }
  .mnb .kb-picker-side {
    width: 100%; border-right: none; padding-right: 0;
    border-bottom: 1px dashed var(--grid); padding-bottom: 8px;
    flex-direction: row; flex-wrap: wrap; gap: 6px; max-height: 92px;
  }
}

/* ===== 静夜星墨深色模式（midnight）全站护眼细化 ===== */
.mnb[data-theme='midnight'] .modal-overlay { background: rgba(4, 8, 18, 0.72); }
.mnb[data-theme='midnight'] .card-thumb img,
.mnb[data-theme='midnight'] .scan-card .thumb img,
.mnb[data-theme='midnight'] .detail-img-card img,
.mnb[data-theme='midnight'] .solution-img-wrapper img {
  filter: brightness(0.92) contrast(1.03);
  transition: filter .18s ease;
}
.mnb[data-theme='midnight'] .card:hover .card-thumb img,
.mnb[data-theme='midnight'] .scan-card:hover .thumb img,
.mnb[data-theme='midnight'] .detail-img-card:hover img,
.mnb[data-theme='midnight'] .solution-img-wrapper:hover img {
  filter: none;
}
.mnb[data-theme='midnight'] .solution-rich-editor [style*="color: #253654"],
.mnb[data-theme='midnight'] .solution-rich-editor [style*="color: rgb(37, 54, 84)"] {
  color: var(--ink) !important;
}
.mnb[data-theme='midnight'] .solution-rich-editor [style*="background-color: #FFF0A8"],
.mnb[data-theme='midnight'] .solution-rich-editor [style*="background-color: rgb(255, 240, 168)"],
.mnb[data-theme='midnight'] .solution-rich-editor mark {
  color: #1E293B !important;
}
.mnb[data-theme='midnight'] .mastery-option.active {
  background: rgba(45, 212, 191, 0.14);
}
.mnb[data-theme='midnight'] .focus-btn.active {
  background: rgba(245, 158, 11, 0.16); border-color: #F59E0B; color: #FCD34D;
}
.mnb[data-theme='midnight'] .card-reminder {
  background: rgba(248, 113, 113, 0.14); border-color: rgba(248, 113, 113, 0.35); color: #FCA5A5;
}
.mnb[data-theme='midnight'] .similar-mode-badge.smart {
  background: rgba(45, 212, 191, 0.14); color: #5EEAD4;
}
.mnb[data-theme='midnight'] .similar-mode-badge.degraded {
  background: rgba(248, 113, 113, 0.14); color: #FCA5A5;
}
.mnb[data-theme='midnight'] .similar-degraded-banner {
  background: rgba(245, 158, 11, 0.14); border-color: rgba(245, 158, 11, 0.38); color: #FDE68A;
}
.mnb[data-theme='midnight'] .similar-kind.same { color: #6EE7B7; background: rgba(16, 185, 129, 0.16); }
.mnb[data-theme='midnight'] .similar-kind.variant { color: #FCD34D; background: rgba(245, 158, 11, 0.16); }
.mnb[data-theme='midnight'] .similar-kind.similar { color: #93C5FD; background: rgba(59, 130, 246, 0.16); }
.mnb[data-theme='midnight'] .similar-kind.weak { color: #CBD5E1; background: rgba(148, 163, 184, 0.16); }
.mnb[data-theme='midnight'] .kb-banner.ok {
  color: #6EE7B7; background: rgba(16, 185, 129, 0.14); border-color: rgba(16, 185, 129, 0.35);
}
.mnb[data-theme='midnight'] .kb-banner.error {
  color: #FCA5A5; background: rgba(248, 113, 113, 0.14); border-color: rgba(248, 113, 113, 0.35);
}
.mnb[data-theme='midnight'] .kb-banner.info {
  color: var(--ink-soft); background: var(--surface-muted);
}
.mnb[data-theme='midnight'] .kb-turn-label {
  background: #162B38; color: #5EEAD4; border-color: var(--accent-2);
}
.mnb[data-theme='midnight'] .kb-msg.user { border-left-color: #34D399; }
.mnb[data-theme='midnight'] .kb-msg.user .kb-msg-role { color: #6EE7B7; background: rgba(16, 185, 129, 0.15); }
.mnb[data-theme='midnight'] .kb-msg.assistant .kb-msg-role { color: #FCA5A5; background: rgba(248, 113, 113, 0.14); }
.mnb[data-theme='midnight'] .kb-picker-row.selected { background: rgba(45, 212, 191, 0.14); }
.mnb[data-theme='midnight'] .kb-status-badge.running { color: #93C5FD; background: rgba(59, 130, 246, 0.16); }
.mnb[data-theme='midnight'] .kb-status-badge.queued { color: #CBD5E1; background: rgba(148, 163, 184, 0.16); }
.mnb[data-theme='midnight'] .kb-status-badge.done { color: #6EE7B7; background: rgba(16, 185, 129, 0.16); }
.mnb[data-theme='midnight'] .kb-status-badge.failed { color: #FCA5A5; background: rgba(248, 113, 113, 0.16); }
.mnb[data-theme='midnight'] .kb-status-badge.cancelled { color: #FCD34D; background: rgba(245, 158, 11, 0.16); }
.mnb[data-theme='midnight'] .zoom-preview-scroll {
  background: repeating-conic-gradient(#141E30 0% 25%, #19243A 0% 50%) 0 0 / 20px 20px;
}
.mnb[data-theme='midnight'] .detail-resize-handle.se::after {
  background: linear-gradient(135deg,
    transparent 0 42%, rgba(226, 234, 246, 0.4) 42% 54%,
    transparent 54% 72%, rgba(226, 234, 246, 0.4) 72% 84%, transparent 84%);
}

/* ===== 组题模式 & 题集训练（Practice Sets）===== */
.mnb .pick-mode-btn,
.mnb .smart-pick-btn {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 6px 12px; border-radius: 8px;
  border: 1.5px solid var(--accent-2);
  background: var(--card); color: var(--accent-2-ink);
  font-size: 13px; font-weight: 700; cursor: pointer;
  transition: all .15s ease;
}
.mnb .pick-mode-btn:hover,
.mnb .smart-pick-btn:hover {
  background: var(--ai-card-bg);
}
.mnb .pick-mode-btn.active {
  background: var(--accent-2); color: #fff;
}
.mnb .date-section-pick-btn {
  margin-left: auto;
  padding: 2px 10px; border-radius: 999px;
  border: 1px solid var(--accent-2);
  background: var(--card); color: var(--accent-2-ink);
  font-size: 12px; font-weight: 600; cursor: pointer;
}
.mnb .date-section-pick-btn:hover { background: var(--ai-card-bg); }
.mnb .card.selectable { cursor: pointer; position: relative; }
.mnb .card.selectable.selected {
  border-color: var(--accent-2);
  box-shadow: 0 0 0 2.5px var(--accent-2), 0 8px 20px var(--shadow);
}
.mnb .card-pick-badge {
  position: absolute; top: 8px; left: 8px; z-index: 4;
  min-width: 24px; height: 24px; padding: 0 6px;
  border-radius: 999px;
  border: 2px solid var(--accent-2);
  background: rgba(255, 255, 255, 0.92);
  color: var(--accent-2-ink);
  font-size: 11.5px; font-weight: 800;
  display: inline-flex; align-items: center; justify-content: center;
}
.mnb .card-pick-badge.checked {
  background: var(--accent-2); color: #fff; border-color: #fff;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.22);
}
.mnb .card-pick-detail-btn {
  position: absolute; top: 8px; right: 8px; z-index: 4;
  padding: 2px 8px; border-radius: 6px;
  border: 1px solid var(--panel-border);
  background: rgba(255, 255, 255, 0.92); color: #1f2937;
  font-size: 11px; font-weight: 700; cursor: pointer;
}
.mnb .card-pick-detail-btn:hover { background: var(--accent-2); color: #fff; border-color: var(--accent-2); }

/* 错题库底部悬浮组题篮 */
.mnb .library-main.has-pick-dock {
  padding-bottom: 92px;
}
.mnb .pick-basket-dock {
  position: fixed;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  width: min(980px, calc(100vw - 40px));
  z-index: 800;
  background: var(--card);
  border: 2px solid var(--accent-2);
  border-radius: 14px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.22);
  overflow: hidden;
}
.mnb .pick-basket-bar {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; flex-wrap: wrap;
  padding: 10px 16px;
}
.mnb .pick-basket-summary {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  font-size: 13.5px; color: var(--ink);
}
.mnb .pick-basket-thumbs {
  display: inline-flex; align-items: center; gap: 4px;
}
.mnb .pick-basket-thumbs img {
  width: 28px; height: 28px; object-fit: cover;
  border-radius: 5px; border: 1px solid var(--grid); background: var(--img-frame-bg);
}
.mnb .pick-basket-actions {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
}
.mnb .pick-basket-append-select {
  padding: 5px 8px; border-radius: 7px;
  border: 1.5px solid var(--panel-border);
  background: var(--paper); color: var(--ink); font-size: 12.5px;
}
.mnb .pick-basket-drawer {
  border-top: 1px dashed var(--grid);
  max-height: 220px; overflow-y: auto;
  padding: 10px 16px;
  display: flex; flex-direction: column; gap: 6px;
  background: var(--surface-soft);
}
.mnb .pick-basket-row {
  display: flex; align-items: center; gap: 10px;
  padding: 5px 8px; border-radius: 8px;
  background: var(--card); border: 1px solid var(--grid);
}
.mnb .pick-basket-row img {
  width: 38px; height: 30px; object-fit: cover; border-radius: 4px;
}
.mnb .pick-basket-row-title {
  flex: 1; min-width: 0; font-size: 13px; color: var(--ink);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* 题集主页面布局 */
.mnb .ps-panel { padding: 0; overflow: hidden; }
.mnb .ps-layout {
  display: flex; min-height: calc(100vh - 110px); max-height: calc(100vh - 96px);
}
.mnb .ps-sidebar {
  width: 296px; flex-shrink: 0;
  border-right: 1px solid var(--border-subtle);
  background: var(--surface-soft);
  display: flex; flex-direction: column; gap: 10px;
  padding: 14px 12px; overflow: hidden;
}
.mnb .ps-sidebar-head {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
}
.mnb .ps-sidebar-title {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: var(--text-heading); font-weight: 800; color: var(--ink);
}
.mnb .ps-sidebar-actions { display: inline-flex; gap: 5px; }
.mnb .ps-mini-btn {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 5px 9px; border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle); background: var(--card);
  color: var(--ink-soft); font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  transition: background-color .14s var(--ease-out), border-color .14s var(--ease-out), color .14s var(--ease-out);
}
.mnb .ps-mini-btn:hover:not(.primary) { border-color: var(--border-strong); color: var(--ink); background: var(--surface-hover); }
.mnb .ps-mini-btn.primary {
  background: var(--accent-2-deep); border-color: var(--accent-2-deep); color: #fff; font-weight: 700;
}
.mnb .ps-sidebar-search {
  position: relative; display: flex; align-items: center;
}
.mnb .ps-search-icon {
  position: absolute; left: 9px; color: var(--pencil); pointer-events: none;
}
.mnb .ps-sidebar-search input {
  width: 100%; padding: 6px 26px 6px 28px;
  border: 1px solid var(--border-subtle); border-radius: var(--radius-sm);
  background: var(--card); color: var(--ink); font-size: var(--text-sm);
}
.mnb .ps-clear-x {
  position: absolute; right: 6px; border: none; background: transparent;
  color: var(--ink-soft); cursor: pointer; padding: 2px;
}
.mnb .ps-filter-pills { display: flex; flex-wrap: wrap; gap: 5px; }
.mnb .ps-filter-pills.subtle .ps-chip { font-size: 12px; padding: 2px 8px; }
.mnb .ps-chip {
  padding: 4px 10px; border-radius: 999px;
  border: 1px solid var(--border-subtle); background: var(--card);
  color: var(--ink-soft); font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  transition: background-color .14s var(--ease-out), border-color .14s var(--ease-out), color .14s var(--ease-out);
}
.mnb .ps-chip:hover:not(.active) { border-color: var(--border-strong); color: var(--ink); background: var(--surface-hover); }
.mnb .ps-chip.active {
  background: var(--accent-2-deep); border-color: var(--accent-2-deep); color: #fff;
}
.mnb .ps-set-list {
  flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 5px;
  padding-right: 2px;
}
.mnb .ps-set-card {
  text-align: left; width: 100%;
  padding: 10px 11px; border-radius: var(--radius-sm);
  border: 1px solid transparent; background: transparent;
  color: var(--ink); cursor: pointer;
  transition: background-color .15s var(--ease-out), border-color .15s var(--ease-out), box-shadow .15s var(--ease-out);
  display: flex; flex-direction: column; gap: 6px;
}
.mnb .ps-set-card:hover { background: var(--surface-hover); }
.mnb .ps-set-card.active {
  border-color: var(--border-strong);
  background: var(--card);
  box-shadow: var(--shadow-sm);
}
.mnb .ps-set-card-top {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
}
.mnb .ps-set-card-name {
  font-size: 13.5px; font-weight: 700; color: var(--ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .ps-status-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.mnb .ps-status-dot.not-started { background: #94a3b8; }
.mnb .ps-status-dot.in-progress { background: #f59e0b; }
.mnb .ps-status-dot.completed { background: #22c55e; }
.mnb .ps-set-card-badges {
  display: flex; align-items: center; gap: 5px; flex-wrap: wrap; font-size: 11px;
}
.mnb .ps-subj-badge {
  padding: 1px 6px; border-radius: 5px;
  background: var(--tag-bg); border: 1px solid var(--tag-border); color: var(--tag-text);
  font-size: 11px; font-weight: 700;
}
.mnb .ps-subj-badge.lg { font-size: 12px; padding: 2px 9px; }
.mnb .ps-src-badge {
  padding: 1px 6px; border-radius: 5px; font-size: 11px; font-weight: 700;
}
.mnb .ps-src-badge.manual { background: var(--surface-muted); color: var(--ink-soft); }
.mnb .ps-src-badge.smart { background: var(--ai-card-q-bg); color: var(--ai-tag-text); }
.mnb .ps-src-badge.retry { background: var(--ai-sub-badge-bg); color: var(--ai-sub-badge-text); border: 1px solid var(--ai-sub-badge-border); }
.mnb .ps-set-progress-row { display: flex; align-items: center; gap: 8px; }
.mnb .ps-progress-bar {
  flex: 1; height: 5px; border-radius: 999px; background: var(--grid); overflow: hidden;
}
.mnb .ps-progress-fill { height: 100%; background: var(--accent-2); border-radius: 999px; }
.mnb .ps-progress-text { font-size: 11px; font-weight: 700; color: var(--accent-2-ink); }
.mnb .ps-set-card-date { font-size: 11px; color: var(--ink-soft); }

/* 右侧主区 */
.mnb .ps-main {
  flex: 1; min-width: 0; overflow-y: auto; padding: 18px 22px; position: relative;
}
.mnb .ps-toast {
  position: sticky; top: 0; z-index: 10; margin-bottom: 10px;
  padding: 7px 14px; border-radius: 8px;
  background: var(--accent-2); color: #fff; font-size: 13px; font-weight: 600;
  width: fit-content; box-shadow: 0 4px 12px var(--shadow);
}
.mnb .ps-empty-side, .mnb .ps-empty-main {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; color: var(--ink-soft); gap: 8px; padding: 28px 16px;
}
.mnb .ps-empty-main { min-height: 420px; }
.mnb .ps-empty-main h3 { margin: 4px 0 0; color: var(--ink); font-size: 19px; }
.mnb .ps-empty-actions { display: flex; gap: 10px; margin-top: 8px; }
.mnb .ps-center-hint {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 28px 12px; color: var(--ink-soft); font-size: 13.5px;
}
.mnb .ps-muted { color: var(--ink-soft); font-size: 12px; }
.mnb .ps-ml-auto { margin-left: auto; }
.mnb .ps-error-bar {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 12px; border-radius: 8px;
  background: rgba(214, 69, 69, 0.10); color: var(--margin); font-size: 13px;
}
.mnb .ps-icon-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; border-radius: 6px;
  border: 1px solid var(--grid); background: var(--card); color: var(--ink-soft);
  cursor: pointer;
}
.mnb .ps-icon-btn:hover:not(:disabled) { border-color: var(--accent-2); color: var(--accent-2-ink); }
.mnb .ps-icon-btn.danger:hover:not(:disabled) { border-color: var(--margin); color: var(--margin); }
.mnb .ps-icon-btn:disabled { opacity: 0.4; cursor: default; }
.mnb .ps-btn-sm { padding: 6px 12px; font-size: 12.5px; }
.mnb .ps-btn-xs { padding: 4px 9px; font-size: 12px; }
.mnb .ps-danger-btn:hover { border-color: var(--margin); color: var(--margin); }

/* 总览视图 */
.mnb .ps-ov-header {
  display: flex; align-items: flex-start; justify-content: space-between;
  gap: 14px; flex-wrap: wrap;
  padding-bottom: 14px; border-bottom: 1px solid var(--border-subtle); margin-bottom: 14px;
}
.mnb .ps-ov-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mnb .ps-ov-title-row h2 { margin: 0; font-size: 20px; color: var(--ink); }
.mnb .ps-ov-desc { margin: 6px 0 0; font-size: 13px; color: var(--ink-soft); }
.mnb .ps-ov-meta { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 6px; font-size: 12px; color: var(--ink-soft); }
.mnb .ps-ov-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mnb .ps-edit-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mnb .ps-missing-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 12px; border-radius: 8px; margin-bottom: 12px;
  background: var(--kb-warn-bg); border: 1px solid var(--kb-warn-border); color: var(--kb-warn-text);
  font-size: 13px;
}
.mnb .ps-missing-banner span { display: inline-flex; align-items: center; gap: 6px; }
.mnb .ps-rounds-section { margin-bottom: 14px; }
.mnb .ps-rounds-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  font-size: 13px; font-weight: 700; color: var(--ink); margin-bottom: 8px;
}
.mnb .ps-retry-btn {
  padding: 4px 10px; border-radius: 7px;
  border: 1px solid var(--ai-sub-badge-border);
  background: var(--ai-sub-badge-bg); color: var(--ai-sub-badge-text);
  font-size: 12px; font-weight: 700; cursor: pointer;
}
.mnb .ps-rounds-strip { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; }
.mnb .ps-round-chip {
  flex-shrink: 0; display: flex; flex-direction: column; gap: 2px;
  padding: 7px 12px; border-radius: 9px; text-align: left;
  border: 1.5px solid var(--grid); background: var(--card); color: var(--ink);
  font-size: 12px; cursor: pointer;
}
.mnb .ps-round-chip.active {
  border-color: var(--accent-2); background: var(--ai-card-bg);
}
.mnb .ps-items-list { display: flex; flex-direction: column; gap: 8px; }
.mnb .ps-item-row {
  display: flex; align-items: center; gap: 12px;
  padding: 10px 12px; border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle); background: var(--card);
  cursor: pointer; transition: border-color .15s var(--ease-out), box-shadow .15s var(--ease-out);
}
.mnb .ps-item-row:hover { border-color: var(--border-strong); box-shadow: var(--shadow-sm); }
.mnb .ps-item-row.missing { opacity: 0.7; cursor: default; background: var(--surface-muted); }
.mnb .ps-item-num {
  flex-shrink: 0; min-width: 30px; font-weight: 800; font-size: 13px; color: var(--accent-2-ink);
}
.mnb .ps-item-thumb {
  width: 64px; height: 48px; object-fit: cover; border-radius: 6px;
  border: 1px solid var(--grid); background: var(--img-frame-bg); flex-shrink: 0;
}
.mnb .ps-item-info { flex: 1; min-width: 0; }
.mnb .ps-item-title {
  font-size: 14px; font-weight: 700; color: var(--ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .ps-item-meta {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-top: 4px; font-size: 12px; color: var(--ink-soft);
}
.mnb .ps-item-mastery { display: inline-flex; align-items: center; gap: 4px; }
.mnb .ps-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.mnb .ps-mini-tag {
  padding: 1px 6px; border-radius: 5px;
  background: var(--tag-bg); color: var(--tag-text); font-size: 11px;
}
.mnb .ps-ans-badge {
  flex-shrink: 0; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 700;
}
.mnb .ps-ans-badge.correct { background: rgba(46, 158, 91, 0.14); color: #1f7a3d; }
.mnb .ps-ans-badge.wrong { background: var(--ai-sub-badge-bg); color: var(--ai-sub-badge-text); }
.mnb .ps-ans-badge.todo { background: var(--surface-muted); color: var(--ink-soft); }
.mnb .ps-item-ops { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
.mnb .ps-missing-text { flex: 1; font-size: 13px; color: var(--ink-soft); }

/* 沉浸式训练模式 */
.mnb .ps-train-topbar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding-bottom: 10px; border-bottom: 1px solid var(--grid); margin-bottom: 10px;
}
.mnb .ps-train-title { display: inline-flex; align-items: center; gap: 8px; font-size: 14.5px; color: var(--ink); }
.mnb .ps-train-tools { display: inline-flex; align-items: center; gap: 6px; }
.mnb .ps-timer {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 4px 10px; border-radius: 999px;
  background: var(--surface-muted); color: var(--ink);
  font-family: ui-monospace, Consolas, monospace; font-size: 13px; font-weight: 700;
}
.mnb .ps-timer.paused { opacity: 0.6; }
.mnb .ps-train-jumpbar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
.mnb .ps-jump-pill {
  min-width: 28px; height: 28px; padding: 0 7px; border-radius: 7px;
  border: 1.5px solid var(--grid); background: var(--card); color: var(--ink-soft);
  font-size: 12.5px; font-weight: 700; cursor: pointer;
}
.mnb .ps-jump-pill.correct { background: rgba(46, 158, 91, 0.16); border-color: #2E9E5B; color: #1f7a3d; }
.mnb .ps-jump-pill.wrong { background: var(--ai-sub-badge-bg); border-color: var(--ai-sub-badge-border); color: var(--ai-sub-badge-text); }
.mnb .ps-jump-pill.active { box-shadow: 0 0 0 2px var(--accent-2); border-color: var(--accent-2); }
.mnb .ps-train-workspace {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); gap: 16px;
}
.mnb .ps-train-img-box {
  position: relative; border-radius: 10px; overflow: hidden;
  border: 1.5px solid var(--grid); background: var(--img-frame-bg);
  padding: 10px; cursor: zoom-in; display: flex; align-items: center; justify-content: center;
  min-height: 280px; max-height: 520px;
}
.mnb .ps-train-img-box img { max-width: 100%; max-height: 490px; object-fit: contain; }
.mnb .ps-img-tip {
  position: absolute; right: 8px; bottom: 8px;
  padding: 2px 8px; border-radius: 999px; font-size: 11px;
  background: rgba(15, 23, 42, 0.62); color: #fff;
}
.mnb .ps-train-meta-fold { margin-top: 10px; }
.mnb .ps-fold-btn {
  border: none; background: transparent; color: var(--accent-2-ink);
  font-size: 12.5px; font-weight: 700; cursor: pointer; padding: 2px 0;
}
.mnb .ps-train-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; align-items: center; }
.mnb .ps-diff-label { font-size: 12px; color: #d9a013; font-weight: 700; }
.mnb .ps-train-right { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.mnb .ps-spoiler-card {
  border: 1.5px solid var(--grid); border-radius: 10px;
  background: var(--card); padding: 12px 14px; min-height: 220px;
  display: flex; flex-direction: column; gap: 10px;
}
.mnb .ps-spoiler-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.mnb .ps-active-hint { border-color: var(--ai-sub-badge-border); background: var(--ai-sub-badge-bg); color: var(--ai-sub-badge-text); }
.mnb .ps-active-sol { border-color: var(--accent-2); background: var(--ai-card-bg); color: var(--accent-2-ink); }
.mnb .ps-spoiler-mask {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; padding: 28px 16px; border-radius: 8px;
  background: var(--surface-soft); border: 1.5px dashed var(--grid); color: var(--ink-soft);
}
.mnb .ps-spoiler-mask p { margin: 0 0 4px; font-size: 14px; font-weight: 700; color: var(--ink); }
.mnb .ps-spoiler-mask span { font-size: 12.5px; }
.mnb .ps-hint-box {
  padding: 12px 14px; border-radius: 8px;
  background: var(--ai-sub-badge-bg); border: 1px solid var(--ai-sub-badge-border);
  color: var(--ai-sub-badge-text); display: flex; flex-direction: column; gap: 8px; font-size: 14px; line-height: 1.65;
}
.mnb .ps-hint-row { display: flex; align-items: flex-start; gap: 8px; }
.mnb .ps-hint-label {
  flex-shrink: 0; padding: 1px 6px; border-radius: 4px; font-size: 11px; font-weight: 700;
  background: rgba(255, 255, 255, 0.7);
}
.mnb .ps-sol-box { max-height: 460px; overflow-y: auto; }
.mnb .ps-judge-card {
  border: 1.5px solid var(--grid); border-radius: 10px;
  background: var(--card); padding: 12px 14px; display: flex; flex-direction: column; gap: 10px;
}
.mnb .ps-judge-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.mnb .ps-judge-btn {
  padding: 11px 14px; border-radius: 9px; font-size: 14.5px; font-weight: 800;
  border: 2px solid var(--grid); background: var(--surface-soft); color: var(--ink);
  cursor: pointer; transition: all .15s ease;
}
.mnb .ps-judge-btn.correct.selected,
.mnb .ps-judge-btn.correct:hover {
  border-color: #2E9E5B; background: rgba(46, 158, 91, 0.14); color: #166534;
}
.mnb .ps-judge-btn.wrong.selected,
.mnb .ps-judge-btn.wrong:hover {
  border-color: var(--ai-sub-badge-border); background: var(--ai-sub-badge-bg); color: var(--ai-sub-badge-text);
}
.mnb .ps-mastery-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
.mnb .ps-mastery-pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 9px; border-radius: 999px;
  border: 1px solid var(--grid); background: var(--paper); color: var(--ink-soft);
  font-size: 11.5px; font-weight: 600; cursor: pointer;
}
.mnb .ps-mastery-pill.active { border-color: var(--accent-2); color: var(--ink); font-weight: 700; }
.mnb .ps-train-nav { display: flex; align-items: center; justify-content: space-between; }

/* 结算页 */
.mnb .ps-summary { display: flex; justify-content: center; padding: 24px 0; }
.mnb .ps-summary-card {
  width: 100%; max-width: 600px;
  border: 1.5px solid var(--grid); border-radius: 14px;
  background: var(--card); padding: 28px 26px; text-align: center;
  box-shadow: 0 8px 26px var(--shadow);
}
.mnb .ps-award-icon { color: #d9a013; margin-bottom: 6px; }
.mnb .ps-summary-hero h2 { margin: 4px 0; font-size: 22px; color: var(--ink); }
.mnb .ps-summary-hero p { margin: 0 0 18px; color: var(--ink-soft); font-size: 14px; }
.mnb .ps-summary-stats {
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px;
}
.mnb .ps-stat-box {
  padding: 12px 8px; border-radius: 10px;
  background: var(--surface-soft); border: 1px solid var(--grid);
  display: flex; flex-direction: column; gap: 4px;
}
.mnb .ps-stat-val { font-size: 20px; font-weight: 800; color: var(--accent-2-ink); }
.mnb .ps-stat-val.warn { color: var(--ai-sub-badge-text); }
.mnb .ps-stat-label { font-size: 12px; color: var(--ink-soft); }
.mnb .ps-delta-banner {
  padding: 8px 12px; border-radius: 8px; margin-bottom: 18px; font-size: 13.5px;
}
.mnb .ps-delta-banner.up { background: rgba(46, 158, 91, 0.12); color: #166534; }
.mnb .ps-delta-banner.down { background: var(--kb-warn-bg); color: var(--kb-warn-text); }
.mnb .ps-summary-actions { display: flex; justify-content: center; gap: 10px; flex-wrap: wrap; }

/* 智能快组 / 创建题集 / 删除确认弹窗 */
.mnb .ps-smart-modal {
  position: relative; width: min(920px, 94vw); max-height: 88vh;
  background: var(--card); border: 2px solid var(--panel-border);
  border-radius: 14px; box-shadow: 0 18px 48px rgba(0, 0, 0, 0.25);
  display: flex; flex-direction: column; overflow: hidden;
}
.mnb .ps-smart-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 18px; border-bottom: 1px solid var(--grid);
}
.mnb .ps-smart-title { display: inline-flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 800; color: var(--ink); }
.mnb .ps-smart-body {
  display: grid; grid-template-columns: 1.05fr 0.95fr; gap: 16px;
  padding: 16px 18px; overflow-y: auto; flex: 1;
}
.mnb .ps-smart-controls { display: flex; flex-direction: column; gap: 12px; }
.mnb .ps-form-row { display: flex; flex-direction: column; gap: 6px; }
.mnb .ps-form-label { font-size: 12.5px; font-weight: 700; color: var(--ink-soft); }
.mnb .ps-pill-group { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.mnb .ps-pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 5px 11px; border-radius: 999px;
  border: 1.5px solid var(--grid); background: var(--paper); color: var(--ink);
  font-size: 12.5px; font-weight: 600; cursor: pointer;
}
.mnb .ps-pill.active { background: var(--accent-2); border-color: var(--accent-2); color: #fff; }
.mnb .ps-num-input {
  width: 62px; padding: 4px 7px; border-radius: 7px;
  border: 1.5px solid var(--grid); background: var(--card); color: var(--ink); font-size: 12.5px;
}
.mnb .ps-inline-range { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--ink-soft); }
.mnb .ps-inline-range select {
  padding: 4px 8px; border-radius: 7px; border: 1.5px solid var(--grid); background: var(--card); color: var(--ink);
}
.mnb .ps-tag-cloud { display: flex; flex-wrap: wrap; gap: 5px; max-height: 112px; overflow-y: auto; }
.mnb .ps-tag-chip {
  padding: 3px 8px; border-radius: 6px;
  border: 1px solid var(--tag-border); background: var(--tag-bg); color: var(--tag-text);
  font-size: 11.5px; cursor: pointer;
}
.mnb .ps-tag-chip.active { background: var(--accent-2); border-color: var(--accent-2); color: #fff; }
.mnb .ps-text-input {
  width: 100%; padding: 7px 10px; border-radius: 8px;
  border: 1.5px solid var(--panel-border); background: var(--card); color: var(--ink); font-size: 13.5px;
}
.mnb .ps-smart-preview {
  display: flex; flex-direction: column; gap: 8px;
  border: 1.5px solid var(--grid); border-radius: 10px;
  background: var(--surface-soft); padding: 10px 12px; min-height: 260px; max-height: 460px;
}
.mnb .ps-smart-preview-head {
  display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: var(--ink);
}
.mnb .ps-smart-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
.mnb .ps-smart-item {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 8px; border-radius: 8px; background: var(--card); border: 1px solid var(--grid);
}
.mnb .ps-smart-idx { font-size: 11.5px; font-weight: 800; color: var(--accent-2-ink); min-width: 24px; }
.mnb .ps-smart-thumb { width: 44px; height: 34px; object-fit: cover; border-radius: 4px; background: var(--img-frame-bg); }
.mnb .ps-smart-info { flex: 1; min-width: 0; }
.mnb .ps-smart-item-title { font-size: 12.5px; font-weight: 700; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mnb .ps-smart-item-reason { font-size: 11px; color: var(--ink-soft); }
.mnb .ps-smart-foot {
  display: flex; justify-content: flex-end; gap: 8px;
  padding: 12px 18px; border-top: 1px solid var(--grid);
}
.mnb .ps-confirm-modal {
  width: min(440px, 92vw); padding: 20px 22px; border-radius: 12px;
  background: var(--card); border: 2px solid var(--panel-border);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.25);
}
.mnb .ps-confirm-modal h3 { margin: 0 0 8px; font-size: 17px; color: var(--ink); }
.mnb .ps-confirm-modal p { margin: 0 0 16px; font-size: 13.5px; color: var(--ink-soft); line-height: 1.6; }
.mnb .ps-confirm-actions { display: flex; justify-content: flex-end; gap: 8px; }
.mnb .btn-danger {
  padding: 7px 14px; border-radius: 8px; border: none;
  background: var(--margin); color: #fff; font-weight: 700; cursor: pointer;
}

/* A4 打印 / 导出 PDF 预览层 */
.mnb .ps-print-overlay {
  position: fixed; inset: 0; z-index: 9500;
  background: rgba(15, 23, 42, 0.6);
  display: flex; align-items: stretch; justify-content: center;
  padding: 18px;
}
.mnb .ps-print-shell {
  width: min(920px, 96vw); background: #eef2f6;
  border-radius: 12px; overflow: hidden;
  display: flex; flex-direction: column; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
}
.mnb .ps-print-toolbar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 10px 16px; background: var(--card); border-bottom: 1.5px solid var(--grid);
}
.mnb .ps-print-toolbar-left, .mnb .ps-print-toolbar-right {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
}
.mnb .ps-print-toolbar-title { font-size: 14px; font-weight: 800; color: var(--ink); }
.mnb .ps-seg-group {
  display: inline-flex; border: 1.5px solid var(--grid); border-radius: 8px; overflow: hidden;
}
.mnb .ps-seg-btn {
  padding: 5px 10px; border: none; background: var(--card); color: var(--ink-soft);
  font-size: 12px; font-weight: 700; cursor: pointer;
}
.mnb .ps-seg-btn.active { background: var(--accent-2); color: #fff; }
.mnb .ps-print-check {
  display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; color: var(--ink); cursor: pointer;
}
.mnb .ps-print-scroll { flex: 1; overflow-y: auto; padding: 18px; }
.mnb .ps-print-sheet {
  background: #ffffff; color: #111827; max-width: 794px; margin: 0 auto;
  padding: 28px 34px; border-radius: 6px; box-shadow: 0 4px 18px rgba(0, 0, 0, 0.12);
}
.mnb .ps-sheet-header {
  border-bottom: 2px solid #1e293b; padding-bottom: 12px; margin-bottom: 18px;
}
.mnb .ps-sheet-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.mnb .ps-sheet-subject {
  padding: 2px 9px; border-radius: 5px; background: #e2e8f0; color: #0f172a; font-size: 12px; font-weight: 700;
}
.mnb .ps-sheet-title { margin: 0; font-size: 20px; color: #0f172a; flex: 1; }
.mnb .ps-sheet-mode-badge {
  padding: 2px 9px; border-radius: 999px; border: 1px solid #64748b; font-size: 11.5px; color: #334155;
}
.mnb .ps-sheet-desc { margin: 6px 0 0; font-size: 12.5px; color: #475569; }
.mnb .ps-sheet-meta {
  display: flex; gap: 20px; flex-wrap: wrap; margin-top: 10px; font-size: 13px; color: #334155;
}
.mnb .ps-print-item {
  border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px;
  break-inside: avoid; page-break-inside: avoid;
}
.mnb .ps-print-item-head {
  display: flex; align-items: center; gap: 8px; margin-bottom: 6px;
}
.mnb .ps-print-item-num {
  padding: 1px 8px; border-radius: 4px; background: #0f172a; color: #fff; font-size: 12px; font-weight: 700;
}
.mnb .ps-print-item-title { font-size: 14px; font-weight: 700; color: #0f172a; flex: 1; }
.mnb .ps-print-item-stars { font-size: 12px; color: #b45309; }
.mnb .ps-print-item-tags { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
.mnb .ps-print-item-tags span {
  font-size: 11px; padding: 1px 6px; border-radius: 4px; background: #f1f5f9; color: #334155;
}
.mnb .ps-print-img-wrap { text-align: center; margin: 6px 0; }
.mnb .ps-print-img-wrap img { max-width: 100%; max-height: 440px; object-fit: contain; }
.mnb .ps-print-blank {
  margin-top: 8px; border: 1px dashed #94a3b8; border-radius: 6px; padding: 6px 10px;
}
.mnb .ps-print-blank span { font-size: 11px; color: #94a3b8; }
.mnb .ps-print-solution { margin-top: 10px; }
.mnb .ps-print-no-sol { font-size: 12.5px; color: #64748b; font-style: italic; }

@media (max-width: 960px) {
  .mnb .ps-layout { flex-direction: column; max-height: none; }
  .mnb .ps-sidebar { width: 100%; border-right: none; border-bottom: 1.5px solid var(--grid); max-height: 290px; }
  .mnb .ps-train-workspace, .mnb .ps-smart-body { grid-template-columns: 1fr; }
  .mnb .ps-summary-stats { grid-template-columns: repeat(2, 1fr); }
}

@media print {
  body.mnb-printing-sheet * { visibility: hidden !important; }
  body.mnb-printing-sheet .ps-print-sheet,
  body.mnb-printing-sheet .ps-print-sheet * { visibility: visible !important; }
  body.mnb-printing-sheet .no-print { display: none !important; }
  body.mnb-printing-sheet .ps-print-overlay {
    position: static !important; background: none !important; padding: 0 !important;
  }
  body.mnb-printing-sheet .ps-print-shell {
    width: 100% !important; box-shadow: none !important; background: none !important;
  }
  body.mnb-printing-sheet .ps-print-scroll { padding: 0 !important; overflow: visible !important; }
  body.mnb-printing-sheet .ps-print-sheet {
    position: absolute !important; left: 0; top: 0; width: 100% !important; max-width: none !important;
    box-shadow: none !important; border-radius: 0 !important; padding: 12mm !important;
  }
}

/* ===== 错题页内嵌知识库伴学对话 ===== */
.mnb .tag-ask-kb-btn {
  display: inline-flex; align-items: center; justify-content: center;
  color: var(--accent-2-ink) !important;
  opacity: 0.78;
}
.mnb .tag-ask-kb-btn:hover { opacity: 1; transform: scale(1.1); }
.mnb .detail-right-tabs {
  display: flex; align-items: center; gap: 6px;
  position: sticky; top: 0; z-index: 12;
  background: var(--card);
  border-bottom: 1.5px solid var(--grid);
  padding: 0 0 8px;
  margin-bottom: 4px;
}
.mnb .detail-right-tab {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 6px 14px; border-radius: 8px;
  border: 1.5px solid var(--grid);
  background: var(--paper); color: var(--ink-soft);
  font-size: 13px; font-weight: 700; cursor: pointer;
  transition: all .15s ease;
}
.mnb .detail-right-tab:hover { border-color: var(--accent-2); color: var(--accent-2-ink); }
.mnb .detail-right-tab.active {
  background: var(--accent-2); border-color: var(--accent-2); color: #fff;
}
.mnb .detail-right-tab-badge {
  min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.25); font-size: 11px; font-weight: 800;
  display: inline-flex; align-items: center; justify-content: center;
}
.mnb .detail-right-tab:not(.active) .detail-right-tab-badge {
  background: var(--ai-card-q-bg); color: var(--ai-tag-text);
}
.mnb .detail-kb-wrap {
  flex: 1; min-height: 440px; display: flex; flex-direction: column;
}
.mnb .pkb-panel {
  display: flex; flex-direction: column; flex: 1; min-height: 420px; max-height: 68vh;
  border: 1.5px solid var(--grid); border-radius: 10px;
  background: var(--card); overflow: hidden;
}
.mnb .pkb-panel.compact { min-height: 320px; max-height: 440px; }
.mnb .pkb-topbar {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 8px 10px; border-bottom: 1px solid var(--grid); background: var(--surface-soft);
}
.mnb .pkb-sess-controls { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
.mnb .pkb-sess-select {
  flex: 1; min-width: 120px; max-width: 260px;
  padding: 4px 8px; border-radius: 7px;
  border: 1px solid var(--panel-border); background: var(--card); color: var(--ink);
  font-size: 12.5px;
}
.mnb .pkb-mini-btn {
  display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0;
  padding: 4px 9px; border-radius: 7px;
  border: 1px solid var(--panel-border); background: var(--card); color: var(--ink);
  font-size: 12px; font-weight: 700; cursor: pointer;
}
.mnb .pkb-mini-btn:hover:not(:disabled) { border-color: var(--accent-2); color: var(--accent-2-ink); }
.mnb .pkb-ctx-toggle {
  display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
  padding: 4px 9px; border-radius: 999px;
  border: 1px solid var(--grid); background: var(--card); color: var(--ink-soft);
  font-size: 11.5px; font-weight: 700; cursor: pointer;
}
.mnb .pkb-ctx-toggle.active {
  border-color: var(--accent-2); background: var(--ai-card-bg); color: var(--accent-2-ink);
}
.mnb .pkb-quick-bar {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding: 7px 10px; border-bottom: 1px dashed var(--grid); background: var(--paper);
}
.mnb .pkb-quick-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 9px; border-radius: 999px;
  border: 1px solid var(--tag-border); background: var(--tag-bg); color: var(--tag-text);
  font-size: 11.5px; font-weight: 600; cursor: pointer;
}
.mnb .pkb-quick-chip.primary {
  border-color: var(--accent-2); background: var(--ai-card-bg); color: var(--accent-2-ink); font-weight: 700;
}
.mnb .pkb-quick-chip:hover:not(:disabled) { filter: brightness(0.96); }
.mnb .pkb-quick-chip:disabled { opacity: 0.5; cursor: default; }
.mnb .pkb-messages {
  flex: 1; overflow-y: auto; padding: 12px 14px;
  display: flex; flex-direction: column; gap: 14px;
}
.mnb .pkb-empty {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; gap: 6px; padding: 30px 16px; color: var(--ink-soft);
}
.mnb .pkb-empty p { margin: 2px 0 0; font-size: 14px; font-weight: 700; color: var(--ink); }
.mnb .pkb-empty span { font-size: 12.5px; max-width: 340px; line-height: 1.55; }
.mnb .pkb-error { margin: 0 10px 6px; }
.mnb .pkb-composer {
  display: flex; gap: 8px; align-items: flex-end;
  padding: 8px 10px; border-top: 1px solid var(--grid); background: var(--surface-soft);
}
.mnb .pkb-input { min-height: 52px; max-height: 120px; font-size: 13.5px; }
.mnb .pkb-send-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  padding: 9px 14px; border-radius: 9px; border: none; flex-shrink: 0;
  background: var(--accent-2); color: #fff; font-size: 13px; font-weight: 700; cursor: pointer;
}
.mnb .pkb-send-btn.stop { background: var(--margin); }
.mnb .pkb-send-btn:disabled { opacity: 0.45; cursor: default; }
.mnb .kb-ctx-pill {
  margin-top: 5px; font-size: 11.5px; color: var(--ink-soft);
}
.mnb .kb-ctx-pill summary {
  display: inline-block; cursor: pointer; padding: 1px 7px; border-radius: 999px;
  background: var(--surface-muted); border: 1px solid var(--grid);
}
.mnb .kb-ctx-pill pre {
  margin: 6px 0 0; padding: 8px 10px; border-radius: 7px;
  background: var(--paper); border: 1px dashed var(--grid);
  font-family: inherit; font-size: 12px; line-height: 1.55; white-space: pre-wrap;
}
.mnb .kb-msg-actions { margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap; }
.mnb .pkb-excerpt-btn {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 10px; border-radius: 6px;
  border: 1px solid var(--accent-2); background: var(--card); color: var(--accent-2-ink);
  font-size: 12px; font-weight: 700; cursor: pointer;
}
.mnb .pkb-excerpt-btn:hover { background: var(--ai-card-bg); }
.mnb .pkb-excerpt-btn.done {
  border-color: #2E9E5B; background: rgba(46, 158, 91, 0.14); color: #166534;
}
.mnb .ps-kb-panel { margin-top: 8px; }

/* 错题详情顶栏「问知识库」按钮 */
.mnb .detail-header-kb-btn {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 4px 11px; border-radius: 999px;
  border: 1.5px solid var(--accent-2);
  background: var(--card); color: var(--accent-2-ink);
  font-size: 12.5px; font-weight: 700; cursor: pointer;
  transition: all .15s ease; white-space: nowrap;
}
.mnb .detail-header-kb-btn:hover { background: var(--ai-card-bg); }
.mnb .detail-header-kb-btn.active {
  background: var(--accent-2); color: #fff;
}
.mnb .detail-header-kb-btn:not(.active) .detail-right-tab-badge {
  background: var(--ai-card-q-bg); color: var(--ai-tag-text);
}

/* 独立透明可穿透、可拖动与 8 方向缩放的悬浮知识库窗 */
.mnb .pkb-float-layer {
  position: fixed; inset: 0; z-index: 9300;
  pointer-events: none;
}
.mnb .pkb-float-window {
  position: fixed;
  pointer-events: auto;
  display: flex; flex-direction: column;
  background: var(--card);
  border: 2px solid var(--accent-2);
  border-radius: 12px;
  box-shadow: 0 18px 46px rgba(15, 23, 42, 0.28);
  overflow: hidden;
}
.mnb .pkb-float-window.moving { user-select: none; }
.mnb .pkb-float-header {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 10px 8px 12px;
  background: var(--surface-soft);
  border-bottom: 1.5px solid var(--grid);
  cursor: move; user-select: none; flex-shrink: 0;
}
.mnb .pkb-float-title-area {
  display: inline-flex; align-items: center; gap: 6px;
  min-width: 0; flex: 1; color: var(--accent-2-ink);
}
.mnb .pkb-float-title { font-size: 13.5px; font-weight: 800; white-space: nowrap; }
.mnb .pkb-float-subtitle {
  font-size: 12px; font-weight: 500; color: var(--ink-soft);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.mnb .pkb-float-controls { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
.mnb .pkb-float-snap-btn {
  display: inline-flex; align-items: center; justify-content: center;
  padding: 2px 7px; height: 24px; border-radius: 6px;
  border: 1px solid var(--grid); background: var(--card); color: var(--ink-soft);
  font-size: 11.5px; font-weight: 700; cursor: pointer;
}
.mnb .pkb-float-snap-btn.icon { width: 24px; padding: 0; }
.mnb .pkb-float-snap-btn:hover { border-color: var(--accent-2); color: var(--accent-2-ink); }
.mnb .pkb-float-snap-btn.close:hover { border-color: var(--margin); color: var(--margin); }
.mnb .pkb-float-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.mnb .pkb-float-window .pkb-panel {
  border: none; border-radius: 0; max-height: none; min-height: 0; flex: 1;
}

/* 8 方向缩放手柄 */
.mnb .pkb-float-resize-handle { position: absolute; z-index: 6; }
.mnb .pkb-float-resize-handle.n { top: -3px; left: 10px; right: 10px; height: 7px; cursor: ns-resize; }
.mnb .pkb-float-resize-handle.s { bottom: -3px; left: 10px; right: 10px; height: 7px; cursor: ns-resize; }
.mnb .pkb-float-resize-handle.e { right: -3px; top: 10px; bottom: 10px; width: 7px; cursor: ew-resize; }
.mnb .pkb-float-resize-handle.w { left: -3px; top: 10px; bottom: 10px; width: 7px; cursor: ew-resize; }
.mnb .pkb-float-resize-handle.nw { top: -4px; left: -4px; width: 12px; height: 12px; cursor: nwse-resize; }
.mnb .pkb-float-resize-handle.ne { top: -4px; right: -4px; width: 12px; height: 12px; cursor: nesw-resize; }
.mnb .pkb-float-resize-handle.sw { bottom: -4px; left: -4px; width: 12px; height: 12px; cursor: nesw-resize; }
.mnb .pkb-float-resize-handle.se { bottom: -4px; right: -4px; width: 14px; height: 14px; cursor: nwse-resize; }

/* AI 思路划词即问气泡 */
.mnb .ai-sel-ask-pill {
  position: fixed; z-index: 9400;
  transform: translate(-50%, -100%);
  display: inline-flex; align-items: center; gap: 4px;
  padding: 5px 12px; border-radius: 999px;
  border: 1.5px solid var(--accent-2);
  background: var(--accent-2); color: #fff;
  font-size: 12.5px; font-weight: 700; cursor: pointer;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.24);
  white-space: nowrap;
}
.mnb .ai-sel-ask-pill:hover { filter: brightness(1.06); }

/* ===== 作业卷批改（Homework Grading）===== */
.mnb .hw-create { display: flex; flex-direction: column; gap: 16px; max-width: 960px; }
.mnb .hw-create-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.mnb .hw-create-head h2 { margin: 0 0 4px; font-size: 20px; color: var(--ink); }
.mnb .hw-dir-chip {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 10px; border-radius: 8px;
  background: var(--surface-muted); border: 1px solid var(--grid);
  font-size: 12px; color: var(--ink-soft); max-width: 380px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.mnb .hw-dir-chip.pending {
  border-style: dashed; color: var(--kb-warn-text);
  background: var(--kb-warn-bg); border-color: var(--kb-warn-border);
}
.mnb .hw-link-btn { border: none; background: transparent; color: var(--accent-2-ink); cursor: pointer; padding: 2px; display: inline-flex; }
.mnb .hw-form-grid { display: grid; grid-template-columns: 1fr 1.2fr; gap: 14px; }
.mnb .hw-subject-row {
  padding: 8px 10px; border-radius: var(--radius-sm);
  border: 1px solid transparent;
  transition: background-color .16s var(--ease-out), border-color .16s var(--ease-out);
}
.mnb .hw-subject-row.unselected {
  background: var(--kb-warn-bg); border-color: var(--kb-warn-border);
}
.mnb .hw-required-pill {
  display: inline-flex; align-items: center; margin-left: 6px;
  padding: 1px 7px; border-radius: 999px;
  background: var(--kb-warn-border); color: #fff;
  font-size: 11px; font-weight: 700;
}
.mnb .hw-dropzone {
  border: 1.5px dashed var(--accent-2); border-radius: var(--radius-md);
  background: var(--ai-card-bg); color: var(--ink);
  padding: 30px 20px; text-align: center; cursor: pointer;
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  transition: background-color .16s var(--ease-out), border-color .16s var(--ease-out);
}
.mnb .hw-dropzone.drag-over, .mnb .hw-dropzone:hover { background: var(--ai-card-q-bg); }
.mnb .hw-dropzone-title { font-size: 14.5px; font-weight: 700; }
.mnb .hw-dropzone kbd {
  padding: 1px 6px; border-radius: 4px; border: 1px solid var(--panel-border);
  background: var(--card); font-size: 12px; font-family: ui-monospace, Consolas, monospace;
}
.mnb .hw-draft-section { display: flex; flex-direction: column; gap: 10px; }
.mnb .hw-draft-head { display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: var(--ink); }
.mnb .hw-draft-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; }
.mnb .hw-draft-card {
  position: relative; border: 1.5px solid var(--grid); border-radius: 10px;
  background: var(--card); padding: 8px; display: flex; flex-direction: column; gap: 8px;
}
.mnb .hw-draft-badge {
  position: absolute; top: 6px; left: 6px; z-index: 2;
  padding: 1px 8px; border-radius: 999px;
  background: var(--accent-2); color: #fff; font-size: 11px; font-weight: 700;
}
.mnb .hw-draft-thumb {
  height: 140px; border-radius: 6px; overflow: hidden;
  background: var(--img-frame-bg); display: flex; align-items: center; justify-content: center;
}
.mnb .hw-draft-thumb img { max-width: 100%; max-height: 100%; object-fit: contain; }
.mnb .hw-draft-ops { display: flex; justify-content: center; gap: 4px; }
.mnb .hw-create-foot { display: flex; justify-content: flex-end; }
.mnb .hw-submit-btn { padding: 10px 22px; font-size: 14.5px; }

/* 批改详情双栏对照 */
.mnb .hw-detail { display: flex; flex-direction: column; gap: 14px; }
.mnb .hw-detail-topbar {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding-bottom: 12px; border-bottom: 1px solid var(--border-subtle);
}
.mnb .hw-detail-topbar h2 { margin: 0; font-size: 19px; color: var(--ink); }
.mnb .hw-detail-split { display: grid; grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.18fr); gap: 16px; align-items: start; }
.mnb .hw-pages-col { position: sticky; top: 0; display: flex; flex-direction: column; gap: 10px; }
.mnb .hw-pages-strip { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; }
.mnb .hw-page-thumb {
  flex-shrink: 0; width: 74px; padding: 4px; border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle); background: var(--card); cursor: pointer;
  display: flex; flex-direction: column; align-items: center; gap: 3px; font-size: 12px; color: var(--ink-soft);
  transition: border-color .14s var(--ease-out), box-shadow .14s var(--ease-out);
}
.mnb .hw-page-thumb.active { border-color: var(--accent-2); color: var(--accent-2-ink); font-weight: 700; box-shadow: var(--shadow-sm); }
.mnb .hw-page-thumb img { width: 62px; height: 68px; object-fit: cover; border-radius: 4px; background: var(--img-frame-bg); }
.mnb .hw-page-thumb-label { line-height: 1.2; }
.mnb .hw-page-thumb-meta { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--ink-soft); line-height: 1.2; }
.mnb .hw-page-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
.mnb .hw-page-dot.ok { background: #2E9E5B; }
.mnb .hw-page-dot.partial { background: #E5A93C; }
.mnb .hw-page-dot.wrong { background: #D64545; }
.mnb .hw-page-dot.review { background: #D97706; }
.mnb .hw-page-dot.none { background: var(--grid); }
.mnb .hw-page-nav-group { display: inline-flex; align-items: center; gap: 6px; }
.mnb .hw-page-nav-label { font-weight: 700; color: var(--ink); font-size: var(--text-sm); }
.mnb .hw-page-viewer {
  border: 1px solid var(--border-subtle); border-radius: var(--radius-md); background: var(--card); overflow: hidden;
}
.mnb .hw-page-viewer-tools {
  display: flex; align-items: center; justify-content: space-between;
  padding: 7px 10px; background: var(--surface-soft); border-bottom: 1px solid var(--border-subtle);
  font-size: var(--text-sm); color: var(--ink-soft);
}
.mnb .hw-page-img-frame {
  padding: 10px; background: var(--img-frame-bg);
  display: flex; align-items: center; justify-content: center;
  max-height: 62vh; overflow: auto; cursor: zoom-in;
}
.mnb .hw-page-img-frame img { max-width: 100%; max-height: 58vh; object-fit: contain; }

/* 整卷总结与逐题卡片 */
.mnb .hw-questions-col { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.mnb .hw-summary-card {
  border: 1px solid var(--ai-card-border); border-left: 4px solid var(--accent-2);
  border-radius: var(--radius-md); background: var(--ai-card-bg); padding: 14px 16px;
  display: flex; flex-direction: column; gap: 12px;
}
.mnb .hw-summary-stats { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.mnb .hw-acc-ring {
  padding: 6px 14px; border-radius: var(--radius-sm); background: var(--card);
  border: 1px solid var(--accent-2); display: flex; flex-direction: column; align-items: center;
}
.mnb .hw-acc-ring strong { font-size: 20px; color: var(--accent-2-ink); line-height: 1.2; }
.mnb .hw-acc-ring span { font-size: 12px; color: var(--ink-soft); }
.mnb .hw-count-chips { display: flex; gap: 8px; flex-wrap: wrap; }
.mnb .hw-vchip { padding: 3px 10px; border-radius: 999px; font-size: var(--text-sm); font-weight: 700; }
.mnb .hw-vchip.correct { background: rgba(46, 158, 91, 0.14); color: #166534; }
.mnb .hw-vchip.partial { background: var(--ai-sub-badge-bg); color: var(--ai-sub-badge-text); }
.mnb .hw-vchip.wrong { background: rgba(214, 69, 69, 0.12); color: #b91c1c; }
.mnb .hw-vchip.blank { background: var(--surface-muted); color: var(--ink-soft); }
.mnb .hw-vchip.review { background: var(--kb-warn-bg); color: var(--kb-warn-text); border: 1px solid var(--kb-warn-border); }
.mnb .hw-blank-hint { font-size: var(--text-sm); color: var(--ink-soft); }
.mnb .hw-teacher-comment { display: flex; flex-direction: column; gap: 8px; font-size: var(--text-body); line-height: 1.65; color: var(--ai-card-text); }
.mnb .hw-comment-title { font-size: var(--text-body); font-weight: 800; color: var(--ink); }
.mnb .hw-comment-sections { display: flex; flex-direction: column; gap: 8px; }
.mnb .hw-comment-section {
  background: var(--card); border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm); padding: 10px 13px; display: flex; flex-direction: column; gap: 6px;
}
.mnb .hw-comment-badge {
  align-self: flex-start; padding: 2px 9px; border-radius: 999px;
  background: var(--ai-card-bg); border: 1px solid var(--ai-card-border);
  color: var(--accent-2-ink); font-size: 12px; font-weight: 700;
}
.mnb .hw-comment-paras { display: flex; flex-direction: column; gap: 5px; }
.mnb .hw-comment-para { margin: 0; font-size: var(--text-body); line-height: 1.68; color: var(--ink); }
.mnb .hw-comment-lead { color: var(--accent-2-ink); margin-right: 4px; }
.mnb .hw-weak-box {
  border: 1px solid var(--kb-warn-border); border-left: 4px solid var(--kb-warn-border);
  border-radius: var(--radius-sm); background: var(--kb-warn-bg); padding: 11px 13px;
  display: flex; flex-direction: column; gap: 8px;
}
.mnb .hw-weak-box-title { font-size: var(--text-body); font-weight: 800; color: var(--kb-warn-text); }
.mnb .hw-weak-grid { display: flex; flex-wrap: wrap; gap: 7px; }
.mnb .hw-weak-pill {
  display: inline-flex; align-items: flex-start; gap: 6px;
  padding: 5px 10px; border-radius: var(--radius-sm);
  background: var(--ai-sub-badge-bg); border: 1px solid var(--ai-sub-badge-border);
  color: var(--ai-sub-badge-text); font-size: var(--text-sm); font-weight: 700; line-height: 1.4;
  max-width: 100%;
}
.mnb .hw-weak-idx {
  flex-shrink: 0; width: 18px; height: 18px; border-radius: 50%;
  background: var(--kb-warn-border); color: #fff;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 800; margin-top: 1px;
}
.mnb .hw-weak-text { word-break: break-word; }
.mnb .hw-page-scope-bar {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px;
  border-radius: 10px; background: var(--surface-muted); border: 1px solid var(--border-subtle);
  align-self: flex-start; flex-wrap: wrap;
}
.mnb .hw-scope-btn {
  padding: 5px 12px; border-radius: 7px; border: 1px solid transparent;
  background: transparent; color: var(--ink-soft); font-size: var(--text-sm); font-weight: 600;
  cursor: pointer; transition: background-color .14s var(--ease-out), color .14s var(--ease-out), border-color .14s var(--ease-out);
}
.mnb .hw-scope-btn:hover { color: var(--ink); }
.mnb .hw-scope-btn.active {
  background: var(--card); border-color: var(--border-strong); color: var(--accent-2-ink);
  font-weight: 700; box-shadow: var(--shadow-sm);
}
.mnb .hw-empty-page-card {
  padding: 24px 16px; border-radius: var(--radius-md); border: 1px dashed var(--border-strong);
  background: var(--surface-soft); text-align: center;
  display: flex; flex-direction: column; align-items: center; gap: 10px;
}
.mnb .hw-empty-page-title { font-size: var(--text-body); font-weight: 700; color: var(--ink); }
.mnb .hw-empty-page-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }

.mnb .hw-q-list { display: flex; flex-direction: column; gap: 10px; }
.mnb .hw-q-card {
  border: 1px solid var(--border-subtle); border-radius: var(--radius-md); background: var(--card);
  padding: 13px 15px; display: flex; flex-direction: column; gap: 9px;
  cursor: pointer; transition: border-color .15s var(--ease-out), box-shadow .15s var(--ease-out);
}
.mnb .hw-q-card.correct { border-left: 4px solid #2E9E5B; }
.mnb .hw-q-card.partial { border-left: 4px solid #E5A93C; }
.mnb .hw-q-card.wrong { border-left: 4px solid #D64545; }
.mnb .hw-q-card.blank { border-left: 4px solid #94a3b8; }
.mnb .hw-q-card.active { border-color: var(--accent-2); box-shadow: 0 4px 14px var(--shadow); }
.mnb .hw-q-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.mnb .hw-q-no { font-size: 14px; font-weight: 800; color: var(--ink); }
.mnb .hw-q-type { padding: 1px 7px; border-radius: 5px; background: var(--surface-muted); color: var(--ink-soft); font-size: 11.5px; font-weight: 600; }
.mnb .hw-verdict-badge { padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
.mnb .hw-verdict-badge.correct { background: rgba(46, 158, 91, 0.14); color: #166534; }
.mnb .hw-verdict-badge.partial { background: var(--ai-sub-badge-bg); color: var(--ai-sub-badge-text); }
.mnb .hw-verdict-badge.wrong { background: rgba(214, 69, 69, 0.12); color: #b91c1c; }
.mnb .hw-verdict-badge.blank { background: var(--surface-muted); color: var(--ink-soft); }
.mnb .hw-q-head-right { margin-left: auto; }
.mnb .hw-import-btn {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 9px; border-radius: 6px;
  border: 1px solid var(--accent-2); background: var(--card); color: var(--accent-2-ink);
  font-size: 11.5px; font-weight: 700; cursor: pointer;
}
.mnb .hw-import-btn:hover { background: var(--ai-card-bg); }
.mnb .hw-imported-badge {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 2px 8px; border-radius: 999px;
  background: rgba(46, 158, 91, 0.14); color: #166534; font-size: 11.5px; font-weight: 700;
}
.mnb .hw-q-stem { font-size: 13.5px; color: var(--ink); line-height: 1.6; }
.mnb .hw-ans-compare {
  display: grid; grid-template-columns: 1fr 1fr; gap: 8px;
  padding: 8px 10px; border-radius: 7px; background: var(--surface-soft); font-size: 13px; color: var(--ink);
}
.mnb .hw-steps-box {
  padding: 8px 10px; border-radius: 7px; background: var(--paper); border: 1px solid var(--grid);
  display: flex; flex-direction: column; gap: 5px;
}
.mnb .hw-sub-label { font-size: 11.5px; font-weight: 700; color: var(--ink-soft); margin-bottom: 2px; }
.mnb .hw-step-row { display: flex; align-items: flex-start; gap: 7px; font-size: 13px; line-height: 1.5; }
.mnb .hw-step-icon { flex-shrink: 0; font-weight: 800; width: 16px; text-align: center; }
.mnb .hw-step-row.ok .hw-step-icon { color: #2E9E5B; }
.mnb .hw-step-row.error .hw-step-icon { color: #D64545; }
.mnb .hw-step-row.missing .hw-step-icon { color: #D9A013; }
.mnb .hw-step-row.unknown .hw-step-icon { color: var(--kb-warn-border); }
.mnb .hw-step-comment { color: var(--ink-soft); font-size: 12px; }
.mnb .hw-ref-excerpt { margin-top: 3px; font-size: 11.5px; color: var(--ink-soft); }
.mnb .hw-import-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.mnb .hw-deduction-box {
  padding: 7px 10px; border-radius: 7px; font-size: 12.5px;
  background: var(--kb-warn-bg); border: 1px solid var(--kb-warn-border); color: var(--kb-warn-text);
}
.mnb .hw-deduction-box ul { margin: 4px 0 0 18px; padding: 0; }
.mnb .hw-analysis-box { font-size: 13px; color: var(--ink); line-height: 1.6; }
.mnb .hw-model-sol {
  border: 1px dashed var(--ai-card-border); border-radius: 7px; padding: 6px 10px; background: var(--ai-card-bg-compact);
}
.mnb .hw-model-sol summary { cursor: pointer; font-size: 12.5px; font-weight: 700; color: var(--ai-tag-text); }
.mnb .hw-model-sol-body { margin-top: 6px; font-size: 13px; }
.mnb .hw-q-footer {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding-top: 6px; border-top: 1px dashed var(--grid);
}
.mnb .hw-q-tags { display: flex; gap: 5px; flex-wrap: wrap; }
.mnb .hw-manual-pills { display: inline-flex; align-items: center; gap: 4px; }
.mnb .hw-mini-verdict {
  padding: 2px 6px; border-radius: 6px; border: 1px solid var(--grid);
  background: var(--card); cursor: pointer; font-size: 12px; opacity: 0.6;
}
.mnb .hw-mini-verdict.active { opacity: 1; border-color: var(--accent-2); background: var(--ai-card-bg); }
.mnb .hw-ref-box {
  border: 1px solid var(--border-subtle); border-radius: var(--radius-md);
  background: var(--surface-soft); padding: 10px 13px; display: flex; flex-direction: column; gap: 8px;
}
.mnb .hw-ref-toggle {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-size: var(--text-sm); font-weight: 700; color: var(--ink); text-align: left;
}
.mnb .hw-ref-textarea {
  width: 100%; min-height: 92px; resize: vertical; padding: 8px 10px;
  border-radius: var(--radius-sm); border: 1px solid var(--border-subtle);
  background: var(--card); color: var(--ink); font-size: 13px; line-height: 1.55;
  font-family: inherit; box-sizing: border-box;
}
.mnb .hw-ref-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.mnb .hw-ref-count { font-size: 12px; color: var(--ink-soft); }
.mnb .hw-ref-count.over { color: #b91c1c; font-weight: 700; }
.mnb .hw-basis-badge {
  display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px;
  font-size: 11.5px; font-weight: 700; border: 1px solid var(--border-subtle);
}
.mnb .hw-basis-badge.reference {
  background: rgba(46, 158, 91, 0.12); color: #166534; border-color: rgba(46, 158, 91, 0.35);
}
.mnb .hw-basis-badge.mixed {
  background: var(--ai-sub-badge-bg); color: var(--ai-sub-badge-text); border-color: var(--ai-sub-badge-border);
}
.mnb .hw-basis-badge.ai {
  background: var(--surface-muted); color: var(--ink-soft);
}
.mnb .hw-ans-basis-hint { font-size: 11.5px; color: var(--ink-soft); margin-left: 4px; font-weight: 400; }
.mnb .hw-q-card.review { border-left: 4px solid var(--kb-warn-border); background: var(--card); }
.mnb .hw-verdict-badge.review {
  background: var(--kb-warn-bg); color: var(--kb-warn-text); border: 1px solid var(--kb-warn-border);
}
.mnb .hw-review-banner {
  padding: 8px 11px; border-radius: var(--radius-sm);
  background: var(--kb-warn-bg); border: 1px solid var(--kb-warn-border); color: var(--kb-warn-text);
  display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  font-size: 12.5px; line-height: 1.5;
}
.mnb .hw-review-banner ul { margin: 4px 0 0 16px; padding: 0; }
.mnb .hw-confirm-btn {
  padding: 4px 10px; border-radius: 7px; border: 1px solid var(--accent-2);
  background: var(--accent-2); color: #fff; font-size: 12px; font-weight: 700;
  cursor: pointer; white-space: nowrap; align-self: center;
}
.mnb .hw-confirm-btn:hover { filter: brightness(1.06); }

/* 历史分析 */
.mnb .hw-analytics { display: flex; flex-direction: column; gap: 14px; }
.mnb .hw-an-grid { display: grid; grid-template-columns: 1.25fr 0.75fr; gap: 14px; }
.mnb .hw-an-card {
  border: 1px solid var(--border-subtle); border-radius: var(--radius-md); background: var(--card); padding: 15px 17px;
}
.mnb .hw-an-card h3 { margin: 0 0 12px; font-size: 14.5px; color: var(--ink); }
.mnb .hw-trend-bars { display: flex; align-items: flex-end; gap: 10px; overflow-x: auto; height: 150px; padding-top: 18px; }
.mnb .hw-trend-col {
  flex: 1 0 42px; max-width: 60px; height: 100%; border: none; background: transparent;
  display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 4px; cursor: pointer;
}
.mnb .hw-trend-val { font-size: 10.5px; font-weight: 700; color: var(--accent-2-ink); }
.mnb .hw-trend-track {
  width: 22px; flex: 1; border-radius: 6px; background: var(--surface-muted);
  display: flex; align-items: flex-end; overflow: hidden;
}
.mnb .hw-trend-fill { width: 100%; background: var(--accent-2); border-radius: 6px 6px 0 0; }
.mnb .hw-trend-date { font-size: 10.5px; color: var(--ink-soft); }
.mnb .hw-type-bars, .mnb .hw-weak-list { display: flex; flex-direction: column; gap: 10px; }
.mnb .hw-type-row { display: grid; grid-template-columns: 56px 1fr 90px; align-items: center; gap: 8px; font-size: 12.5px; }
.mnb .hw-type-name { font-weight: 700; color: var(--ink); }
.mnb .hw-type-stat { text-align: right; font-weight: 700; color: var(--ink); }
.mnb .hw-weak-bar-row { display: grid; grid-template-columns: 32px minmax(110px, 220px) 1fr 48px; align-items: center; gap: 8px; font-size: 12.5px; }
.mnb .hw-weak-rank { font-weight: 800; color: var(--ai-sub-badge-text); }
.mnb .hw-weak-name { color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mnb .ps-progress-fill.warn { background: #E5A93C; }

/* 错题框选裁图入库弹窗 */
.mnb .hw-crop-modal {
  position: relative; width: min(980px, 94vw); max-height: 90vh;
  background: var(--card); border: 1px solid var(--border-strong); border-radius: var(--radius-lg);
  display: flex; flex-direction: column; overflow: hidden;
  box-shadow: var(--shadow-lg);
}
.mnb .hw-crop-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 12px 16px; border-bottom: 1px solid var(--grid);
}
.mnb .hw-crop-title { display: inline-flex; align-items: center; gap: 7px; font-size: 15.5px; font-weight: 800; color: var(--ink); }
.mnb .hw-crop-body { display: grid; grid-template-columns: 1.35fr 0.65fr; gap: 16px; padding: 14px 16px; overflow-y: auto; flex: 1; }
.mnb .hw-crop-mode-bar { display: flex; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; }
.mnb .hw-crop-stage {
  border: 1.5px solid var(--grid); border-radius: 8px; background: var(--surface-muted);
  padding: 8px; max-height: 60vh; overflow: auto; display: flex; justify-content: center;
}
.mnb .hw-crop-img-wrap { position: relative; display: inline-block; cursor: crosshair; user-select: none; }
.mnb .hw-crop-img-wrap img { display: block; max-width: 100%; max-height: 56vh; }
.mnb .hw-crop-rect {
  position: absolute; border: 2px solid var(--accent-2);
  background: rgba(14, 135, 168, 0.14);
  box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.35);
  pointer-events: none;
}
.mnb .hw-crop-right { display: flex; flex-direction: column; gap: 12px; }
.mnb .hw-crop-summary-preview {
  margin: 0; padding: 10px 12px; border-radius: 8px;
  border: 1px solid var(--grid); background: var(--surface-soft);
  font-family: inherit; font-size: 12.5px; line-height: 1.55; white-space: pre-wrap;
  max-height: 300px; overflow-y: auto; color: var(--ink);
}

@media (max-width: 980px) {
  .mnb .hw-form-grid, .mnb .hw-detail-split, .mnb .hw-an-grid, .mnb .hw-crop-body, .mnb .hw-ans-compare {
    grid-template-columns: 1fr;
  }
  .mnb .hw-pages-col { position: static; }
}
`;

// ============== TAG PILL (with inline editing) ==============

function TagPill({ tag, onDelete, onEdit, onAskKb }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(tag);
  const inputRef = useRef(null);

  useEffect(() => {
    if (editing && inputRef.current) inputRef.current.focus();
  }, [editing]);

  function commit() {
    const v = value.trim();
    if (v && v !== tag) onEdit(tag, v);
    else setValue(tag);
    setEditing(false);
  }

  if (editing) {
    return (
      <span className="tag-pill">
        <input
          ref={inputRef}
          className="tag-edit-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') { setValue(tag); setEditing(false); }
          }}
          onBlur={commit}
        />
        <button onClick={commit} title="确认"><Check size={11} /></button>
      </span>
    );
  }

  return (
    <span className="tag-pill editable" onDoubleClick={() => setEditing(true)}>
      {tag}
      {onAskKb && (
        <button
          type="button"
          className="tag-ask-kb-btn"
          onClick={(e) => {
            e.stopPropagation();
            onAskKb(tag);
          }}
          title={`向知识库查询「${tag}」`}
        >
          <Sparkles size={10} />
        </button>
      )}
      <button onClick={() => setEditing(true)} title="编辑"><Edit3 size={10} /></button>
      <button onClick={() => onDelete(tag)} title="删除"><X size={11} /></button>
    </span>
  );
}

// 知识点智能联想输入框：优先匹配当前学科标准考点与已有标签（支持拼音/全半角/多关键词），
// 同时允许在未命中时显式新建自定义标签。
function TagAutocompleteInput({
  value,
  onChange,
  onSelect,
  standardPoints = [],
  existingTags = [],
  excludeTags = [],
  placeholder = '搜索标准考点或输入新标签…',
  allowCreate = true,
  showAddButton = true,
  buttonTitle = '添加知识点',
  style,
}) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  const excludeKeySet = useMemo(
    () => new Set((excludeTags || []).map(canonicalTagKey).filter(Boolean)),
    [excludeTags]
  );

  // 汇总全部已知候选（标准考点 + 题库已有自定义标签），保留规范化索引以防手打变体
  const { candidatePairs, metaMap, knownByKey } = useMemo(() => {
    const existingCountMap = new Map();
    for (const item of existingTags || []) {
      if (item && typeof item.name === 'string') {
        existingCountMap.set(item.name, item.count || 0);
      }
    }

    const meta = new Map();
    const byKey = new Map();

    for (const p of standardPoints || []) {
      if (typeof p !== 'string' || !p.trim()) continue;
      const key = canonicalTagKey(p);
      if (key && !byKey.has(key)) byKey.set(key, p);
      if (key && excludeKeySet.has(key)) continue;
      if (!meta.has(p)) {
        meta.set(p, { isStandard: true, count: existingCountMap.get(p) || 0 });
      }
    }

    for (const item of existingTags || []) {
      const name = item?.name;
      if (typeof name !== 'string' || !name.trim()) continue;
      const key = canonicalTagKey(name);
      if (key && !byKey.has(key)) byKey.set(key, name);
      if (key && excludeKeySet.has(key)) continue;
      if (!meta.has(name)) {
        meta.set(name, { isStandard: false, count: item.count || 0 });
      }
    }

    const pairs = Array.from(meta.entries())
      .sort((a, b) => (b[1].count - a[1].count) || (Number(b[1].isStandard) - Number(a[1].isStandard)))
      .map(([name, info]) => [name, info.count]);

    return { candidatePairs: pairs, metaMap: meta, knownByKey: byKey };
  }, [standardPoints, existingTags, excludeKeySet]);

  const trimmed = (value || '').trim();
  const inputKey = canonicalTagKey(trimmed);
  const exactKnownTag = inputKey ? knownByKey.get(inputKey) : null;
  const alreadyExcluded = inputKey ? excludeKeySet.has(inputKey) : false;

  const matchedOptions = useMemo(() => {
    return filterAndSortTags(candidatePairs, value).slice(0, 12);
  }, [candidatePairs, value]);

  const canShowCreate = Boolean(allowCreate && trimmed && !exactKnownTag && !alreadyExcluded);

  const dropdownItems = useMemo(() => {
    const items = matchedOptions.map((m) => ({
      type: 'pick',
      tag: m.tag,
      ranges: m.ranges,
      meta: metaMap.get(m.tag) || { isStandard: false, count: 0 },
    }));
    if (canShowCreate) {
      items.push({ type: 'create', tag: trimmed, ranges: [], meta: null });
    }
    return items;
  }, [matchedOptions, canShowCreate, trimmed, metaMap]);

  useEffect(() => {
    setActiveIdx(0);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  function commitTag(chosen) {
    if (!chosen) return;
    onSelect(chosen);
    setOpen(false);
    setActiveIdx(0);
  }

  function handleCommitByButton() {
    if (!trimmed) return;
    if (exactKnownTag) {
      if (!alreadyExcluded) commitTag(exactKnownTag);
      else setOpen(false);
      return;
    }
    if (allowCreate && !alreadyExcluded) {
      commitTag(trimmed);
    }
  }

  function handleKeyDown(e) {
    if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      if (dropdownItems.length > 0) {
        setActiveIdx((prev) => (prev + 1) % dropdownItems.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      if (dropdownItems.length > 0) {
        setActiveIdx((prev) => (prev - 1 + dropdownItems.length) % dropdownItems.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (open && dropdownItems.length > 0) {
        const idx = Math.min(activeIdx, dropdownItems.length - 1);
        const item = dropdownItems[idx];
        if (item) {
          commitTag(item.tag);
          return;
        }
      }
      handleCommitByButton();
    }
  }

  return (
    <div className="tag-ac-wrap" ref={wrapRef} style={style}>
      <div className="tag-ac-row">
        <input
          ref={inputRef}
          type="text"
          placeholder={placeholder}
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
        {showAddButton && (
          <button type="button" className="tag-ac-btn" onClick={handleCommitByButton} title={buttonTitle}>
            <Plus size={14} />
          </button>
        )}
      </div>
      {open && (dropdownItems.length > 0 || trimmed) && (
        <div className="tag-ac-dropdown">
          {dropdownItems.length > 0 ? (
            dropdownItems.map((item, idx) => (
              <button
                key={`${item.type}:${item.tag}`}
                type="button"
                className={
                  'tag-ac-item' +
                  (item.type === 'create' ? ' tag-ac-create' : '') +
                  (idx === activeIdx ? ' active' : '')
                }
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitTag(item.tag);
                }}
                title={item.tag}
              >
                <span className="tag-ac-name">
                  {item.type === 'create' ? (
                    `+ 新建自定义标签「${item.tag}」`
                  ) : item.ranges && item.ranges.length > 0 ? (
                    splitHighlightSegments(item.tag, item.ranges).map((seg, sIdx) =>
                      seg.highlight ? <mark key={sIdx} className="tag-hl">{seg.text}</mark> : seg.text
                    )
                  ) : (
                    item.tag
                  )}
                </span>
                {item.type === 'pick' && item.meta && (
                  <span className={'tag-ac-badge ' + (item.meta.isStandard ? 'std' : 'custom')}>
                    {item.meta.isStandard
                      ? (item.meta.count > 0 ? `标准 · ${item.meta.count}` : '标准')
                      : `已有 · ${item.meta.count}`}
                  </span>
                )}
              </button>
            ))
          ) : (
            <div className="tag-ac-empty">
              {alreadyExcluded ? '当前题目已包含该知识点' : '未匹配到候选知识点'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// 五星难度评分组件
// ============== DATE VIEW HELPERS ==============

function getDateKey(dateStr, viewType) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');

  if (viewType === 'day') {
    return { key: `${y}-${m}-${dd}`, label: `${y}-${m}-${dd}` };
  }
  if (viewType === 'month') {
    return { key: `${y}-${m}`, label: `${y}-${m}` };
  }
  if (viewType === 'week') {
    const day = d.getDay(); // 0=Sun, 1=Mon
    const diff = day === 0 ? 6 : day - 1; // days back to Monday
    const monday = new Date(d);
    monday.setDate(d.getDate() - diff);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);

    const wy = monday.getFullYear();
    const wm = String(monday.getMonth() + 1).padStart(2, '0');
    const wmd = String(monday.getDate()).padStart(2, '0');
    const wsd = String(sunday.getDate()).padStart(2, '0');

    let label;
    if (monday.getMonth() === sunday.getMonth()) {
      label = `${wy}-${wm}-${wmd}-${wsd}`;
    } else {
      const wsm = String(sunday.getMonth() + 1).padStart(2, '0');
      label = `${wy}-${wm}-${wmd} 至 ${wsm}-${wsd}`;
    }
    return { key: `${wy}-${wm}-${wmd}`, label };
  }
  return null;
}

// ============== STAR RATING ==============

function StarRating({ value, onChange, readonly = false, size = 18 }) {
  const [hover, setHover] = useState(0);
  const stars = [];
  for (let i = 1; i <= 5; i++) {
    const filled = i <= (hover || value || 0);
    stars.push(
      <span
        key={i}
        className={`star-rating-star${filled ? ' filled' : ''}${!readonly ? ' clickable' : ''}`}
        style={{ fontSize: size, cursor: readonly ? 'default' : 'pointer' }}
        onMouseEnter={() => !readonly && setHover(i)}
        onMouseLeave={() => !readonly && setHover(0)}
        onClick={() => !readonly && onChange && onChange(i)}
      >
        ★
      </span>
    );
  }
  return <span className="star-rating">{stars}</span>;
}

// ============== PROBLEM CARD ==============

// 掌握程度：红/黄/绿三色灯，仅凭灯色即可判断掌握情况
const MASTERY_META = {
  mastered: { label: '已掌握', color: '#2E9E5B' }, // 绿灯
  practice: { label: '勤复习', color: '#D9A013' }, // 黄灯
  unfamiliar: { label: '待攻克', color: '#D64545' }, // 红灯（默认）
};

// 找相似题的匹配类型（与后端 similar.py 的 match_kind 一致）
const SIMILAR_KIND_META = {
  same: { label: '同题', icon: '🟢', color: '#1f8a55', desc: '与输入题目相同或几乎相同' },
  variant: { label: '变体', icon: '🟡', color: '#a97f12', desc: '与输入题目结构相同，数据或字母等略有变化' },
  similar: { label: '类似', icon: '🔵', color: '#3b6cc4', desc: '考查相似知识点与题型' },
  weak: { label: '弱相关', icon: '⚪', color: '#7b8494', desc: '相关性较弱，仅供参考' },
};

function MasteryLight({ mastery, size = 12 }) {
  const meta = MASTERY_META[mastery] || MASTERY_META.unfamiliar;
  return (
    <span className="mastery-light"
      style={{ width: size, height: size, background: meta.color }}
      title={meta.label} />
  );
}

function ProblemCard({
  problem,
  imageUrl,
  onClick,
  onImageDoubleClick,
  showOverdue,
  reminder,
  reminderLoading,
  extraFooter,
  selectable = false,
  selectedIndex = 0,
  onToggleSelect,
  onPreviewDetail,
}) {
  const isOverdue = showOverdue && problem.is_focus_overdue;
  const isSelected = selectable && selectedIndex > 0;
  return (
    <div
      className={
        'card' +
        (isOverdue ? ' card-overdue' : '') +
        (showOverdue ? ' card-focus-context' : '') +
        (selectable ? ' selectable' : '') +
        (isSelected ? ' selected' : '')
      }
      onClick={selectable ? () => onToggleSelect?.(problem.file_path) : onClick}
    >
      {selectable && (
        <div
          className={'card-pick-badge' + (isSelected ? ' checked' : '')}
          title={isSelected ? '点击取消选中' : '点击加入题集篮'}
        >
          {isSelected ? `#${selectedIndex}` : ''}
        </div>
      )}
      {selectable && onPreviewDetail && (
        <button
          type="button"
          className="card-pick-detail-btn"
          onClick={(e) => {
            e.stopPropagation();
            onPreviewDetail();
          }}
          title="查看原题详情"
        >
          详情
        </button>
      )}
      {problem.is_focus_practice === 1 && !selectable && (
        <div className="card-focus-badge">重点练</div>
      )}
      <div className="card-thumb"
        onClick={!selectable && onImageDoubleClick ? (e) => e.stopPropagation() : undefined}
        onDoubleClick={onImageDoubleClick ? (e) => { e.stopPropagation(); onImageDoubleClick(); } : undefined}
        title={onImageDoubleClick ? '双击查看题目详情' : undefined}>
        <img src={imageUrl} alt={problem.title} loading="lazy" />
      </div>
      <div className="card-body">
        <p className="card-title">{problem.title || '未命名题目'}</p>
        <div className="card-tags">
          {(problem.tags || []).slice(0, 4).map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div className="card-meta">
          <span className="card-mastery">
            <MasteryLight mastery={problem.mastery} size={13} />
            <span>{(MASTERY_META[problem.mastery] || MASTERY_META.unfamiliar).label}</span>
          </span>
          <StarRating value={problem.difficulty} readonly size={14} />
          {(problem.practice_count > 0) && (
            <span className="card-practice">练习 {problem.practice_count} 次</span>
          )}
        </div>
        {isOverdue && (
          <div className="card-overdue-info">
            ⏰ {problem.inactive_days_text || '0 天'}未练习
          </div>
        )}
        {showOverdue && reminder && (
          <div className="card-reminder">
            💬 {reminder}
          </div>
        )}
        {showOverdue && reminderLoading && !reminder && (
          <div className="card-reminder loading">
            <Loader2 size={11} className="spin" /> 生成鼓励语…
          </div>
        )}
        {extraFooter && <div className="card-extra-footer">{extraFooter}</div>}
      </div>
    </div>
  );
}

// ============== ZOOMABLE IMAGE PREVIEW ==============
// 窗口随图片整体缩放：滚轮/按钮改变图片显示尺寸，预览窗口同步变大变小，
// 超出屏幕时容器内部出现滚动条；双击切换 适应窗口/100%。

function ZoomableImagePreview({
  src,
  alt,
  onClose,
  images,
  index = 0,
  onNavigate,
  floating = false,
  initialAlign = 'center',
}) {
  // 翻页支持：传入 images（src 数组）+ index + onNavigate 时，可用左右箭头/键盘切换多张图片
  const navList = Array.isArray(images) && images.length > 0 ? images : [src];
  const safeIndex = Math.min(Math.max(index, 0), navList.length - 1);
  const currentSrc = navList[safeIndex];
  const canNav = navList.length > 1 && typeof onNavigate === 'function';
  const hasPrev = canNav && safeIndex > 0;
  const hasNext = canNav && safeIndex < navList.length - 1;

  const scrollRef = useRef(null);
  const dialogRef = useRef(null);
  const prevFocusRef = useRef(null);
  const floatingRef = useRef(floating);
  floatingRef.current = floating;
  const [nat, setNat] = useState(null);   // { w, h } 自然尺寸
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const scaleRef = useRef(1);
  scaleRef.current = scale;
  const natRef = useRef(null);
  natRef.current = nat;

  // 拖拽移动预览窗口
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef(null);
  const userDraggedRef = useRef(false);

  function onDragStart(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    userDraggedRef.current = true;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
    window.addEventListener('mousemove', onDragMove);
    window.addEventListener('mouseup', onDragEnd);
  }

  function onDragMove(e) {
    const d = dragRef.current;
    if (!d) return;
    let x = d.origX + (e.clientX - d.startX);
    let y = d.origY + (e.clientY - d.startY);
    // 边界限制：窗口整体不超出视口（基于当前窗口尺寸夹紧）
    const el = dialogRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (r.width < vw) {
        const half = (vw - r.width) / 2;
        x = Math.max(-half, Math.min(half, x));
      } else {
        x = 0;
      }
      if (r.height < vh) {
        const half = (vh - r.height) / 2;
        y = Math.max(-half, Math.min(half, y));
      } else {
        y = 0;
      }
    }
    setOffset({ x, y });
  }

  function onDragEnd() {
    dragRef.current = null;
    window.removeEventListener('mousemove', onDragMove);
    window.removeEventListener('mouseup', onDragEnd);
  }

  const ZOOM_MIN = 0.05;
  const ZOOM_MAX = 10;
  const ZOOM_STEP = 1.25;

  // 图片加载完成：计算适应屏幕的初始缩放，并按需靠左停靠
  function handleImgLoad(e) {
    if (natRef.current) return;
    const w = e.target.naturalWidth || 1;
    const h = e.target.naturalHeight || 1;
    setNat({ w, h });
    const fitScale = computeFitScale(w, h);
    setScale(fitScale);
    if (floating && initialAlign === 'left' && window.innerWidth >= 1024 && !userDraggedRef.current) {
      const dialogW = Math.min(window.innerWidth * 0.92, Math.round(w * fitScale)) + 24;
      setOffset({ x: computeFloatingLeftOffset(dialogW, window.innerWidth, 16), y: 0 });
    }
  }

  function computeFitScale(w, h) {
    // 使用滚动容器的 CSS 最大边界，避免容器被当前图片尺寸撑小时影响旋转后的适配计算
    return computePreviewFitScale(
      w,
      h,
      window.innerWidth,
      window.innerHeight,
      Boolean(floating && initialAlign === 'left')
    );
  }

  // 打开时记录焦点、关闭后恢复（悬浮模式下避免用户正在右侧打字时被抢回焦点）
  useEffect(() => {
    prevFocusRef.current = document.activeElement;
    dialogRef.current?.focus?.();
    return () => {
      if (!floatingRef.current || dialogRef.current?.contains(document.activeElement)) {
        prevFocusRef.current?.focus?.();
      }
    };
  }, []);

  // Esc 关闭
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  // 切换图片时重置缩放/位移（若用户已手动拖动过则保留当前悬浮位置）
  useLayoutEffect(() => {
    setNat(null);
    setScale(1);
    setRotation(0);
    scaleRef.current = 1;
    if (!userDraggedRef.current) {
      setOffset({ x: 0, y: 0 });
    }
  }, [currentSrc]);

  // 键盘左右方向键翻页（右侧输入文本时不拦截方向键）
  useEffect(() => {
    if (!canNav) return;
    const handler = (e) => {
      const activeEl = document.activeElement;
      const tag = activeEl?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || activeEl?.isContentEditable) {
        return;
      }
      if (e.key === 'ArrowLeft' && hasPrev) { e.preventDefault(); onNavigate(safeIndex - 1); }
      if (e.key === 'ArrowRight' && hasNext) { e.preventDefault(); onNavigate(safeIndex + 1); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [canNav, hasPrev, hasNext, safeIndex, onNavigate]);

  // 滚轮缩放：保持光标下的图像点不动（调整滚动位置补偿）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    function onWheel(e) {
      e.preventDefault();
      const n = natRef.current;
      if (!n) return;
      const oldScale = scaleRef.current;
      const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
      const newScale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, oldScale * factor));
      if (newScale === oldScale) return;
      // 光标相对容器的位置 → 图片坐标
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const ix = (el.scrollLeft + px) / oldScale;  // 图片上的点（自然像素）
      const iy = (el.scrollTop + py) / oldScale;
      scaleRef.current = newScale;
      setScale(newScale);
      // 缩放后调整滚动条，让该点仍在光标下
      requestAnimationFrame(() => {
        el.scrollLeft = ix * newScale - px;
        el.scrollTop = iy * newScale - py;
      });
    }
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [nat]);

  function zoomCentered(target) {
    const el = scrollRef.current;
    const n = natRef.current;
    if (!el || !n) return;
    const oldScale = scaleRef.current;
    const newScale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, target));
    if (newScale === oldScale) return;
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    const ix = (el.scrollLeft + cx) / oldScale;
    const iy = (el.scrollTop + cy) / oldScale;
    setScale(newScale);
    requestAnimationFrame(() => {
      el.scrollLeft = ix * newScale - cx;
      el.scrollTop = iy * newScale - cy;
    });
  }

  function zoomIn() { zoomCentered(scaleRef.current * ZOOM_STEP); }
  function zoomOut() { zoomCentered(scaleRef.current / ZOOM_STEP); }
  function showActual() { zoomCentered(1); }
  function rotateImage() {
    const n = natRef.current;
    if (!n) return;
    const nextRotation = (rotation + 90) % 360;
    const isQuarterTurn = nextRotation % 180 !== 0;
    const width = isQuarterTurn ? n.h : n.w;
    const height = isQuarterTurn ? n.w : n.h;
    setRotation(nextRotation);
    setScale(computeFitScale(width, height));
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) { el.scrollLeft = 0; el.scrollTop = 0; }
    });
  }
  function resetFit() {
    const n = natRef.current;
    if (!n) return;
    const isQuarterTurn = rotation % 180 !== 0;
    setScale(computeFitScale(isQuarterTurn ? n.h : n.w, isQuarterTurn ? n.w : n.h));
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) { el.scrollLeft = 0; el.scrollTop = 0; }
    });
  }

  function handleDoubleClick() {
    const n = natRef.current;
    if (!n) return;
    const fit = computeFitScale(n.w, n.h);
    if (Math.abs(scaleRef.current - fit) < 0.01) {
      showActual();
    } else {
      resetFit();
    }
  }

  const zoomPercent = Math.round(scale * 100);
  const isQuarterTurn = rotation % 180 !== 0;
  const displayWidth = nat ? (isQuarterTurn ? nat.h : nat.w) : 0;
  const displayHeight = nat ? (isQuarterTurn ? nat.w : nat.h) : 0;
  const fitScale = nat ? computeFitScale(displayWidth, displayHeight) : 1;
  const nearFit = Math.abs(scale - fitScale) < 0.01;

  return (
    <div
      className={'image-preview-overlay' + (floating ? ' floating' : '')}
      onClick={floating ? undefined : onClose}
    >
      <div className="image-preview-modal zoomable" ref={dialogRef} tabIndex={-1}
        role="dialog" aria-modal={floating ? undefined : 'true'} aria-label={alt || '图片预览'}
        onClick={(e) => e.stopPropagation()}
        style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}>
        <button className="modal-close" onClick={onClose} title="关闭 (Esc)"><X size={16} /></button>
        <div className="zoom-preview-handle" onMouseDown={onDragStart}
          title="按住拖动移动预览窗口">
          <span className="zoom-preview-handle-title">{alt || '图片预览'}</span>
          <span className="zoom-preview-handle-hint">
            {floating ? '按住拖动 · 右侧可直接滚动' : '按住拖动移动'}
          </span>
        </div>
        <div
          ref={scrollRef}
          className="zoom-preview-scroll"
          onDoubleClick={handleDoubleClick}
          title="滚轮缩放 · 双击切换 适应窗口/原始大小"
        >
          <div className="zoom-preview-image-frame" style={nat ? {
            width: displayWidth * scale,
            height: displayHeight * scale,
          } : { visibility: 'hidden', width: '92vw', height: '80vh' }}>
            <img
              key={currentSrc}
              src={currentSrc}
              alt={alt || '图片预览'}
              draggable={false}
              onLoad={handleImgLoad}
              style={nat ? {
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: nat.w * scale,
                height: nat.h * scale,
                transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
              } : { maxWidth: '92vw', maxHeight: '80vh' }}
            />
          </div>
        </div>
        <div className="zoom-preview-toolbar">
          <button className="zoom-tool-btn" onClick={zoomOut}
            disabled={!nat || scale <= ZOOM_MIN} title="缩小">
            <ZoomOut size={15} />
          </button>
          <span className="zoom-tool-label" onClick={resetFit} title="点击恢复适应窗口">
            {zoomPercent}%
          </span>
          <button className="zoom-tool-btn" onClick={zoomIn}
            disabled={!nat || scale >= ZOOM_MAX} title="放大">
            <ZoomIn size={15} />
          </button>
          <span className="zoom-tool-sep" />
          <button className="zoom-tool-btn" onClick={showActual}
            disabled={!nat || Math.abs(scale - 1) < 0.01} title="原始大小 100%">
            <span style={{ fontSize: 11, fontWeight: 700 }}>1:1</span>
          </button>
          <button className="zoom-tool-btn" onClick={resetFit}
            disabled={!nat || nearFit} title="适应窗口">
            <Maximize size={14} />
          </button>
          <button className="zoom-tool-btn" onClick={rotateImage}
            disabled={!nat} title="顺时针旋转 90°" aria-label="顺时针旋转 90°">
            <RotateCw size={15} />
          </button>
          {canNav && (
            floating ? (
              <>
                <span className="zoom-tool-sep" />
                <button
                  type="button"
                  className="zoom-tool-btn"
                  onClick={() => onNavigate(safeIndex - 1)}
                  disabled={!hasPrev}
                  title="上一张 ←"
                  aria-label="上一张"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="zoom-tool-label" style={{ minWidth: 'auto', cursor: 'default' }} title="图片序号">
                  {safeIndex + 1} / {navList.length}
                </span>
                <button
                  type="button"
                  className="zoom-tool-btn"
                  onClick={() => onNavigate(safeIndex + 1)}
                  disabled={!hasNext}
                  title="下一张 →"
                  aria-label="下一张"
                >
                  <ChevronRight size={15} />
                </button>
              </>
            ) : (
              <>
                <span className="zoom-tool-sep" />
                <span className="zoom-tool-label" style={{ minWidth: 'auto' }} title="图片序号">{safeIndex + 1} / {navList.length}</span>
              </>
            )
          )}
        </div>
      </div>
      {!floating && hasPrev && (
        <button className="zoom-preview-nav left" onClick={(e) => { e.stopPropagation(); onNavigate(safeIndex - 1); }}
          title="上一张 ←">
          <ChevronLeft size={22} />
        </button>
      )}
      {!floating && hasNext && (
        <button className="zoom-preview-nav right" onClick={(e) => { e.stopPropagation(); onNavigate(safeIndex + 1); }}
          title="下一张 →">
          <ChevronRight size={22} />
        </button>
      )}
    </div>
  );
}

// ============== 知识库 tab（sida-agent 集成） ==============

const KB_SUBJECTS = [
  { value: 'physics', label: '物理' },
  { value: 'chemistry', label: '化学' },
  { value: 'math', label: '数学' },
];

// Markdown + LaTeX 公式渲染（sida-agent 回答含 $...$ / $$...$$ 与来源标注）
// memo：解析 markdown + KaTeX 排版开销大，text 未变时跳过重渲染（否则每次敲字都会全量重解析）
const KB_REMARK_PLUGINS = [remarkGfm, remarkMath];
const KB_REHYPE_PLUGINS = [rehypeKatex, rehypeKbStructure];

const KbMarkdown = React.memo(function KbMarkdown({ text }) {
  return (
    <div className="kb-md">
      <ReactMarkdown remarkPlugins={KB_REMARK_PLUGINS} rehypePlugins={KB_REHYPE_PLUGINS}>
        {text || ''}
      </ReactMarkdown>
    </div>
  );
});

const AiSummaryMarkdown = React.memo(function AiSummaryMarkdown({ text }) {
  const normalized = useMemo(() => normalizeMathDelimiters(text || ''), [text]);
  return (
    <div className="ai-sum-md">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
        {normalized}
      </ReactMarkdown>
    </div>
  );
});

const AiSummaryView = React.memo(function AiSummaryView({
  summary,
  collapsible = true,
  maxCollapsedHeight = 520,
  resetKey = '',
  showHeader = true,
  headerRight = null,
}) {
  const parsed = useMemo(() => parseSummary(summary || ''), [summary]);
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const bodyRef = useRef(null);

  useEffect(() => {
    setExpanded(false);
  }, [resetKey, summary]);

  useLayoutEffect(() => {
    if (!collapsible) {
      setIsOverflowing(false);
      return;
    }
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      setIsOverflowing(el.scrollHeight > maxCollapsedHeight + 12);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [parsed, collapsible, maxCollapsedHeight, resetKey]);

  if (!summary || parsed.sections.length === 0) return null;

  const isClamped = Boolean(collapsible && !expanded && isOverflowing);

  return (
    <div className={'ai-sum-card' + (!showHeader ? ' compact' : '')}>
      {showHeader && (
        <div className="ai-sum-head">
          <div className="ai-sum-head-left">
            <span className="ai-badge">AI 思路</span>
            {parsed.sections.length > 1 && (
              <span className="ai-sum-count">共 {parsed.sections.length} 问</span>
            )}
          </div>
          {headerRight && <div className="ai-sum-head-right">{headerRight}</div>}
        </div>
      )}
      <div
        ref={bodyRef}
        className={'ai-sum-body' + (isClamped ? ' clamped' : '')}
        style={isClamped ? { maxHeight: `${maxCollapsedHeight}px` } : undefined}
      >
        {parsed.sections.map((sec, sIdx) => (
          <div key={sIdx} className="ai-sum-section">
            {sec.label && (
              <div className="ai-sum-q-header">
                <span className="ai-sum-q-badge">{sec.label}</span>
              </div>
            )}
            {sec.blocks.map((block, bIdx) => {
              if (block.type === 'idea') {
                return (
                  <div key={bIdx} className="ai-sum-idea">
                    <span className="ai-sum-tag idea">思路</span>
                    <div className="ai-sum-block-text">
                      <AiSummaryMarkdown text={block.text} />
                    </div>
                  </div>
                );
              }
              if (block.type === 'conclusion') {
                return (
                  <div key={bIdx} className="ai-sum-conclusion">
                    <span className="ai-sum-tag conclusion">结论</span>
                    <div className="ai-sum-block-text">
                      <AiSummaryMarkdown text={block.text} />
                    </div>
                  </div>
                );
              }
              if (block.type === 'step') {
                const circled = isCircledStepNum(block.num);
                const nested =
                  circled &&
                  sec.blocks
                    .slice(0, bIdx)
                    .some((prev) => prev.type === 'step' && !isCircledStepNum(prev.num));
                return (
                  <div
                    key={bIdx}
                    className={
                      'ai-sum-step' +
                      (circled ? ' is-circled' : '') +
                      (nested ? ' is-nested' : '')
                    }
                  >
                    <span className={'ai-sum-step-num' + (circled ? ' circled' : '')}>
                      {block.num}
                    </span>
                    <div className="ai-sum-step-body">
                      {block.title && <div className="ai-sum-step-title">{block.title}</div>}
                      {block.text && <AiSummaryMarkdown text={block.text} />}
                    </div>
                  </div>
                );
              }
              return (
                <div key={bIdx} className="ai-sum-para">
                  <AiSummaryMarkdown text={block.text} />
                </div>
              );
            })}
          </div>
        ))}
        {isClamped && <div className="ai-sum-fade" aria-hidden="true" />}
      </div>
      {collapsible && isOverflowing && (
        <div className="ai-sum-expand-bar">
          <button
            type="button"
            className="ai-sum-expand-btn"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? '收起 ▴' : '展开全部 ▾'}
          </button>
        </div>
      )}
    </div>
  );
});

const SolutionRichEditor = React.memo(function SolutionRichEditor({
  problemKey,
  initialHtml,
  onContentChange,
  onBlurSave,
  onPasteImage,
  placeholder,
}) {
  const editorRef = useRef(null);
  const onContentChangeRef = useRef(onContentChange);
  onContentChangeRef.current = onContentChange;
  const [isEmpty, setIsEmpty] = useState(() => !solutionHtmlToPlainText(initialHtml || '').trim());
  const [activeBold, setActiveBold] = useState(false);
  const [activeColor, setActiveColor] = useState(SOLUTION_DEFAULT_COLOR);
  const [activeHighlight, setActiveHighlight] = useState(false);

  // 仅在切换题目时同步初始富文本，避免每次敲字重置选区与中文输入法
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.innerHTML = initialHtml || '';
    setIsEmpty(!solutionHtmlToPlainText(initialHtml || '').trim());
    setActiveBold(false);
    setActiveColor(SOLUTION_DEFAULT_COLOR);
    setActiveHighlight(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problemKey]);

  function refreshActiveFormat() {
    const el = editorRef.current;
    if (!el || typeof window === 'undefined') return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const anchor = sel.anchorNode;
    if (!anchor || !el.contains(anchor)) return;
    try {
      setActiveBold(Boolean(document.queryCommandState('bold')));
    } catch { /* ignore */ }
    try {
      const fc = normalizeColorHex(document.queryCommandValue('foreColor'));
      setActiveColor(fc || SOLUTION_DEFAULT_COLOR);
    } catch { /* ignore */ }
    try {
      const hc = normalizeColorHex(document.queryCommandValue('hiliteColor')) ||
        normalizeColorHex(document.queryCommandValue('backColor'));
      setActiveHighlight(hc === SOLUTION_HIGHLIGHT_BG);
    } catch { /* ignore */ }
  }

  useEffect(() => {
    const onSelectionChange = () => refreshActiveFormat();
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, []);

  function syncFromDom() {
    const el = editorRef.current;
    if (!el) return;
    const rawHtml = el.innerHTML;
    const safeHtml = sanitizeSolutionHtml(rawHtml);
    const plainText = solutionHtmlToPlainText(safeHtml || rawHtml).trimEnd();
    const empty = !plainText.trim();
    setIsEmpty(empty);
    if (onContentChangeRef.current) {
      onContentChangeRef.current({
        text: empty ? '' : plainText,
        html: empty ? '' : safeHtml,
      });
    }
  }

  function keepSelectionMouseDown(e) {
    e.preventDefault();
  }

  function toggleBold() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    try { document.execCommand('bold'); } catch { /* ignore */ }
    syncFromDom();
    refreshActiveFormat();
  }

  function applyColor(hex) {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    try { document.execCommand('styleWithCSS', false, true); } catch { /* ignore */ }
    try { document.execCommand('foreColor', false, hex); } catch { /* ignore */ }
    syncFromDom();
    refreshActiveFormat();
  }

  function toggleHighlight() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    try { document.execCommand('styleWithCSS', false, true); } catch { /* ignore */ }
    const nextBg = activeHighlight ? 'transparent' : SOLUTION_HIGHLIGHT_BG;
    let ok = false;
    try { ok = document.execCommand('hiliteColor', false, nextBg); } catch { ok = false; }
    if (!ok) {
      try { document.execCommand('backColor', false, nextBg); } catch { /* ignore */ }
    }
    syncFromDom();
    refreshActiveFormat();
  }

  function clearFormatting() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    try { document.execCommand('removeFormat'); } catch { /* ignore */ }
    try { document.execCommand('styleWithCSS', false, true); } catch { /* ignore */ }
    try { document.execCommand('foreColor', false, SOLUTION_DEFAULT_COLOR); } catch { /* ignore */ }
    try { document.execCommand('hiliteColor', false, 'transparent'); } catch { /* ignore */ }
    syncFromDom();
    refreshActiveFormat();
  }

  function handleKeyDown(e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleBold();
    }
  }

  function handlePaste(e) {
    const items = Array.from(e.clipboardData?.items || []);
    const imageItem = items.find((item) => item.type.startsWith('image/'));
    if (imageItem) {
      e.preventDefault();
      const file = imageItem.getAsFile();
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => onPasteImage?.(reader.result, file.type.split('/')[1] || 'png');
      reader.readAsDataURL(file);
      return;
    }

    const plain = e.clipboardData?.getData('text/plain');
    if (plain != null) {
      e.preventDefault();
      let inserted = false;
      try { inserted = document.execCommand('insertText', false, plain); } catch { inserted = false; }
      if (!inserted) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          range.deleteContents();
          const textNode = document.createTextNode(plain);
          range.insertNode(textNode);
          range.setStartAfter(textNode);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
      syncFromDom();
      refreshActiveFormat();
    }
  }

  return (
    <div className="solution-editor-wrap">
      <div className="solution-toolbar" role="toolbar" aria-label="解答文本格式工具栏">
        <button
          type="button"
          className={'solution-tool-btn' + (activeBold ? ' active' : '')}
          onMouseDown={keepSelectionMouseDown}
          onClick={toggleBold}
          title="加粗（Ctrl+B）"
          aria-label="加粗"
        >
          <Bold size={14} />
        </button>
        <span className="solution-tool-sep" />
        {SOLUTION_TEXT_COLORS.map((c) => (
          <button
            key={c.key}
            type="button"
            className={'solution-color-dot' + (activeColor === c.hex ? ' active' : '')}
            style={{ backgroundColor: c.hex }}
            onMouseDown={keepSelectionMouseDown}
            onClick={() => applyColor(c.hex)}
            title={c.label}
            aria-label={c.label}
          />
        ))}
        <span className="solution-tool-sep" />
        <button
          type="button"
          className={'solution-tool-btn highlight' + (activeHighlight ? ' active' : '')}
          onMouseDown={keepSelectionMouseDown}
          onClick={toggleHighlight}
          title={activeHighlight ? '取消荧光黄高亮' : '荧光黄高亮重点'}
          aria-label="荧光黄高亮"
        >
          <Highlighter size={14} />
        </button>
        <button
          type="button"
          className="solution-tool-btn"
          onMouseDown={keepSelectionMouseDown}
          onClick={clearFormatting}
          title="清除所选文字格式"
          aria-label="清除格式"
        >
          <Eraser size={14} />
        </button>
      </div>
      <div
        ref={editorRef}
        className="solution-rich-editor"
        contentEditable
        suppressContentEditableWarning
        data-empty={isEmpty ? 'true' : 'false'}
        data-placeholder={placeholder}
        onInput={syncFromDom}
        onKeyUp={refreshActiveFormat}
        onMouseUp={refreshActiveFormat}
        onFocus={refreshActiveFormat}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={() => {
          syncFromDom();
          onBlurSave?.();
        }}
      />
    </div>
  );
});

function KbServiceBanner({ health, healthLoading, onRetry }) {
  if (healthLoading) {
    return <div className="kb-banner info"><Loader2 size={14} className="spin" /> 正在连接知识库服务…</div>;
  }
  if (health && health.error) {
    return (
      <div className="kb-banner error">
        <AlertCircle size={14} /> {health.error}
        <button className="kb-banner-retry" onClick={onRetry}>重试</button>
      </div>
    );
  }
  if (health) {
    return (
      <div className="kb-banner ok">
        <Link2 size={14} /> 已连接 · 图谱 {health.graph_nodes} 节点 / 向量 {health.vector_count} 条
      </div>
    );
  }
  return null;
}

// ---- 子视图①：教材清单 ----
function KbBooks({ health, healthLoading, onRetry }) {
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true); setError('');
    try {
      const data = await AgentAPI.books();
      setBooks(data.books || []);
    } catch (e) {
      setError(e.message || '加载失败'); setBooks([]);
    } finally { setLoading(false); }
  }
  useEffect(() => { if (health && !health.error) load(); }, [health]);

  return (
    <div>
      <div className="kb-toolbar">
        <span className="kb-toolbar-title">入库教材（{books.length}）</span>
        <button className="kb-btn" onClick={() => { onRetry && onRetry(); load(); }} disabled={loading || healthLoading}>
          {loading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} 刷新
        </button>
      </div>
      {error && <div className="save-msg error" style={{ marginTop: 8 }}>{error}</div>}
      {!error && !loading && books.length === 0 && (
        <div className="empty"><BookOpen size={36} /><p>知识库中暂无教材</p>
          <p style={{ fontSize: 13 }}>到「导入」子页把教材 PDF 灌入知识库</p></div>
      )}
      <div className="kb-books-grid">
        {books.map((b) => (
          <div key={b.pdf_id} className="kb-book-card">
            <div className="kb-book-name"><BookOpen size={15} style={{ verticalAlign: -2, marginRight: 5 }} />{b.name}</div>
            <div className="kb-book-id" title={b.pdf_id}>pdf_id: {b.pdf_id}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// 把知识库回答末尾的「【教材原图】」区块拆出来：正文 + 图片缩略图列表。
// sida-agent 的答案 Markdown 以「---」+「## 【教材原图】」+ 若干 **教材第 N 页** /
// ![..](url) 结尾（见其 storage/image_store.render_image_section）；URL 经后端改写为
// 指向 sida-agent /pdf_images 静态挂载的绝对地址，浏览器可直接加载。
const KB_IMAGE_SECTION_RE = /\n-{3,}\s*\n+#{1,6}\s*【教材原图】/;
function splitKbAnswer(text) {
  if (!text) return { body: text || '', images: [] };
  const m = KB_IMAGE_SECTION_RE.exec(text);
  if (!m) return { body: text, images: [] };
  const body = text.slice(0, m.index).replace(/\n-{3,}\s*$/, '').trimEnd();
  const section = text.slice(m.index);
  const images = [];
  const imgRe = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
  let g;
  while ((g = imgRe.exec(section))) {
    const alt = (g[1] || '').trim();
    images.push({ url: g[2], label: alt || `图 ${images.length + 1}` });
  }
  return { body, images };
}

// 单条消息（用户提问 / 知识库回答）的渲染；供轮次分组使用
// memo：输入框敲字会重渲染整个 KbChat，消息对象引用未变时跳过，避免全量重排 markdown
const KbMsgNode = React.memo(function KbMsgNode({ m, extraActions = null }) {
  // 关联教材原图：点缩略图放大，左右方向键 / 箭头翻页（-1 = 预览关闭）
  const [previewIdx, setPreviewIdx] = useState(-1);
  const isAssistant = m.role === 'assistant';
  const split = isAssistant ? splitKbAnswer(m.content) : { body: m.content, images: [] };
  const userParts = !isAssistant ? stripProblemKbContext(m.content) : null;
  const images = split.images;
  return (
    <div className={'kb-msg ' + m.role}>
      <div className="kb-msg-role">{m.role === 'user' ? '我' : '知识库'}</div>
      {isAssistant && m.thinking ? (
        <details className="kb-thinking"><summary>思考过程</summary><div>{m.thinking}</div></details>
      ) : null}
      {isAssistant ? (
        <KbMarkdown text={split.body} />
      ) : (
        <>
          <div className="kb-msg-user">{userParts.displayQuestion}</div>
          {userParts.contextBlock && (
            <details className="kb-ctx-pill">
              <summary>📎 已附带错题背景</summary>
              <pre>{userParts.contextBlock}</pre>
            </details>
          )}
        </>
      )}
      {m._streaming && !m.content && <span className="kb-streaming-hint"><Loader2 size={12} className="spin" /> 生成中…</span>}
      {isAssistant && images.length > 0 && (
        <div className="kb-textbook-images">
          <div className="kb-textbook-images-head">
            <Images size={13} /> 关联教材原图（{images.length}）· 点击放大，← / → 翻页
          </div>
          <div className="kb-thumb-strip">
            {images.map((im, i) => (
              <button key={im.url + '#' + i} type="button" className="kb-thumb" title={im.label}
                onClick={() => setPreviewIdx(i)}>
                <img src={im.url} alt={im.label} loading="lazy" />
                <span className="kb-thumb-label">{im.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {m.meta && (m.meta.subject || m.meta.concept) && (
        <div className="kb-msg-meta">学科：{m.meta.subject || '—'}{m.meta.concept ? ` · 概念：${m.meta.concept}` : ''}</div>
      )}
      {isAssistant && extraActions && (
        <div className="kb-msg-actions">{extraActions}</div>
      )}
      {isAssistant && previewIdx >= 0 && images[previewIdx] && (
        <ZoomableImagePreview
          src={images[previewIdx].url}
          alt={images[previewIdx].label || '教材原图'}
          images={images.map((im) => im.url)}
          index={previewIdx}
          onNavigate={(i) => setPreviewIdx(Math.max(0, Math.min(images.length - 1, i)))}
          onClose={() => setPreviewIdx(-1)}
        />
      )}
    </div>
  );
});

// ---- 子视图②：多轮对话（SSE 流式） ----
function KbChat({ health, healthLoading }) {
  const serviceDown = health && health.error;
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsTotal, setSessionsTotal] = useState(0);      // 上游回传的会话总数
  const [sessionsOffset, setSessionsOffset] = useState(0);    // 已加载条数（= 下一页 offset）
  const [sessionsHasMore, setSessionsHasMore] = useState(false);
  const [sessionsLoadingMore, setSessionsLoadingMore] = useState(false);
  const sessionsPageSizeRef = useRef(20);                     // 每批条数（可配置，默认 20）
  const [currentId, setCurrentId] = useState('');
  const [messages, setMessages] = useState([]);   // {role:'user'|'assistant', content, thinking}
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef(null);
  const scrollRef = useRef(null);

  // 分批拉取会话列表：loadMore=false 拉首批（替换），true 追加下一页；
  // refresh=true 用于发完消息后只刷新第一页并与已加载的更旧会话合并（按 thread_id 去重），
  // 避免会话很多时每轮对话都全量重拉。
  async function loadSessions({ loadMore = false, refresh = false } = {}) {
    const limit = sessionsPageSizeRef.current;
    const offset = loadMore ? sessionsOffset : 0;
    if (loadMore) setSessionsLoadingMore(true); else setSessionsLoading(true);
    let needRetryFirstPage = false;
    try {
      const data = await AgentAPI.listSessions(limit, offset);
      const page = data.sessions || [];
      const total = data.total ?? page.length;
      // 越界校正：翻页翻空但库里仍有会话（并发删除等）→ 稍后重置回第一页
      needRetryFirstPage = offset > 0 && page.length === 0 && total > 0;
      if (!needRetryFirstPage && offset === 0) {
        setSessions((prev) => {
          if (!refresh) return page;
          const ids = new Set(page.map((s) => s.thread_id));
          return [...page, ...prev.filter((s) => !ids.has(s.thread_id))];
        });
      } else {
        setSessions((prev) => {
          const ids = new Set(prev.map((s) => s.thread_id));
          return [...prev, ...page.filter((s) => !ids.has(s.thread_id))];
        });
      }
      setSessionsTotal(total);
      setSessionsOffset(offset + page.length);
      setSessionsHasMore(!!data.has_more);
    } catch (e) { /* 服务未就绪时静默 */ }
    finally {
      setSessionsLoading(false);
      setSessionsLoadingMore(false);
      if (needRetryFirstPage) loadSessions(); // 越界校正：重新拉第一页
    }
  }
  useEffect(() => { if (!serviceDown) loadSessions(); }, [serviceDown]);

  // 每批条数可配置（全局配置 chat_session_page_size，默认 20，最大 200）
  useEffect(() => {
    API.getConfig().then((c) => {
      const n = Number(c.chat_session_page_size);
      if (n >= 1 && n <= 200) sessionsPageSizeRef.current = n;
    }).catch(() => { });
  }, []);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, streaming]);

  async function openSession(id) {
    if (streaming) return;
    setCurrentId(id); setError('');
    if (!id) { setMessages([]); return; }
    try {
      const data = await AgentAPI.getSession(id);
      setMessages((data.messages || []).map((m) => ({
        role: m.role === 'human' ? 'user' : 'assistant', content: m.content
      })));
    } catch (e) { setMessages([]); setError(e.message || '读取会话失败'); }
  }

  async function newSession() {
    if (streaming) return;
    try {
      const data = await AgentAPI.createSession();
      const id = data.thread_id;
      setSessions((s) => [{ thread_id: id, first_question: '（新会话）', turns: 0, updated_at: '' }, ...s]);
      setCurrentId(id); setMessages([]); setError('');
    } catch (e) { setError(e.message || '新建会话失败'); }
  }

  async function send() {
    const text = input.trim();
    if (!text || streaming) return;
    setError('');
    // 懒创建会话
    let sid = currentId;
    if (!sid) {
      try { const d = await AgentAPI.createSession(); sid = d.thread_id; setCurrentId(sid); }
      catch (e) { setError(e.message || '无法创建会话'); return; }
    }
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text }, { role: 'assistant', content: '', thinking: '', _streaming: true }]);
    setStreaming(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let acc = ''; let think = '';
    try {
      const resp = await fetch(`/api/agent/chat/sessions/${encodeURIComponent(sid)}/messages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, stream: true }), signal: ctrl.signal
      });
      if (!resp.ok) {
        const t = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status} ${t.slice(0, 200)}`);
      }
      await readSSEStream(resp, (evt) => {
        if (evt.type === 'token') { acc += evt.text || ''; patchLast({ content: acc }); }
        else if (evt.type === 'reasoning') { think += evt.text || ''; patchLast({ thinking: think }); }
        else if (evt.type === 'result') {
          const r = evt.data || {};
          if (r.reply) acc = r.reply;
          patchLast({ content: acc, _streaming: false, meta: { subject: r.target_subject, concept: r.target_concept, answer_path: r.answer_path } });
        }
        else if (evt.type === 'error') { setError(evt.detail || '流式返回错误'); patchLast({ _streaming: false }); }
      }, ctrl.signal);
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message || '对话请求失败');
    } finally {
      patchLast({ _streaming: false });
      setStreaming(false); abortRef.current = null;
      // 只刷新第一页（刚发言的会话必在第一页顶部），不再全量重拉
      loadSessions({ refresh: true });
    }
    function patchLast(patch) {
      setMessages((prev) => {
        if (prev.length === 0) return prev;
        const next = prev.slice();
        next[next.length - 1] = { ...next[next.length - 1], ...patch };
        return next;
      });
    }
  }

  function stop() { if (abortRef.current) abortRef.current.abort(); }

  if (serviceDown) {
    return <div className="empty"><AlertCircle size={36} /><p>知识库服务未连接</p>
      <p style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{health.error}</p></div>;
  }

  return (
    <div className="kb-chat-layout">
      <div className="kb-sessions">
        <div className="kb-toolbar">
          <span className="kb-toolbar-title">会话</span>
          <button className="kb-btn" onClick={newSession} disabled={streaming}><Plus size={14} /> 新建</button>
        </div>
        {sessionsLoading && <div style={{ padding: 10, color: 'var(--ink-soft)', fontSize: 13 }}><Loader2 size={14} className="spin" /> 加载中…</div>}
        <div className="kb-session-list">
          {sessions.map((s) => (
            <div key={s.thread_id} className={'kb-session-item' + (s.thread_id === currentId ? ' active' : '')}
              onClick={() => openSession(s.thread_id)} title={s.thread_id}>
              <div className="kb-session-title">{s.first_question || s.thread_id}</div>
              <div className="kb-session-meta">{s.turns || 0} 轮 · {formatTime(s.updated_at)}</div>
            </div>
          ))}
          {!sessionsLoading && sessions.length === 0 && (
            <div style={{ padding: '10px 8px', fontSize: 12.5, color: 'var(--ink-soft)' }}>暂无会话，点「新建」开始</div>
          )}
          {sessionsHasMore && (
            <button className="kb-btn" style={{ margin: '6px 8px' }}
              onClick={() => loadSessions({ loadMore: true })}
              disabled={sessionsLoadingMore || streaming}>
              {sessionsLoadingMore ? <><Loader2 size={14} className="spin" /> 加载中…</> : `加载更多（已加载 ${sessions.length} / 共 ${sessionsTotal}）`}
            </button>
          )}
          {!sessionsHasMore && sessions.length > 0 && (
            <div style={{ padding: '6px 8px', fontSize: 12, color: 'var(--ink-soft)' }}>已加载全部 {sessionsTotal} 个会话</div>
          )}
        </div>
      </div>

      <div className="kb-chat-main">
        <div className="kb-messages" ref={scrollRef}>
          {messages.length === 0 && (
            <div className="empty" style={{ padding: '40px 20px' }}><MessageSquare size={34} />
              <p>选择或新建一个会话，向知识库提问</p>
              <p style={{ fontSize: 13 }}>答案可溯源到教材页码，支持公式与教材原图</p></div>
          )}
          {(() => {
            // 按「用户提问 + 知识库回答」分轮，轮与轮之间用分隔线明显隔开
            const turns = [];
            messages.forEach((m) => {
              if (m.role === 'user') turns.push({ user: m, assistant: null });
              else if (turns.length && !turns[turns.length - 1].assistant) turns[turns.length - 1].assistant = m;
              else turns.push({ user: null, assistant: m });
            });
            return turns.map((t, ti) => (
              <div key={ti} className="kb-turn">
                {turns.length > 1 && <div className="kb-turn-label">第 {ti + 1} 轮</div>}
                {t.user && <KbMsgNode m={t.user} />}
                {t.assistant && <KbMsgNode m={t.assistant} />}
              </div>
            ));
          })()}
        </div>
        {error && <div className="save-msg error" style={{ margin: '0 12px 8px' }}>{error}</div>}
        <div className="kb-composer">
          <textarea className="kb-input" value={input} rows={3}
            placeholder="输入问题，Enter 发送 / Shift+Enter 换行"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
          {streaming
            ? <button className="kb-btn stop" onClick={stop}><Square size={14} /> 停止</button>
            : <button className="kb-btn primary" onClick={send} disabled={!input.trim()}><Send size={14} /> 发送</button>}
        </div>
      </div>
    </div>
  );
}

// ---- 本机文件选择弹窗：左侧盘符/主目录，右侧目录 + PDF 列表 ----
// 单击目录进入、单击 PDF 选中、双击 PDF 直接确认；也可在顶部地址栏直接输入路径跳转。
function PathPickerModal({ initialPath, onPick, onClose }) {
  const [cwd, setCwd] = useState('');
  const [parent, setParent] = useState('');
  const [dirs, setDirs] = useState([]);
  const [files, setFiles] = useState([]);
  const [roots, setRoots] = useState([]);
  const [selected, setSelected] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function open(target) {
    setLoading(true); setError(''); setSelected('');
    try {
      const d = await FsAPI.list(target);
      setCwd(d.path || '');
      setParent(d.parent || '');
      setDirs(d.dirs || []);
      setFiles(d.files || []);
      setPathInput(d.path || '');
    } catch (e) {
      setError(e.message || '读取目录失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    FsAPI.roots().then((d) => setRoots(d.roots || [])).catch(() => { });
    open(initialPath || '');
    // 仅在打开弹窗时定位一次初始目录
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal kb-picker" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} title="关闭 (Esc)"><X size={16} /></button>
        <h2>选择教材 PDF</h2>

        <div className="kb-picker-bar">
          <button className="kb-btn" onClick={() => open(parent)} disabled={!parent || loading}
            title={parent ? `返回 ${parent}` : '已是根目录'}>
            <ChevronLeft size={14} /> 上级
          </button>
          <input type="text" value={pathInput} spellCheck={false}
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') open(pathInput.trim()); }}
            placeholder="可直接粘贴路径后回车跳转" />
          <button className="kb-btn" onClick={() => open(pathInput.trim())} disabled={loading} title="跳转 / 刷新">
            <RefreshCw size={14} />
          </button>
        </div>

        <div className="kb-picker-body">
          <div className="kb-picker-side">
            <div className="kb-picker-side-title">位置</div>
            {roots.map((r) => (
              <button key={r.path}
                className={'kb-picker-drive' + (cwd === r.path ? ' active' : '')}
                onClick={() => open(r.path)} title={r.path}>
                <FolderOpen size={14} /> {r.name}
              </button>
            ))}
          </div>

          <div className="kb-picker-list">
            {loading && <div className="kb-picker-hint"><Loader2 size={14} className="spin" /> 读取中…</div>}
            {!loading && error && <div className="kb-picker-hint error"><AlertCircle size={14} /> {error}</div>}
            {!loading && !error && dirs.length === 0 && files.length === 0 && (
              <div className="kb-picker-hint">此目录下没有子目录或 PDF 文件</div>
            )}
            {!loading && !error && dirs.map((d) => (
              <button key={d.path} className="kb-picker-row dir" onClick={() => open(d.path)} title={d.path}>
                <FolderOpen size={15} className="kb-picker-icon" />
                <span className="kb-picker-name">{d.name}</span>
                <ChevronRight size={14} className="kb-picker-arrow" />
              </button>
            ))}
            {!loading && !error && files.map((f) => (
              <button key={f.path}
                className={'kb-picker-row file' + (selected === f.path ? ' selected' : '')}
                onClick={() => setSelected(f.path)}
                onDoubleClick={() => onPick(f.path)}
                title={f.path}>
                <FileText size={15} className="kb-picker-icon" />
                <span className="kb-picker-name">{f.name}</span>
                <span className="kb-picker-size">{formatFileSize(f.size)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="kb-picker-foot">
          <span className="kb-picker-selected" title={selected}>{selected || '单击选中 PDF，双击可直接确认'}</span>
          <button className="kb-btn" onClick={onClose}>取消</button>
          <button className="kb-btn primary" onClick={() => selected && onPick(selected)} disabled={!selected}>
            <Check size={14} /> 选择
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- 子视图③：导入（build 异步任务 + SSE 进度） ----
function KbBuild({ health, healthLoading }) {
  const serviceDown = health && health.error;
  const [pdf, setPdf] = useState('');
  const [book, setBook] = useState('');
  const [startPage, setStartPage] = useState('');   // 无默认页码：必须手动填写，防止沿用上一本教材的区间
  const [endPage, setEndPage] = useState('');
  const [subject, setSubject] = useState('');   // 无默认学科：必须手动选择，防止导入学科出错
  const [maxNewCalls, setMaxNewCalls] = useState('');
  const [maxChunks, setMaxChunks] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  const [estimating, setEstimating] = useState(false);
  const [estimate, setEstimate] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [taskId, setTaskId] = useState('');
  const [taskStatus, setTaskStatus] = useState('');   // queued/running/done/failed
  const [prog, setProg] = useState({ visionDone: 0, visionTotal: 0, extractDone: 0, extractTotal: 0, stage: '', logs: [] });
  const abortRef = useRef(null);
  const bookTouched = useRef(false);   // 用户是否手动编辑过显示名（手动编辑后不再自动覆盖）
  const [tasks, setTasks] = useState([]);

  const buildPayload = (confirm) => {
    const p = {
      pdf: pdf.trim(),
      startPage: parseInt(startPage, 10) || 1,
      endPage: parseInt(endPage, 10) || 1,
      subject,
    };
    if (book.trim()) p.book = book.trim();
    if (maxNewCalls.trim()) p.maxNewCalls = parseInt(maxNewCalls, 10);
    if (maxChunks.trim()) p.maxChunks = parseInt(maxChunks, 10);
    if (confirm !== undefined) p.confirm = confirm;
    return p;
  };

  // 从 PDF 全路径提取教材显示名：取最后一段文件名并去掉扩展名
  function nameFromPath(p) {
    return p.split(/[\\/]/).filter(Boolean).pop().replace(/\.[^.]+$/, '');
  }

  // 更换教材时重置依赖旧教材的字段：页数区间、学科、预估结果都必须重新填写/选择
  function resetBookDependentFields() {
    setStartPage('');
    setEndPage('');
    setSubject('');
    setEstimate(null);
    setError('');
  }

  // 文件选择器回调：回填路径；显示名始终从全路径自动提取（覆盖旧值）
  function pickPdf(filePath) {
    setPdf(filePath);
    setShowPicker(false);
    bookTouched.current = false;
    const name = nameFromPath(filePath);
    if (name) setBook(name);
    resetBookDependentFields();
  }

  // 手输/粘贴路径：未手动改过显示名时，同样自动从路径提取
  function onPdfChange(e) {
    const v = e.target.value;
    if (v !== pdf) resetBookDependentFields();   // 路径一旦改动即视为换教材
    setPdf(v);
    if (!bookTouched.current && /\.pdf$/i.test(v.trim())) {
      const name = nameFromPath(v.trim());
      if (name) setBook(name);
    }
  }

  // 页码校验：必须填写且起始页不大于结束页
  function validatePages() {
    const s = parseInt(startPage, 10);
    const e = parseInt(endPage, 10);
    if (!s || s < 1 || !e || e < 1) { setError('请填写起始页和结束页'); return false; }
    if (s > e) { setError('起始页不能大于结束页'); return false; }
    return true;
  }

  async function doEstimate() {
    if (!pdf.trim()) { setError('请先填写教材 PDF 路径'); return; }
    if (!subject) { setError('请先选择学科'); return; }
    if (!validatePages()) return;
    setEstimating(true); setError(''); setEstimate(null);
    try { setEstimate(await AgentAPI.buildEstimate(buildPayload())); }
    catch (e) { setError(e.message || '预估失败'); }
    finally { setEstimating(false); }
  }

  async function loadTasks() {
    try { const d = await AgentAPI.buildTasks(); setTasks((d.tasks || []).slice().reverse()); }
    catch (e) { /* ignore */ }
  }
  useEffect(() => { if (!serviceDown) loadTasks(); }, [serviceDown]);

  async function doSubmit() {
    if (!pdf.trim()) { setError('请先填写教材 PDF 路径'); return; }
    if (!subject) { setError('请先选择学科后再确认导入'); return; }
    if (!validatePages()) return;
    setSubmitting(true); setError(''); setNotice('');
    const res = await agentBuildSubmitRaw(buildPayload(true));
    setSubmitting(false);
    if (res.ok) {
      const t = res.body;
      setNotice(`建库任务已提交：${t.task_id}（${t.status}）`);
      subscribe(t.task_id);
      loadTasks();
    } else if (res.status === 409) {
      const detail = (res.body && res.body.detail) || {};
      if (detail.active_task_id) {
        setNotice('已有建库任务在执行，已切换到该任务的进度：' + detail.active_task_id);
        subscribe(detail.active_task_id);
      } else {
        setError(detail.message || '提交被拒绝（409）：' + JSON.stringify(detail));
      }
    } else {
      const detail = (res.body && res.body.detail);
      setError(typeof detail === 'string' ? detail : (detail && detail.message) || `提交失败 HTTP ${res.status}`);
    }
  }

  function logLine(evt) {
    const bits = [];
    if (evt.stage === 'vision') {
      if (evt.event === 'start') bits.push(`视觉提取开始：${evt.pdf_name || ''} 第 ${evt.start_page}-${evt.end_page} 页（共 ${evt.total_pages} 页）`);
      else if (evt.event === 'page_done') { bits.push(`视觉提取 ${evt.done}/${evt.total_pages} 页${evt.cached ? '（缓存）' : ''}`); setProg((p) => ({ ...p, visionDone: evt.done, visionTotal: evt.total_pages, stage: 'vision' })); }
      else if (evt.event === 'capped') bits.push(`视觉提取达上限停止（max_new_calls=${evt.max_new_calls}）`);
      else if (evt.event === 'vision_done') bits.push(`视觉提取完成：${evt.processed_pages} 页，新调用 ${evt.new_vision_calls} 次`);
    } else if (evt.stage === 'extract') {
      if (evt.event === 'plan') { bits.push(`切分为 ${evt.total_chunks} 个子块`); setProg((p) => ({ ...p, extractTotal: evt.total_chunks })); }
      else if (evt.event === 'chunk_start') bits.push(`子块 ${evt.chunk}/${evt.total_chunks} 开始${evt.cached ? '（缓存命中）' : ''}：${evt.label || ''}`);
      else if (evt.event === 'chunk_done') { bits.push(`子块 ${evt.chunk}/${evt.total_chunks} 完成：写入 ${evt.docs} 切片，图节点 ${evt.nodes}`); setProg((p) => ({ ...p, extractDone: evt.chunk, extractTotal: evt.total_chunks, stage: 'extract' })); }
      else if (evt.event === 'build_done') bits.push(`抽取入库完成：新抽取 ${evt.new_chunks} 子块，向量 ${evt.docs} 条，图节点 ${evt.nodes}`);
    } else if (evt.stage === 'task') {
      if (evt.event === 'summary') bits.push('任务汇总完成');
    }
    return bits;
  }

  async function subscribe(id) {
    setTaskId(id); setTaskStatus('running');
    setProg({ visionDone: 0, visionTotal: 0, extractDone: 0, extractTotal: 0, stage: '', logs: [] });
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const resp = await fetch(AgentAPI.buildEventsUrl(id, 0), { signal: ctrl.signal });
      if (!resp.ok) { const t = await resp.text().catch(() => ''); setError(`进度订阅失败 HTTP ${resp.status} ${t.slice(0, 200)}`); return; }
      await readSSEStream(resp, (evt) => {
        if (evt.type === 'progress') {
          const lines = logLine(evt);
          if (lines.length) setProg((p) => ({ ...p, logs: [...p.logs, ...lines].slice(-200) }));
        } else if (evt.type === 'task_status') {
          setTaskStatus(evt.status);
          if (evt.error) setError('建库失败：' + evt.error);
          if (evt.result) {
            const r = evt.result;
            setProg((p) => ({ ...p, logs: [...p.logs, `✅ 完成：${r.pages} 页 / 图节点 ${r.nodes} / 视觉调用 ${r.vision_calls} / 推理调用 ${r.reasoning_calls}`].slice(-200) }));
          }
          loadTasks();
        } else if (evt.type === 'error') { setError(evt.detail || '进度流错误'); }
      }, ctrl.signal);
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message || '进度订阅中断');
    }
  }

  function unsubscribe() { if (abortRef.current) abortRef.current.abort(); }

  const visionPct = prog.visionTotal ? Math.round(prog.visionDone / prog.visionTotal * 100) : 0;
  const extractPct = prog.extractTotal ? Math.round(prog.extractDone / prog.extractTotal * 100) : 0;
  const running = taskStatus === 'running' || taskStatus === 'queued';

  if (serviceDown) {
    return <div className="empty"><AlertCircle size={36} /><p>知识库服务未连接</p>
      <p style={{ fontSize: 13, color: 'var(--ink-soft)' }}>{health.error}</p></div>;
  }

  return (
    <div className="kb-build-layout">
      <div className="kb-build-form">
        <div className="kb-form-section">
          <div className="kb-form-section-title">教材文件</div>
          <div className="kb-path-row">
            <input type="text" value={pdf} spellCheck={false}
              onChange={onPdfChange}
              placeholder="选择或粘贴 PDF 绝对路径，例如 D:\教材\物理9S.pdf" />
            <button className="kb-btn" onClick={() => setShowPicker(true)} title="浏览本机文件">
              <FolderOpen size={14} /> 选择文件
            </button>
          </div>
          <div className="kb-field-hint">点「选择文件」逐级点选 PDF 即可，也可直接粘贴绝对路径。</div>
        </div>

        <div className="kb-form-section">
          <div className="kb-form-section-title">教材信息</div>
          <div className="kb-form-grid">
            <div className="field kb-grid-name">
              <label className="field-label">教材显示名（可选）</label>
              <input type="text" value={book} placeholder="自动从教材路径提取，可手动修改"
                onChange={(e) => {
                  setBook(e.target.value);
                  bookTouched.current = !!e.target.value.trim();
                }} />
            </div>
            <div className="field">
              <label className="field-label">起始页 <span style={{ color: '#e5484d' }}>*</span></label>
              <input type="number" min={1} value={startPage} placeholder="必填" onChange={(e) => setStartPage(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">结束页 <span style={{ color: '#e5484d' }}>*</span></label>
              <input type="number" min={1} value={endPage} placeholder="必填" onChange={(e) => setEndPage(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label">学科 <span style={{ color: '#e5484d' }}>*</span></label>
              <select className="kb-select" value={subject} onChange={(e) => setSubject(e.target.value)}>
                <option value="" disabled>请选择学科</option>
                {KB_SUBJECTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>
          </div>
        </div>

        <div className="kb-form-section kb-form-advanced">
          <button className="kb-link-btn" onClick={() => setShowAdvanced((v) => !v)}>{showAdvanced ? '▾' : '▸'} 高级选项（控成本）</button>
          {showAdvanced && (
            <div className="kb-form-grid two">
              <div className="field">
                <label className="field-label">本批视觉新调用上限</label>
                <input type="number" min={0} value={maxNewCalls} onChange={(e) => setMaxNewCalls(e.target.value)} placeholder="留空=不限" />
              </div>
              <div className="field">
                <label className="field-label">本次处理新子块上限</label>
                <input type="number" min={0} value={maxChunks} onChange={(e) => setMaxChunks(e.target.value)} placeholder="留空=不限" />
              </div>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="kb-btn" onClick={doEstimate} disabled={estimating || submitting || !subject || !startPage || !endPage}>
            {estimating ? <Loader2 size={14} className="spin" /> : <Activity size={14} />} 规模预估
          </button>
          <button className="kb-btn primary" onClick={doSubmit} disabled={submitting || estimating || !subject || !startPage || !endPage}
            title={subject ? '' : '请先选择学科'}>
            {submitting ? <Loader2 size={14} className="spin" /> : <Upload size={14} />} 确认导入
          </button>
          {(!subject || !startPage || !endPage) && <span className="kb-field-hint">⚠ 请先填写页数区间并选择学科，完成后才能预估/确认导入</span>}
        </div>
        {estimate && (
          <div className="kb-estimate">
            <div className="kb-estimate-title">规模预估（0 模型调用）</div>
            <div className="kb-estimate-grid">
              <span>页区间 <b>{estimate.range_pages}</b></span>
              <span>已缓存页 <b>{estimate.cached_pages}</b></span>
              <span>新增视觉调用 <b>{estimate.new_vision_calls}</b></span>
              <span>新子块 <b>{estimate.new_chunks}</b>（缓存 {estimate.cached_chunks}）</span>
              <span className="kb-estimate-total">预估新增模型调用 <b>{estimate.new_calls_total}</b> 次</span>
            </div>
            {estimate.new_calls_total > 0 && <div className="kb-hint">⚠️「确认导入」将产生约 {estimate.new_calls_total} 次模型调用（会消耗 API 额度）。</div>}
          </div>
        )}
        {notice && <div className="kb-notice">{notice}</div>}
        {error && <div className="save-msg error" style={{ marginTop: 8 }}>{error}</div>}
      </div>

      <div className="kb-build-progress">
        <div className="kb-toolbar">
          <span className="kb-toolbar-title">导入进度{taskId ? ` · ${taskId}` : ''}</span>
          {running && <button className="kb-btn" onClick={unsubscribe}><Square size={14} /> 断开订阅</button>}
        </div>
        {!taskId && <div style={{ fontSize: 13, color: 'var(--ink-soft)', padding: '8px 0' }}>提交导入后在这里显示逐页 / 逐子块进度。</div>}
        {taskId && (
          <div>
            <div className="kb-status-line">状态：<span className={'kb-status-badge ' + taskStatus}>{taskStatus}</span></div>
            <KbProgressBar label="视觉提取" done={prog.visionDone} total={prog.visionTotal} pct={visionPct} active={prog.stage === 'vision' && running} />
            <KbProgressBar label="抽取入库" done={prog.extractDone} total={prog.extractTotal} pct={extractPct} active={prog.stage === 'extract' && running} />
            {prog.logs.length > 0 && (
              <div className="kb-log">
                {prog.logs.map((l, i) => <div key={i} className="kb-log-line">{l}</div>)}
              </div>
            )}
          </div>
        )}
        {tasks.length > 0 && (
          <div className="kb-tasks-history">
            <div className="kb-toolbar-title" style={{ margin: '14px 0 6px' }}>任务历史</div>
            {tasks.map((t) => (
              <div key={t.task_id} className="kb-task-row" onClick={() => subscribe(t.task_id)} title="点击查看进度">
                <span className={'kb-status-badge ' + t.status}>{t.status}</span>
                <span className="kb-task-id">{t.task_id}</span>
                <span className="kb-task-name">{(t.params && (t.params.book || (t.params.pdf || '').split(/[\\/]/).pop())) || ''}</span>
                <span className="kb-task-time">{formatTime(t.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {showPicker && (
        <PathPickerModal initialPath={pdf.trim()} onPick={pickPdf} onClose={() => setShowPicker(false)} />
      )}
    </div>
  );
}

function KbProgressBar({ label, done, total, pct, active }) {
  return (
    <div className="kb-progress">
      <div className="kb-progress-head">
        <span>{label}</span>
        <span>{total ? `${done}/${total}` : (active ? '准备中…' : '—')}</span>
      </div>
      <div className="kb-progress-track">
        <div className={'kb-progress-fill' + (active ? ' active' : '')} style={{ width: (total ? pct : 0) + '%' }} />
      </div>
    </div>
  );
}

// ---- 知识库 tab 容器 ----
// active：所在页签是否正在显示。组件常驻挂载（切页只隐藏不卸载，保住对话状态），
// 因此连接状态改为每次重新显示时刷新，而不是只在挂载时检查一次。
function KnowledgeBaseTab({ active }) {
  const [sub, setSub] = useState('chat');
  const [health, setHealth] = useState(null);
  const [healthLoading, setHealthLoading] = useState(false);

  async function checkHealth() {
    setHealthLoading(true);
    try { setHealth(await AgentAPI.health()); }
    catch (e) { setHealth({ error: e.message || '无法连接知识库服务' }); }
    finally { setHealthLoading(false); }
  }
  useEffect(() => { if (active) checkHealth(); }, [active]);

  const subs = [
    { key: 'books', label: '教材', icon: <BookOpen size={14} /> },
    { key: 'chat', label: '对话', icon: <MessageSquare size={14} /> },
    { key: 'build', label: '导入', icon: <Upload size={14} /> },
  ];

  return (
    <div className="panel">
      <div className="kb-head">
        <div className="kb-subtabs">
          {subs.map((s) => (
            <button key={s.key} className={'kb-subtab' + (sub === s.key ? ' active' : '')} onClick={() => setSub(s.key)}>
              {s.icon} {s.label}
            </button>
          ))}
        </div>
        <KbServiceBanner health={health} healthLoading={healthLoading} onRetry={checkHealth} />
      </div>
      {sub === 'books' && <KbBooks health={health} healthLoading={healthLoading} onRetry={checkHealth} />}
      {/* 对话/导入子页常驻挂载、切子页仅隐藏：卸载会丢失正在进行的对话与导入进度 */}
      <div style={{ display: sub === 'chat' ? undefined : 'none' }}>
        <KbChat health={health} healthLoading={healthLoading} />
      </div>
      <div style={{ display: sub === 'build' ? undefined : 'none' }}>
        <KbBuild health={health} healthLoading={healthLoading} />
      </div>
    </div>
  );
}

// ============== MAIN APP ==============

export default function App() {
  const [tab, setTab] = useState('scan');

  // --- Config state ---
  const [imageDir, setImageDir] = useState('');
  const [homeworkDirInput, setHomeworkDirInput] = useState('');
  const [effectiveHomeworkDir, setEffectiveHomeworkDir] = useState('');
  const [hwPreview, setHwPreview] = useState(null); // { urls, index, alt }
  const [dirInput, setDirInput] = useState('');
  const [dirSaving, setDirSaving] = useState(false);
  const [dirMsg, setDirMsg] = useState('');
  const [focusTimeoutHours, setFocusTimeoutHours] = useState(48);
  const [focusTimeoutInput, setFocusTimeoutInput] = useState('48');
  // AI 解题禁用知识点（黑名单）：一行一个，保存后对当前学生的 AI 分析生效
  const [blacklistInput, setBlacklistInput] = useState('');

  // --- sida-agent 知识库服务配置 ---
  const [sidaHostInput, setSidaHostInput] = useState('127.0.0.1');
  const [sidaPortInput, setSidaPortInput] = useState('6173');
  const [chatPageSizeInput, setChatPageSizeInput] = useState('20'); // 知识库会话列表每批条数（1-200）
  const [sidaSaving, setSidaSaving] = useState(false);
  const [sidaTesting, setSidaTesting] = useState(false);
  const [sidaMsg, setSidaMsg] = useState('');

  // --- Scan state ---
  const [scanData, setScanData] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState(null);

  // --- Analysis state (for unindexed image) ---
  const [analyzingFile, setAnalyzingFile] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState(null);
  const [draft, setDraft] = useState(null);
  const [scanSummaryMode, setScanSummaryMode] = useState('preview'); // 'preview' | 'edit'
  const [scanContentExpanded, setScanContentExpanded] = useState(false);
  const [scanContentMode, setScanContentMode] = useState('preview'); // 'preview' | 'edit'
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');

  // --- Scan preview & delete ---
  const [scanPreviewImage, setScanPreviewImage] = useState(null);
  const [scanDeleteTarget, setScanDeleteTarget] = useState(null);
  const [scanDeleting, setScanDeleting] = useState(false);
  const scanClickTimerRef = useRef(null);
  // AI 分析请求的取消控制器：「取消」按钮通过它真正中止 fetch，避免旧请求竞态写回 draft
  const analyzeAbortRef = useRef(null);

  // --- Library state ---
  const [allIndexed, setAllIndexed] = useState([]);
  const [totalIndexedCount, setTotalIndexedCount] = useState(0);
  const [libLoaded, setLibLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState([]);
  const [tagQuery, setTagQuery] = useState('');
  const [tagMatchMode, setTagMatchMode] = useState('and'); // 'and' | 'or'
  const [tagActiveIdx, setTagActiveIdx] = useState(0);
  const tagSearchInputRef = useRef(null);
  const tagItemRefs = useRef(new Map());
  const [dateFilterEnabled, setDateFilterEnabled] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [dateViewType, setDateViewType] = useState('week');
  const [activeSubject, setActiveSubject] = useState('数学');
  const [subjects, setSubjects] = useState([]);
  const pendingSubjectRef = useRef(null);

  // --- Mastery filter ---
  const [masteryFilter, setMasteryFilter] = useState('');

  // --- Focus practice state ---
  const [focusItems, setFocusItems] = useState([]);
  const [focusCount, setFocusCount] = useState(0);
  const [focusLoaded, setFocusLoaded] = useState(false);
  const [focusError, setFocusError] = useState('');
  const [focusTimeoutCfg, setFocusTimeoutCfg] = useState(48);
  const [focusOverdueCount, setFocusOverdueCount] = useState(0);
  const [focusReminders, setFocusReminders] = useState({});
  const [focusRemindersLoading, setFocusRemindersLoading] = useState(false);
  const [focusMaxPerSubject, setFocusMaxPerSubject] = useState(10);
  const [focusSubjects, setFocusSubjects] = useState([]);

  // --- 题集（Practice Sets）& 错题库组题模式 ---
  const [practiceSets, setPracticeSets] = useState([]);
  const [practiceSetsLoaded, setPracticeSetsLoaded] = useState(false);
  const [practiceSetsLoading, setPracticeSetsLoading] = useState(false);
  const [activePracticeSetId, setActivePracticeSetId] = useState(null);
  const [autoStartPracticeSetId, setAutoStartPracticeSetId] = useState(null);
  const practiceSetDetailListRef = useRef([]);

  const [pickMode, setPickMode] = useState(false);
  const [draftBasket, setDraftBasket] = useState([]);
  const [basketExpanded, setBasketExpanded] = useState(false);
  const [appendTargetSetId, setAppendTargetSetId] = useState('');
  const [createSetOpen, setCreateSetOpen] = useState(false);
  const [createSetName, setCreateSetName] = useState('');
  const [createSetDesc, setCreateSetDesc] = useState('');
  const [createSetSaving, setCreateSetSaving] = useState(false);
  const [smartPickOpen, setSmartPickOpen] = useState(false);
  const [smartPickSubject, setSmartPickSubject] = useState('');

  // --- 错题页独立悬浮知识库对话窗 & AI 思路划词即问 ---
  const [detailKbOpen, setDetailKbOpen] = useState(false);
  const [detailKbPendingAsk, setDetailKbPendingAsk] = useState(null);
  const [detailKbBoundCount, setDetailKbBoundCount] = useState(0);
  const [solutionEditorVersion, setSolutionEditorVersion] = useState(0);
  const [aiSelAsk, setAiSelAsk] = useState(null); // { text, x, y }
  const aiSelBoxRef = useRef(null);

  // --- Knowledge points cache & Tag Manager (配置&统计 tab) ---
  const [kpCache, setKpCache] = useState({});
  const kpLoadingRef = useRef(new Set());
  const [tagMgrSubject, setTagMgrSubject] = useState('数学');
  const [tagMgrFilter, setTagMgrFilter] = useState('non_standard'); // 'non_standard' | 'all'
  const [tagMgrSearch, setTagMgrSearch] = useState('');
  const [tagMgrSelected, setTagMgrSelected] = useState([]);
  const [tagMgrTarget, setTagMgrTarget] = useState('');
  const [tagMgrBusy, setTagMgrBusy] = useState(false);
  const [tagMgrMsg, setTagMgrMsg] = useState('');
  const [tagMgrConfirmOpen, setTagMgrConfirmOpen] = useState(false);

  // --- AI Token 统计（配置&统计 tab）---
  const [tokenStats, setTokenStats] = useState(null);
  const [tokenStatsLoading, setTokenStatsLoading] = useState(false);
  const [tokenStatsError, setTokenStatsError] = useState('');
  const [tokenScope, setTokenScope] = useState('student'); // student | all

  // --- 主题（paper / mist / sage / midnight），localStorage 持久化 ---
  const [theme, setTheme] = useState(() =>
    loadSavedTheme(typeof window !== 'undefined' ? window.localStorage : null)
  );
  const selectTheme = useCallback((nextId) => {
    const meta = getThemeMeta(nextId);
    setTheme(meta.id);
    if (typeof window !== 'undefined') {
      saveTheme(window.localStorage, meta.id);
    }
  }, []);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.style.backgroundColor = getThemeMeta(theme).pageBgColor;
  }, [theme]);

  // --- 多学生（账户）---
  const [students, setStudents] = useState([]);
  const [currentStudentId, setCurrentStudentId] = useState(() => {
    try { return Number(localStorage.getItem('mnb_student_id')) || null; } catch (e) { return null; }
  });
  const [newStudentName, setNewStudentName] = useState('');
  const [studentMsg, setStudentMsg] = useState('');
  const [studentBusy, setStudentBusy] = useState(false);
  const [deleteStudentTarget, setDeleteStudentTarget] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');

  // --- Timeline state ---
  const [timelineDays, setTimelineDays] = useState([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineHasMore, setTimelineHasMore] = useState(true);
  const [timelineOffset, setTimelineOffset] = useState(0);
  const [timelineLoaded, setTimelineLoaded] = useState(false);

  // --- Detail modal ---
  const [detail, setDetail] = useState(null);
  const [detailTagInput, setDetailTagInput] = useState('');
  const [detailSaving, setDetailSaving] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [detailDirty, setDetailDirty] = useState(false);
  // 关闭详情弹窗时的应用内二次确认（替代 window.confirm）
  const [confirmDiscardClose, setConfirmDiscardClose] = useState(false);
  // 详情页 AI 重新分析
  const [detailAnalyzing, setDetailAnalyzing] = useState(false);
  const [detailAnalyzeMsg, setDetailAnalyzeMsg] = useState(null);
  // 详情页 AI 重新分析的自定义提示（用户可指定解题方向/知识范围）
  // 用 ref 而非 state：受控 textarea 会让每次敲字触发整个 App 重渲染，导致弹窗抖动
  const detailUserPromptRef = useRef('');
  const [detailPromptOpen, setDetailPromptOpen] = useState(false);
  const titleSavingRef = useRef(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [editTitleValue, setEditTitleValue] = useState('');
  const detailContentRef = useRef('');
  const detailContentTextareaRef = useRef(null);
  const [detailContentExpanded, setDetailContentExpanded] = useState(false);
  const [detailContentMode, setDetailContentMode] = useState('preview'); // 'preview' | 'edit'
  const [detailMastery, setDetailMastery] = useState('');
  const [detailDifficulty, setDetailDifficulty] = useState(3);
  const [detailPracticeCount, setDetailPracticeCount] = useState(0);
  // 错题详情弹窗自由缩放与左右分栏比例（持久化到 localStorage）
  const [viewportSize, setViewportSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1440,
    h: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));
  const [detailModalSize, setDetailModalSize] = useState(() => {
    const saved = typeof window !== 'undefined' ? loadSavedDetailLayout(window.localStorage) : null;
    return saved && saved.width && saved.height ? { width: saved.width, height: saved.height } : null;
  });
  const [detailMaximized, setDetailMaximized] = useState(() => {
    const saved = typeof window !== 'undefined' ? loadSavedDetailLayout(window.localStorage) : null;
    return Boolean(saved?.maximized);
  });
  const [detailSplitRatio, setDetailSplitRatio] = useState(() => {
    const saved = typeof window !== 'undefined' ? loadSavedDetailLayout(window.localStorage) : null;
    return saved?.splitRatio ?? DEFAULT_SPLIT_RATIO;
  });
  const [detailModalOffset, setDetailModalOffset] = useState({ x: 0, y: 0 });
  const [detailMoving, setDetailMoving] = useState(false);
  const [detailResizing, setDetailResizing] = useState(false);
  const [detailSplitDragging, setDetailSplitDragging] = useState(false);
  const detailLayoutRef = useRef(null);
  const scanLayoutRef = useRef(null);
  const justResizedRef = useRef(false);
  const solutionTextRef = useRef('');
  const solutionHtmlRef = useRef('');
  const [solutionImages, setSolutionImages] = useState([]);
  const solutionImagesRef = useRef([]);
  const solutionFileInputRef = useRef(null);
  // 记录详情页来源（library/focus/timeline/similar），决定保存时是否写时间线
  const detailSourceRef = useRef('library');
  // 详情页来源 Tab（library/focus/timeline/similar）——决定详情弹窗里上下题翻页所用的列表
  const [detailSourceTab, setDetailSourceTab] = useState('library');
  // AI 重新分析竞态处理：
  // - detailAnalyzeSeqRef：自增请求序号，用于区分同一题目上的最新请求
  // - activeDetailPathRef：当前详情弹窗打开的题目 file_path，用于判断结果属于哪道题
  const detailAnalyzeSeqRef = useRef(0);
  const activeDetailPathRef = useRef(null);
  // 后台自动保存（题目已关闭/切换时，AI 结果仍写回原题）的轻量提示
  const [autoSaveToast, setAutoSaveToast] = useState(null);
  const autoSaveToastTimerRef = useRef(null);

  const [previewSolutionImage, setPreviewSolutionImage] = useState(null);

  // --- Delete confirmation ---
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteMode, setDeleteMode] = useState('index'); // 'index' | 'purge'
  const [deleting, setDeleting] = useState(false);

  // --- 找相似题（Similar finder modal）---
  const [similarOpen, setSimilarOpen] = useState(false);
  const [similarText, setSimilarText] = useState('');
  // 从详情页打开时为该题的 file_path（用题干+知识点查找并排除自身）；从库工具栏打开为 null（手动粘贴文本）
  const [similarSourceFile, setSimilarSourceFile] = useState(null);
  const [similarSmart, setSimilarSmart] = useState(false); // 是否用 AI 智能精排
  const [similarTopK, setSimilarTopK] = useState(5);
  const [similarBusy, setSimilarBusy] = useState(false);
  const [similarError, setSimilarError] = useState(null);
  // { mode, query_text, results }；results 同时用于详情弹窗的相似结果翻页
  const [similarResult, setSimilarResult] = useState(null);

  // --- Load configs for the current student ---
  function loadConfig() {
    API.getConfig().then((c) => {
      setImageDir(c.image_dir || '');
      setDirInput(c.image_dir || '');
      setHomeworkDirInput(c.homework_dir || '');
      setEffectiveHomeworkDir(c.effective_homework_dir || '');
      const v = Number(c.focus_timeout_hours);
      if (v > 0) { setFocusTimeoutHours(v); setFocusTimeoutInput(String(v)); }
      const m = Number(c.focus_max_per_subject);
      if (m > 0) setFocusMaxPerSubject(m);
      if (c.sida_agent_host) setSidaHostInput(c.sida_agent_host);
      if (c.sida_agent_port) setSidaPortInput(String(c.sida_agent_port));
      const ps = Number(c.chat_session_page_size);
      if (ps >= 1 && ps <= 200) setChatPageSizeInput(String(ps));
      if (Array.isArray(c.blacklist_knowledges)) {
        setBlacklistInput(c.blacklist_knowledges.join('\n'));
      } else {
        setBlacklistInput('');
      }
    }).catch(() => { });
  }

  // --- Load students on mount, then load current student's config ---
  useEffect(() => {
    const onWindowResize = () => {
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onWindowResize);
    return () => window.removeEventListener('resize', onWindowResize);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    saveDetailLayout(window.localStorage, {
      width: detailModalSize?.width ?? null,
      height: detailModalSize?.height ?? null,
      maximized: detailMaximized,
      splitRatio: detailSplitRatio,
    });
  }, [detailModalSize, detailMaximized, detailSplitRatio]);

  useEffect(() => {
    API.getStudents().then((data) => {
      const list = data.students || [];
      setStudents(list);
      const saved = Number(localStorage.getItem('mnb_student_id')) || null;
      const valid = list.find((s) => s.id === saved);
      const active = valid || list.find((s) => s.id === data.current_id) || list[0];
      if (active) {
        setCurrentStudentId(active.id);
        setStudentId(active.id);
      }
      loadConfig();
    }).catch(() => { loadConfig(); });
  }, []);

  async function ensureKnowledgePoints(subject, force = false) {
    const subj = (subject || '').trim();
    if (!subj) return;
    if (!force && kpCache[subj]) return;
    if (kpLoadingRef.current.has(subj)) return;
    kpLoadingRef.current.add(subj);
    try {
      const data = await API.getKnowledgePoints(subj);
      setKpCache((prev) => ({
        ...prev,
        [subj]: {
          standard: Array.isArray(data.standard) ? data.standard : [],
          existing: Array.isArray(data.existing) ? data.existing : [],
        },
      }));
    } catch (e) {
      console.error('load knowledge points failed', subj, e);
    } finally {
      kpLoadingRef.current.delete(subj);
    }
  }

  function getScanFileSubject(filePath) {
    if (!filePath || !scanData?.by_subject) return '';
    for (const [subj, group] of Object.entries(scanData.by_subject)) {
      const list = [...(group.unindexed || []), ...(group.indexed || [])];
      if (list.some((img) => img.file_path === filePath)) return subj;
    }
    return '';
  }

  useEffect(() => {
    if (activeSubject) ensureKnowledgePoints(activeSubject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubject]);

  useEffect(() => {
    if (!analyzingFile) return;
    const subj = getScanFileSubject(analyzingFile);
    if (subj) ensureKnowledgePoints(subj);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyzingFile, scanData]);

  useEffect(() => {
    if (!detail) return;
    const subj = detail.subject || activeSubject;
    if (subj) ensureKnowledgePoints(subj);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.file_path]);

  useEffect(() => {
    if (tab !== 'config') return;
    ensureKnowledgePoints(tagMgrSubject, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, tagMgrSubject]);

  // --- 切换学生：重置所有按学生隔离的 state 并重新加载 ---
  function switchStudent(id) {
    if (id === currentStudentId) return;
    setStudentId(id);
    setCurrentStudentId(id);
    // 重置列表/缓存类 state，触发对应 tab 重新加载
    setScanData(null);
    setAllIndexed([]);
    setTotalIndexedCount(0);
    setLibLoaded(false);
    setSubjects([]);
    setKpCache({});
    setTagMgrSelected([]);
    setTagMgrMsg('');
    setTagMgrConfirmOpen(false);
    setFocusItems([]);
    setFocusCount(0);
    setFocusLoaded(false);
    setFocusOverdueCount(0);
    setFocusReminders({});
    setTimelineDays([]);
    setTimelineLoaded(false);
    setTimelineOffset(0);
    setTimelineHasMore(true);
    setTokenStats(null);
    setDetail(null);
    setDetailKbOpen(false);
    setAiSelAsk(null);
    setHwPreview(null);
    setPracticeSets([]);
    setPracticeSetsLoaded(false);
    setActivePracticeSetId(null);
    setAutoStartPracticeSetId(null);
    setPickMode(false);
    setBasketExpanded(false);
    setCreateSetOpen(false);
    setSmartPickOpen(false);
    setAppendTargetSetId('');
    loadConfig();
    // 若当前停留在依赖数据的 tab，立即重新拉取
    if (tab === 'library') loadLibrary({ subject: null });
    if (tab === 'sets') loadPracticeSets();
    if (tab === 'focus') loadFocusItems();
    if (tab === 'timeline') loadTimeline(0);
    if (tab === 'config') loadTokenStats();
  }

  async function addStudent() {
    const name = newStudentName.trim();
    if (!name) { setStudentMsg('请输入学生名'); return; }
    setStudentBusy(true); setStudentMsg('');
    try {
      const created = await API.createStudent(name);
      const data = await API.getStudents();
      setStudents(data.students || []);
      setNewStudentName('');
      setStudentMsg(`已创建「${created.name}」`);
      switchStudent(created.id);
    } catch (e) {
      setStudentMsg(`创建失败：${e.message}`);
    } finally {
      setStudentBusy(false);
    }
  }

  async function removeStudent(id) {
    setStudentBusy(true);
    try {
      await API.deleteStudent(id);
      const data = await API.getStudents();
      setStudents(data.students || []);
      setDeleteStudentTarget(null);
      if (id === currentStudentId) {
        const next = (data.students || [])[0];
        if (next) switchStudent(next.id);
      }
    } catch (e) {
      setStudentMsg(`删除失败：${e.message}`);
    } finally {
      setStudentBusy(false);
    }
  }

  async function renameStudent(id) {
    const name = renameValue.trim();
    setRenamingId(null);
    if (!name) return;
    try {
      await API.renameStudent(id, name);
      const data = await API.getStudents();
      setStudents(data.students || []);
    } catch (e) {
      setStudentMsg(`重命名失败：${e.message}`);
    }
  }

  // Auto-correct activeSubject when subjects load (default to 数学，fallback to first)
  useEffect(() => {
    if (subjects.length === 0) return;
    if (!subjects.some(s => s.name === activeSubject)) {
      const hasMath = subjects.some(s => s.name === '数学');
      setActiveSubject(hasMath ? '数学' : subjects[0].name);
    }
  }, [subjects]);

  // --- Load library when tab changes ---
  useEffect(() => {
    if (tab === 'library' && !libLoaded) {
      // 若扫描页设置了 pending subject，则跳转到对应学科页
      if (pendingSubjectRef.current) {
        setActiveSubject(pendingSubjectRef.current);
        pendingSubjectRef.current = null;
      }
      loadLibrary({ subject: activeSubject });
    }
  }, [tab]);

  // --- Load focus practice when tab changes ---
  useEffect(() => {
    if (tab === 'focus' && !focusLoaded) {
      loadFocusItems();
    }
  }, [tab]);

  // --- Load practice sets when tab changes ---
  useEffect(() => {
    if (tab === 'sets' && !practiceSetsLoaded) {
      loadPracticeSets();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, practiceSetsLoaded]);

  // --- 按当前学生 + 学科同步本地组题篮 ---
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setDraftBasket(loadDraftBasket(window.localStorage, currentStudentId, activeSubject));
  }, [currentStudentId, activeSubject]);

  function updateDraftBasket(updater) {
    setDraftBasket((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (typeof window !== 'undefined') {
        saveDraftBasket(window.localStorage, currentStudentId, activeSubject, next);
      }
      return next;
    });
  }

  async function loadPracticeSets() {
    setPracticeSetsLoading(true);
    try {
      const data = await API.listPracticeSets();
      const list = data.sets || [];
      setPracticeSets(list);
      return list;
    } catch (e) {
      console.error('load practice sets failed', e);
      return [];
    } finally {
      setPracticeSetsLoading(false);
      setPracticeSetsLoaded(true);
    }
  }

  async function fetchSubjectProblems(subj) {
    const data = await API.getAllImages({ subject: subj });
    return Array.isArray(data) ? data : (data.items || []);
  }

  async function handleCreatePracticeSet({ name, subject, file_paths, description = '', source_type = 'manual', startNow = false }) {
    const res = await API.createPracticeSet({
      name,
      subject,
      file_paths,
      description,
      source_type,
    });
    const created = res.set;
    await loadPracticeSets();
    setActivePracticeSetId(created.id);
    if (startNow) {
      setAutoStartPracticeSetId(created.id);
    }
    setTab('sets');
    return created;
  }

  async function handleConfirmCreateFromBasket(startNow = false) {
    if (draftBasket.length === 0) return;
    const cleanName = createSetName.trim() || buildDefaultSetName(activeSubject, { sourceType: 'manual' });
    setCreateSetSaving(true);
    try {
      await handleCreatePracticeSet({
        name: cleanName,
        subject: activeSubject,
        file_paths: draftBasket,
        description: createSetDesc.trim(),
        source_type: 'manual',
        startNow,
      });
      updateDraftBasket([]);
      setCreateSetOpen(false);
      setBasketExpanded(false);
      setPickMode(false);
      setAppendTargetSetId('');
    } catch (e) {
      setAutoSaveToast(`创建题集失败：${e.message || e}`);
    } finally {
      setCreateSetSaving(false);
    }
  }

  async function handleAppendBasketToSet(targetSetId) {
    const sid = Number(targetSetId);
    if (!sid || draftBasket.length === 0) return;
    try {
      const res = await API.addPracticeSetItems(sid, draftBasket);
      await loadPracticeSets();
      updateDraftBasket([]);
      setBasketExpanded(false);
      setPickMode(false);
      setAppendTargetSetId('');
      setActivePracticeSetId(sid);
      setAutoSaveToast(`已追加 ${res.added_count} 道题${res.skipped_count ? `（跳过重复 ${res.skipped_count} 道）` : ''}`);
      setTab('sets');
    } catch (e) {
      setAutoSaveToast(`追加题目失败：${e.message || e}`);
    }
  }

  function handleGoPickInLibrary(targetSetId = null, targetSubject = null) {
    const subj = targetSubject || activeSubject || '数学';
    if (subj !== activeSubject) {
      setActiveSubject(subj);
      loadLibrary({ subject: subj });
    } else if (!libLoaded) {
      loadLibrary({ subject: subj });
    }
    setPickMode(true);
    setAppendTargetSetId(targetSetId ? String(targetSetId) : '');
    setTab('library');
  }

  function handleProblemUpdatedFromSet(updated) {
    if (!updated || !updated.file_path) return;
    setAllIndexed((prev) =>
      prev.map((p) => (p.file_path === updated.file_path ? { ...p, ...updated } : p))
    );
    setFocusItems((prev) =>
      prev.map((p) => (p.file_path === updated.file_path ? { ...p, ...updated } : p))
    );
  }

  // --- Load token stats when config tab changes（每次进入都刷新，能看到最新消耗）---
  useEffect(() => {
    if (tab === 'config') {
      loadTokenStats();
    }
  }, [tab]);

  async function loadTokenStats(scope) {
    const useScope = scope || tokenScope;
    setTokenStatsLoading(true);
    setTokenStatsError('');
    try {
      const data = await API.getTokenStats(useScope);
      setTokenStats(data);
    } catch (e) {
      setTokenStatsError(`统计加载失败：${e.message}`);
    } finally {
      setTokenStatsLoading(false);
    }
  }

  const debounceRef = useRef(null);

  async function loadLibrary(filterParams = {}) {
    try {
      const data = await API.getAllImages(filterParams);
      if (Array.isArray(data)) {
        setAllIndexed(data);
        setTotalIndexedCount(data.length);
      } else {
        setAllIndexed(data.items || []);
        // tab 上显示所有科目总数量，列表数量用 total_count 表示筛选后的数量
        setTotalIndexedCount(data.global_count ?? data.total_count ?? 0);
        if (data.subjects) setSubjects(data.subjects);
      }
    } catch (e) {
      console.error('load library failed', e);
    } finally {
      setLibLoaded(true);
    }
  }

  async function loadFocusItems() {
    try {
      const data = await API.getFocusImages();
      setFocusItems(data.items || []);
      setFocusCount(data.count ?? 0);
      setFocusTimeoutCfg(data.timeout_hours ?? 48);
      setFocusOverdueCount(data.overdue_count ?? 0);
      setFocusMaxPerSubject(data.max_count ?? 10);
      if (data.subjects) setFocusSubjects(data.subjects);
      setFocusError('');
      // 为所有重点练题目异步加载鼓励语
      if ((data.items ?? []).length > 0) {
        loadReminders(data.items);
      }
    } catch (e) {
      console.error('load focus practice failed', e);
      setFocusError('加载重点练失败');
    } finally {
      setFocusLoaded(true);
    }
  }

  async function loadReminders(items) {
    setFocusRemindersLoading(true);
    try {
      const result = await API.getFocusReminders(items);
      setFocusReminders(result.reminders || {});
    } catch (e) {
      console.error('load reminders failed', e);
      setFocusReminders({});
    } finally {
      setFocusRemindersLoading(false);
    }
  }

  async function toggleFocusPractice(filePath, enabled) {
    if (!filePath) return;
    try {
      const result = await API.toggleFocusPractice(filePath, enabled);
      // 刷新重点练列表
      const focusData = await API.getFocusImages();
      setFocusItems(focusData.items || []);
      setFocusCount(focusData.count ?? 0);
      setFocusMaxPerSubject(focusData.max_count ?? 10);
      setFocusOverdueCount(focusData.overdue_count ?? 0);
      if (focusData.subjects) setFocusSubjects(focusData.subjects);
      // 清除旧提醒，重新加载
      setFocusReminders({});
      if ((focusData.items ?? []).length > 0) {
        loadReminders(focusData.items);
      }
      // 同步更新错题库中该题的 is_focus_practice 状态
      setAllIndexed((prev) =>
        prev.map((p) =>
          p.file_path === filePath
            ? { ...p, is_focus_practice: enabled ? 1 : 0 }
            : p
        )
      );
      // 更新详情状态
      setDetail((prev) =>
        prev && prev.file_path === filePath
          ? { ...prev, is_focus_practice: enabled ? 1 : 0 }
          : prev
      );
      setFocusError('');
      return result;
    } catch (e) {
      console.error('toggle focus practice failed', e);
      const msg = e.message || '操作失败';
      setFocusError(msg);
      throw e;
    }
  }

  // --- Timeline ---
  // 用 ref 做 loading 门控，避免 React StrictMode 双重 effect 导致死锁
  const timelineGateRef = useRef(false);

  async function loadTimeline(offset) {
    if (timelineGateRef.current) return;         // 门控：已有请求在飞
    timelineGateRef.current = true;
    setTimelineLoading(true);
    try {
      const data = await API.getTimeline(offset);
      if (offset === 0) {
        setTimelineDays(data.days || []);
      } else {
        setTimelineDays((prev) => [...prev, ...(data.days || [])]);
      }
      setTimelineHasMore(data.has_more ?? false);
      setTimelineOffset(offset + (data.days || []).length);
    } catch (e) {
      console.error('load timeline failed', e);
    } finally {
      timelineGateRef.current = false;
      setTimelineLoading(false);
      setTimelineLoaded(true);
    }
  }

  // 切换到时间线 tab 时加载第一页
  useEffect(() => {
    if (tab !== 'timeline') return;
    setTimelineDays([]);
    setTimelineHasMore(true);
    setTimelineOffset(0);
    setTimelineLoaded(false);
    loadTimeline(0);
  }, [tab]);

  // 无限滚动：IntersectionObserver 监听 sentinel
  const timelineSentinelRef = useRef(null);
  useEffect(() => {
    if (tab !== 'timeline') return;
    const sentinel = timelineSentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && timelineHasMore && !timelineLoading && timelineLoaded) {
        loadTimeline(timelineOffset);
      }
    }, { rootMargin: '400px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [tab, timelineHasMore, timelineLoading, timelineLoaded, timelineOffset]);

  // 搜索条件变化时带防抖重新请求后端
  useEffect(() => {
    if (tab !== 'library' || !libLoaded) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      // 前端校验：开始日期大于结束日期时不发请求
      if (dateFilterEnabled && startDate && endDate && startDate > endDate) return;
      loadLibrary({
        query,
        subject: activeSubject,
        dateEnabled: dateFilterEnabled,
        startDate: dateFilterEnabled ? startDate : '',
        endDate: dateFilterEnabled ? endDate : '',
        mastery: masteryFilter,
      });
    }, 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [query, dateFilterEnabled, startDate, endDate, activeSubject, masteryFilter]);

  // Esc 关闭解答图片预览
  useEffect(() => {
    if (!previewSolutionImage) return;
    const handler = (e) => { if (e.key === 'Escape') setPreviewSolutionImage(null); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [previewSolutionImage]);

  // Esc 关闭扫描页图片预览
  useEffect(() => {
    if (!scanPreviewImage) return;
    const handler = (e) => { if (e.key === 'Escape') setScanPreviewImage(null); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [scanPreviewImage]);

  // --- Config actions ---
  async function saveImageDir() {
    setDirSaving(true);
    setDirMsg('');
    try {
      const payload = {
        image_dir: dirInput.trim(),
        homework_dir: homeworkDirInput.trim(),
      };
      // 同时保存重点练超时阈值
      const timeoutVal = parseInt(focusTimeoutInput, 10);
      if (!isNaN(timeoutVal) && timeoutVal >= 1 && timeoutVal <= 720) {
        payload.focus_timeout_hours = timeoutVal;
      }
      // 同时保存每学科重点练上限
      const maxPerSubjectVal = Number(focusMaxPerSubject);
      if (!isNaN(maxPerSubjectVal) && maxPerSubjectVal >= 1 && maxPerSubjectVal <= 50) {
        payload.focus_max_per_subject = maxPerSubjectVal;
      }
      // 同时保存 AI 解题禁用知识点（一行一个）
      payload.blacklist_knowledges = blacklistInput
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const result = await API.saveConfig(payload);
      setImageDir(dirInput.trim());
      if (result.effective_homework_dir !== undefined) {
        setEffectiveHomeworkDir(result.effective_homework_dir || '');
      }
      if (result.homework_dir !== undefined) {
        setHomeworkDirInput(result.homework_dir || '');
      }
      if (Array.isArray(result.blacklist_knowledges)) {
        setBlacklistInput(result.blacklist_knowledges.join('\n'));
      }
      if (result.focus_timeout_hours) {
        setFocusTimeoutHours(Number(result.focus_timeout_hours));
      }
      if (result.focus_max_per_subject) {
        setFocusMaxPerSubject(Number(result.focus_max_per_subject));
      }
      setDirMsg('配置已保存');
    } catch (e) {
      setDirMsg(e.message || '保存失败');
    } finally {
      setDirSaving(false);
    }
  }

  // 保存 sida-agent 服务地址与会话列表每批条数（全局配置，对所有学生生效），保存后立即测连
  async function saveSidaConfig() {
    setSidaSaving(true); setSidaMsg('');
    try {
      const ps = parseInt(chatPageSizeInput, 10);
      if (!isNaN(ps) && (ps < 1 || ps > 200)) {
        setSidaMsg('会话列表每批条数必须在 1-200 之间');
        setSidaSaving(false);
        return;
      }
      await API.saveConfig({
        sida_agent_host: sidaHostInput.trim() || '127.0.0.1',
        sida_agent_port: sidaPortInput.trim(),
        chat_session_page_size: isNaN(ps) ? 20 : ps,
      });
      setSidaSaving(false);
      await testSidaConnection();
    } catch (e) {
      setSidaMsg('保存失败：' + (e.message || e));
      setSidaSaving(false);
    }
  }

  // 测试与 sida-agent 的连通性（经本后端代理）
  async function testSidaConnection() {
    setSidaTesting(true); setSidaMsg('');
    try {
      const h = await AgentAPI.health();
      setSidaMsg(`✅ 连接成功 · 图谱 ${h.graph_nodes} 节点 / 向量 ${h.vector_count} 条`);
    } catch (e) {
      setSidaMsg('无法连接：' + (e.message || e));
    } finally {
      setSidaTesting(false);
    }
  }

  // --- Scan ---
  async function doScan() {
    if (!imageDir) return;
    console.log('[扫描] 开始扫描目录：', imageDir);
    setScanning(true);
    setScanError(null);
    setAnalyzingFile(null);
    setDraft(null);
    try {
      const data = await API.scan();
      console.log('[扫描] 结果：共', data.total, '张，已索引', data.indexed_count, '待索引', data.unindexed_count);
      // 兼容旧格式：若无 by_subject，从 flat lists 构造
      if (!data.by_subject) {
        data.by_subject = { '未分类': { indexed: data.indexed || [], unindexed: data.unindexed || [] } };
      }
      // 使用后端返回的 subject_order，否则按 key 排序
      if (!data.subject_order) {
        data.subject_order = Object.keys(data.by_subject);
      }
      setScanData(data);
    } catch (e) {
      console.error('[扫描] 失败：', e.message, e);
      setScanError(e.message || '扫描失败');
    } finally {
      setScanning(false);
    }
  }

  // --- Scan card click (distinguish single vs double) ---
  function handleScanCardClick(filePath) {
    if (scanClickTimerRef.current) {
      // 双击 → 大图预览
      clearTimeout(scanClickTimerRef.current);
      scanClickTimerRef.current = null;
      setScanPreviewImage(filePath);
    } else {
      // 单击 → 延迟判断，280ms 内没有再点击则触发 AI 分析
      scanClickTimerRef.current = setTimeout(() => {
        scanClickTimerRef.current = null;
        startAnalyze(filePath);
      }, 280);
    }
  }

  // --- Delete unindexed image from scan ---
  async function deleteScanImage() {
    if (!scanDeleteTarget) return;
    setScanDeleting(true);
    try {
      await API.purgeImage(scanDeleteTarget);
      // 重新扫描目录
      const data = await API.scan();
      if (!data.by_subject) {
        data.by_subject = { '未分类': { indexed: data.indexed || [], unindexed: data.unindexed || [] } };
      }
      if (!data.subject_order) {
        data.subject_order = Object.keys(data.by_subject);
      }
      setScanData(data);
      setScanDeleteTarget(null);
    } catch (e) {
      console.error('删除扫描图片失败', e);
    } finally {
      setScanDeleting(false);
    }
  }

  // --- Analysis (calls server-side AI) ---
  async function startAnalyze(filePath) {
    console.group('[Analysis] start:', filePath);
    // 若上一个分析仍在飞，先取消它，避免两次分析竞态覆盖 draft
    if (analyzeAbortRef.current) analyzeAbortRef.current.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    setAnalyzingFile(filePath);
    setDraft(null);
    setScanContentExpanded(false);
    setScanContentMode('preview');
    setAnalysisError(null);
    setSaveMsg('');
    setAnalyzing(true);
    try {
      console.log('[Analysis] calling server /api/analyze');
      const resp = await fetch('/api/analyze', withStudentHeader({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_path: filePath }),
        signal: controller.signal
      }));

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        const errMsg = errData.detail || `HTTP ${resp.status}`;
        console.error('[Analysis] server error:', errMsg);
        throw new Error(errMsg);
      }

      const result = await resp.json();
      console.log('[Analysis] server result:', result);
      // AI 判断的难度（1-5 星），无效则回退默认 3 星
      const d = Number(result.difficulty);
      const aiDifficulty = Number.isInteger(d) && d >= 1 && d <= 5 ? d : 3;
      setDraft({
        title: '',
        summary: result.summary || '',
        content: result.content || '',
        tags: Array.isArray(result.tags) ? result.tags : [],
        difficulty: aiDifficulty
      });
      setScanSummaryMode((result.summary || '').trim() ? 'preview' : 'edit');
      console.groupEnd();
    } catch (e) {
      console.groupEnd();
      // 主动取消（点了「取消」或切换到其它图片）：静默退出，不写 error/draft
      if (e.name === 'AbortError') {
        console.log('[Analysis] 请求已取消');
        return;
      }
      console.error('[Analysis] exception:', e.message, e);
      setAnalysisError(e.message || 'AI analysis failed');
      setDraft({ title: '', summary: '', content: '', tags: [], difficulty: 3 });
      setScanSummaryMode('edit');
    } finally {
      if (analyzeAbortRef.current === controller) analyzeAbortRef.current = null;
      setAnalyzing(false);
    }
  }

  // 取消当前分析：abort 在飞的 fetch，并清空扫描页的分析状态
  function cancelAnalyze() {
    if (analyzeAbortRef.current) {
      analyzeAbortRef.current.abort();
      analyzeAbortRef.current = null;
    }
    setAnalyzingFile(null);
    setDraft(null);
    setScanContentExpanded(false);
    setScanContentMode('preview');
    setAnalysisError(null);
    setSaveMsg('');
    setAnalyzing(false);
  }

  function deduplicateTags(list) {
    const out = [];
    const seen = new Set();
    for (const item of list || []) {
      const cleaned = typeof item === 'string' ? item.trim() : '';
      const key = canonicalTagKey(cleaned);
      if (!cleaned || !key || seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }

  function addTagValue(rawTag) {
    const t = (rawTag != null ? String(rawTag) : tagInput).trim();
    if (!t || !draft) return;
    setDraft({ ...draft, tags: deduplicateTags([...draft.tags, t]) });
    setTagInput('');
  }

  function removeTag(t) {
    if (!draft) return;
    setDraft({ ...draft, tags: draft.tags.filter((x) => x !== t) });
  }

  function editTag(oldTag, newTag) {
    if (!draft) return;
    const newTags = deduplicateTags(draft.tags.map((t) => (t === oldTag ? newTag : t)));
    setDraft({ ...draft, tags: newTags });
  }

  async function saveIndex() {
    if (!analyzingFile || !draft) return;
    console.log('[保存] 开始保存索引：', analyzingFile, draft);
    setSaving(true);
    setSaveMsg('');
    try {
      await API.indexImage(analyzingFile, draft.title || '未命名题目', draft.summary || '', draft.content || '', draft.tags || [], '', 'unfamiliar', 0, null, draft.difficulty || 3);
      console.log('[保存] 索引保存成功，重新扫描目录');
      setSaveMsg('已保存索引');
      // 记住当前分析的图片所属学科，以便后续跳转
      const data = await API.scan();
      // 从新扫描结果中推断当前图片的学科
      let savedSubj = '';
      if (data.by_subject) {
        for (const [subj, group] of Object.entries(data.by_subject)) {
          if ((group.indexed || []).some((img) => img.file_path === analyzingFile)) {
            pendingSubjectRef.current = subj;
            savedSubj = subj;
            break;
          }
        }
      }
      if (savedSubj) ensureKnowledgePoints(savedSubj, true);
      setScanData(data);
      setLibLoaded(false);
      setTimeout(() => {
        setAnalyzingFile(null);
        setDraft(null);
        setScanContentExpanded(false);
        setScanContentMode('preview');
        setSaveMsg('');
      }, 600);
    } catch (e) {
      console.error('[保存] 失败：', e.message, e);
      setSaveMsg('保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  // --- Library ---
  const allTags = useMemo(() => {
    const map = new Map();
    allIndexed.forEach((p) => (p.tags || []).forEach((t) => map.set(t, (map.get(t) || 0) + 1)));
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [allIndexed]);

  const tagCountMap = useMemo(() => new Map(allTags), [allTags]);
  const hasTagQuery = tagQuery.trim().length > 0;

  const matchedTags = useMemo(() => filterAndSortTags(allTags, tagQuery), [allTags, tagQuery]);

  const matchedTagMap = useMemo(() => new Map(matchedTags.map((m) => [m.tag, m])), [matchedTags]);
  const selectedTagSet = useMemo(() => new Set(selectedTags), [selectedTags]);

  const pinnedSelectedItems = useMemo(() => {
    return selectedTags
      .map((tag) => {
        const matched = matchedTagMap.get(tag);
        return {
          tag,
          count: tagCountMap.get(tag) ?? 0,
          ranges: matched ? matched.ranges : [],
          isMatched: Boolean(matched),
        };
      })
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
  }, [selectedTags, matchedTagMap, tagCountMap]);

  const unselectedMatchedItems = useMemo(
    () => matchedTags.filter((m) => !selectedTagSet.has(m.tag)),
    [matchedTags, selectedTagSet]
  );

  const keyboardNavItems = useMemo(() => {
    if (!hasTagQuery) return [];
    return [...pinnedSelectedItems.filter((item) => item.isMatched), ...unselectedMatchedItems];
  }, [hasTagQuery, pinnedSelectedItems, unselectedMatchedItems]);

  const isAllMatchedSelected = useMemo(() => {
    if (!hasTagQuery || matchedTags.length === 0) return false;
    return (
      selectedTags.length === matchedTags.length &&
      matchedTags.every((m) => selectedTagSet.has(m.tag))
    );
  }, [hasTagQuery, matchedTags, selectedTags, selectedTagSet]);

  useEffect(() => {
    setTagActiveIdx(0);
  }, [tagQuery]);

  useEffect(() => {
    setTagActiveIdx((prev) => {
      if (keyboardNavItems.length === 0) return 0;
      return prev >= keyboardNavItems.length ? keyboardNavItems.length - 1 : prev;
    });
  }, [keyboardNavItems.length]);

  const filtered = useMemo(() => {
    if (selectedTags.length === 0) return allIndexed;
    return allIndexed.filter((p) => {
      const tags = p.tags || [];
      return tagMatchMode === 'or'
        ? selectedTags.some((t) => tags.includes(t))
        : selectedTags.every((t) => tags.includes(t));
    });
  }, [allIndexed, selectedTags, tagMatchMode]);

  // --- Date view grouping ---
  const groupedFiltered = useMemo(() => {
    const groups = new Map();
    for (const p of filtered) {
      const result = getDateKey(p.created_at, dateViewType);
      const groupKey = result ? result.key : '__unknown__';
      const groupLabel = result ? result.label : '未知日期';
      if (!groups.has(groupKey)) {
        groups.set(groupKey, { key: groupKey, label: groupLabel, items: [] });
      }
      groups.get(groupKey).items.push(p);
    }
    const sorted = Array.from(groups.values());
    sorted.sort((a, b) => {
      if (a.key === '__unknown__') return 1;
      if (b.key === '__unknown__') return -1;
      return b.key.localeCompare(a.key);
    });
    return sorted;
  }, [filtered, dateViewType]);

  const flattenedGrouped = useMemo(() => {
    return groupedFiltered.flatMap(g => g.items);
  }, [groupedFiltered]);

  // --- Detail pagination derived state (source depends on current tab) ---
  const detailPaginationSource = useMemo(() => {
    if (detailSourceTab === 'similar') {
      return (similarResult && Array.isArray(similarResult.results)) ? similarResult.results : [];
    }
    if (detailSourceTab === 'practice_set') {
      return practiceSetDetailListRef.current || [];
    }
    if (tab === 'focus') return focusItems;
    if (tab === 'timeline') return timelineDays.flatMap(d => d.items);
    return flattenedGrouped;
  }, [tab, focusItems, flattenedGrouped, timelineDays, detailSourceTab, similarResult]);

  const detailIndex = useMemo(() => {
    if (!detail) return -1;
    return detailPaginationSource.findIndex((p) => p.file_path === detail.file_path);
  }, [detail, detailPaginationSource]);

  const hasPrev = detailIndex > 0;
  const hasNext = detailIndex >= 0 && detailIndex < detailPaginationSource.length - 1;
  const prevProblem = hasPrev ? detailPaginationSource[detailIndex - 1] : null;
  const nextProblem = hasNext ? detailPaginationSource[detailIndex + 1] : null;
  const detailPositionText = detailIndex >= 0
    ? (detailSourceTab === 'similar'
      ? `相似结果 ${detailIndex + 1} / ${detailPaginationSource.length} 条`
      : `第 ${detailIndex + 1} / ${detailPaginationSource.length} 题`)
    : '';

  // 图片预览翻页列表：原题图片 + 全部解答图片，支持左右箭头逐张浏览
  const previewNavPaths = useMemo(() => {
    if (!previewSolutionImage) return [];
    const list = detail ? [detail.file_path, ...solutionImages.map(getSolutionFullPath)] : [];
    return list.includes(previewSolutionImage) ? list : [previewSolutionImage];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSolutionImage, detail, solutionImages]);

  // Auto-close detail if current problem no longer in filtered
  // （similar 弹窗打开期间不自动关闭详情，避免正在进行的相似查找打断详情浏览）
  useEffect(() => {
    if (detail && detailIndex === -1 && !similarOpen) {
      activeDetailPathRef.current = null;
      detailAnalyzeSeqRef.current += 1;
      setDetail(null);
      setPreviewSolutionImage(null);
      setDetailModalOffset({ x: 0, y: 0 });
    }
  }, [detailIndex, similarOpen]);

  // Keyboard navigation for detail modal (ArrowLeft/ArrowRight/Escape)
  useEffect(() => {
    if (!detail || previewSolutionImage || showDeleteConfirm) return;
    const handler = (e) => {
      if (e.key === 'Escape') {
        // 相似题弹窗叠在详情弹窗之上时，Esc 先关闭顶层
        if (similarOpen) return;
        e.preventDefault();
        closeDetailModal();
        return;
      }
      if (similarOpen) return;
      const activeEl = document.activeElement;
      const tag = activeEl?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || activeEl?.isContentEditable) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); goToPrevProblem(); }
      if (e.key === 'ArrowRight') { e.preventDefault(); goToNextProblem(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [detail, previewSolutionImage, showDeleteConfirm, hasPrev, hasNext, detailDirty, detailSaving, similarOpen]);

  // Escape closes the similar-problem finder modal
  useEffect(() => {
    if (!similarOpen) return;
    const handler = (e) => {
      if (e.key !== 'Escape') return;
      if (similarBusy) return;
      e.preventDefault();
      closeSimilarFinder();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [similarOpen, similarBusy]);

  function switchSubject(subj) {
    setActiveSubject(subj);
    setSelectedTags([]);
    setTagQuery('');
    setTagMatchMode('and');
    setTagActiveIdx(0);
  }

  function getSubjectLabel() {
    return `${activeSubject}错题库`;
  }

  function toggleTag(t) {
    setSelectedTags((prev) => {
      const next = prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t];
      if (next.length === 0) setTagMatchMode('and');
      return next;
    });
  }

  function clearSelectedTags() {
    setSelectedTags([]);
    setTagMatchMode('and');
  }

  function selectAllMatchedTags() {
    if (isAllMatchedSelected) {
      setSelectedTags([]);
      setTagMatchMode('and');
      return;
    }
    if (matchedTags.length === 0) return;
    setSelectedTags(matchedTags.map((m) => m.tag));
    setTagMatchMode(matchedTags.length >= 2 ? 'or' : 'and');
  }

  function clearAllFilters() {
    setQuery('');
    setSelectedTags([]);
    setTagQuery('');
    setTagMatchMode('and');
    setTagActiveIdx(0);
    setDateFilterEnabled(false);
    setStartDate('');
    setEndDate('');
    setMasteryFilter('');
    // dateViewType 是展示偏好，不清除
  }

  function handleTagSearchKeyDown(e) {
    if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      if (tagQuery) {
        e.preventDefault();
        e.stopPropagation();
        setTagQuery('');
      } else {
        e.currentTarget.blur();
      }
      return;
    }
    const len = keyboardNavItems.length;
    if (len === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = (tagActiveIdx + 1) % len;
      setTagActiveIdx(nextIdx);
      const target = keyboardNavItems[nextIdx];
      if (target) tagItemRefs.current.get(target.tag)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = (tagActiveIdx - 1 + len) % len;
      setTagActiveIdx(prevIdx);
      const target = keyboardNavItems[prevIdx];
      if (target) tagItemRefs.current.get(target.tag)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && hasTagQuery) {
      e.preventDefault();
      const target = keyboardNavItems[Math.min(tagActiveIdx, len - 1)];
      if (target) toggleTag(target.tag);
    }
  }

  function renderHighlightedTag(text, ranges) {
    if (!ranges || ranges.length === 0) return text;
    return splitHighlightSegments(text, ranges).map((seg, idx) =>
      seg.highlight ? <mark key={idx} className="tag-hl">{seg.text}</mark> : seg.text
    );
  }

  function renderSidebarTagButton(item, isSelected) {
    const focused = hasTagQuery && keyboardNavItems[tagActiveIdx]?.tag === item.tag;
    return (
      <button
        key={item.tag}
        type="button"
        ref={(el) => {
          if (el) tagItemRefs.current.set(item.tag, el);
          else tagItemRefs.current.delete(item.tag);
        }}
        className={'sidebar-tag' + (isSelected ? ' active' : '') + (focused ? ' kb-focus' : '')}
        onClick={() => toggleTag(item.tag)}
        title={`${item.tag}（${item.count} 题）`}
      >
        <span className="sidebar-tag-name">
          {renderHighlightedTag(item.tag, item.ranges)}
        </span>
        <span className="sidebar-tag-count">{item.count}</span>
      </button>
    );
  }

  function switchToFocus() {
    setTab('focus');
  }

  // --- Detail modal ---
  function openDetail(p, source = 'library') {
    detailSourceRef.current = source;
    setDetailSourceTab(source);
    // 记录当前打开的题目，并让之前尚未返回的 AI 分析结果作废（防止串题）
    activeDetailPathRef.current = p.file_path;
    detailAnalyzeSeqRef.current += 1;
    const sol = (typeof p.solution === 'string' ? JSON.parse(p.solution || '{}') : (p.solution || {}));
    setPreviewSolutionImage(null);
    setDetail(p);
    setDetailTagInput('');
    setDetailError(null);
    setDetailDirty(false);
    setConfirmDiscardClose(false);
    setDetailAnalyzing(false);
    setDetailAnalyzeMsg(null);
    detailUserPromptRef.current = '';
    setDetailPromptOpen(false);
    setEditingTitle(false);
    setEditTitleValue(p.title || '');
    detailContentRef.current = p.content || '';
    setDetailContentExpanded(false);
    setDetailContentMode('preview');
    setDetailMastery(p.mastery || 'unfamiliar');
    setDetailDifficulty(typeof p.difficulty === 'number' ? p.difficulty : 3);
    setDetailPracticeCount(p.practice_count || 0);
    setDetailKbPendingAsk(null);
    setDetailKbBoundCount(0);
    setSolutionEditorVersion(0);
    setAiSelAsk(null);
    solutionTextRef.current = sol.text || '';
    solutionHtmlRef.current = getInitialSolutionHtml(sol);
    setSolutionImages(Array.isArray(sol.images) ? sol.images : []);
    solutionImagesRef.current = Array.isArray(sol.images) ? sol.images : [];
  }

  async function deleteFromIndex(filePath) {
    try {
      await API.deleteImage(filePath);
      setAllIndexed((prev) => prev.filter((p) => p.file_path !== filePath));
      setFocusItems((prev) => prev.filter((p) => p.file_path !== filePath));
      setTimelineDays((prev) =>
        prev
          .map((day) => ({
            ...day,
            items: day.items.filter((p) => p.file_path !== filePath),
          }))
          .filter((day) => day.items.length > 0)
      );
    } catch (e) {
      console.error('delete failed', e);
    }
    navigateAfterDelete(filePath);
  }

  async function purgeImage(filePath) {
    setDeleting(true);
    try {
      await API.purgeImage(filePath);
      setAllIndexed((prev) => prev.filter((p) => p.file_path !== filePath));
      setFocusItems((prev) => prev.filter((p) => p.file_path !== filePath));
      setTimelineDays((prev) =>
        prev
          .map((day) => ({
            ...day,
            items: day.items.filter((p) => p.file_path !== filePath),
          }))
          .filter((day) => day.items.length > 0)
      );
      navigateAfterDelete(filePath);
    } catch (e) {
      console.error('purge failed', e);
      setDetailError('彻底删除失败：' + (e.message || '未知错误'));
    } finally {
      setDeleting(false);
    }
  }

  function openDeleteConfirm() {
    setDetailError(null);
    setShowDeleteConfirm(true);
  }

  function closeDetailModal() {
    if (detailSaving) return;
    if (detailDirty && !confirmDiscardClose) {
      // 在弹窗内显示应用内确认条，而不是打断式的 window.confirm
      setDetailError(null);
      setConfirmDiscardClose(true);
      return;
    }
    setDetailError(null);
    setConfirmDiscardClose(false);
    // 关闭详情：让尚未返回的 AI 分析结果作废，避免串到下一道打开的题目
    activeDetailPathRef.current = null;
    detailAnalyzeSeqRef.current += 1;
    setDetail(null);
    setDetailKbOpen(false);
    setAiSelAsk(null);
    setPreviewSolutionImage(null);
    setDetailModalOffset({ x: 0, y: 0 });
    // 从相似列表点开的详情：关闭后回到相似列表（结果仍在），而不是直接回错题库页
    if (detailSourceRef.current === 'similar' && similarResult && !similarBusy) {
      setSimilarOpen(true);
    }
  }

  function cancelDiscardClose() {
    setConfirmDiscardClose(false);
    setDetailError('已保留当前修改，可继续编辑或点击“保存”');
  }

  const defaultDetailSize = getDefaultDetailModalSize(viewportSize.w, viewportSize.h);
  const effectiveDetailSize = detailMaximized
    ? getMaximizedDetailModalSize(viewportSize.w, viewportSize.h)
    : detailModalSize
      ? clampDetailModalSize(detailModalSize, viewportSize.w, viewportSize.h)
      : defaultDetailSize;
  const effectiveDetailOffset = (detailMaximized || viewportSize.w < 1100)
    ? { x: 0, y: 0 }
    : clampDetailModalOffset(detailModalOffset, effectiveDetailSize, viewportSize.w, viewportSize.h, 8);
  const detailMetrics = computeProportionalMetrics(effectiveDetailSize.height);
  const useInlineNav = shouldInlineHeaderNav(
    effectiveDetailSize.width,
    viewportSize.w,
    detailMaximized,
    effectiveDetailOffset.x
  );
  const isCustomDetailLayout = Boolean(
    detailMaximized ||
    detailModalSize !== null ||
    effectiveDetailOffset.x !== 0 ||
    effectiveDetailOffset.y !== 0 ||
    Math.abs(detailSplitRatio - DEFAULT_SPLIT_RATIO) > 0.001
  );
  const leftFr = `${(detailSplitRatio * 100).toFixed(2)}fr`;
  const rightFr = `${((1 - detailSplitRatio) * 100).toFixed(2)}fr`;

  function markJustResized() {
    justResizedRef.current = true;
    setTimeout(() => { justResizedRef.current = false; }, 0);
  }

  function startDetailResize(direction, e) {
    if (e.button !== 0 || detailMaximized) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const startSize = { width: effectiveDetailSize.width, height: effectiveDetailSize.height };
    const cursorMap = {
      n: 'ns-resize', s: 'ns-resize',
      e: 'ew-resize', w: 'ew-resize',
      ne: 'nesw-resize', sw: 'nesw-resize',
      nw: 'nwse-resize', se: 'nwse-resize',
    };
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = cursorMap[direction] || 'default';
    setDetailResizing(true);

    const onMove = (ev) => {
      const next = computeResizedModalSize(
        startSize,
        ev.clientX - startX,
        ev.clientY - startY,
        direction,
        window.innerWidth,
        window.innerHeight
      );
      setDetailModalSize(next);
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      document.body.style.cursor = prevCursor;
      setDetailResizing(false);
      markJustResized();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function startDetailSplitDrag(layoutEl, e) {
    if (!layoutEl || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = layoutEl.getBoundingClientRect();
    if (!rect.width) return;

    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'col-resize';
    setDetailSplitDragging(true);

    const onMove = (ev) => {
      setDetailSplitRatio(computeSplitRatio(ev.clientX, rect.left, rect.width));
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      document.body.style.cursor = prevCursor;
      setDetailSplitDragging(false);
      markJustResized();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function toggleDetailMaximize() {
    setDetailMaximized((v) => !v);
  }

  function resetDetailLayout() {
    setDetailMaximized(false);
    setDetailModalSize(null);
    setDetailModalOffset({ x: 0, y: 0 });
    setDetailSplitRatio(DEFAULT_SPLIT_RATIO);
  }

  function handleDetailHeaderDoubleClick(e) {
    if (viewportSize.w < 1100) return;
    if (e.target.closest('button, input, h2, .detail-title, .detail-inline-nav')) return;
    toggleDetailMaximize();
  }

  function startDetailMove(e) {
    if (e.button !== 0 || detailMaximized || viewportSize.w < 1100) return;
    if (e.target.closest('button, input, h2, .detail-title, .detail-inline-nav')) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const startOffset = { x: effectiveDetailOffset.x, y: effectiveDetailOffset.y };
    const sizeSnapshot = { width: effectiveDetailSize.width, height: effectiveDetailSize.height };
    let moved = false;
    const prevCursor = document.body.style.cursor;

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) {
        moved = true;
        document.body.style.cursor = 'grabbing';
        setDetailMoving(true);
      }
      setDetailModalOffset(
        computeDraggedModalOffset(
          startOffset,
          dx,
          dy,
          sizeSnapshot,
          window.innerWidth,
          window.innerHeight,
          8
        )
      );
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (moved) {
        document.body.style.cursor = prevCursor;
        setDetailMoving(false);
        markJustResized();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  // --- 找相似题 ---
  // sourceFile：从详情页打开时传入该题的 file_path（自动用题干+知识点查找、排除自身）；
  // 从库工具栏打开时传 null（手动粘贴题目文字）
  function openSimilarFinder(sourceFile) {
    let seed = '';
    // 库工具栏打开时，若搜索框已有 ≥2 字的文字，自动预填到输入框
    if (!sourceFile && query && query.trim().length >= 2) {
      seed = query;
    }
    setSimilarSourceFile(sourceFile);
    setSimilarText(seed);
    setSimilarSmart(false);
    setSimilarTopK(5);
    setSimilarBusy(false);
    setSimilarError(null);
    setSimilarResult(null);
    setSimilarOpen(true);
  }

  function openSimilarFromDetail() {
    if (!detail) return;
    if (detailDirty) {
      setDetailError('当前有未保存修改，请先点击"保存修改"');
      return;
    }
    openSimilarFinder(detail.file_path);
  }

  async function runSimilarSearch() {
    setSimilarError(null);
    const smart = !!similarSmart;
    const topK = Number(similarTopK) || 5;
    let payload;
    if (similarSourceFile) {
      payload = { file_path: similarSourceFile, smart, top_k: topK };
    } else {
      const text = similarText.trim();
      if (text.length < 2) {
        setSimilarError('请输入至少 2 个字的题目内容或片段');
        return;
      }
      payload = { text, smart, top_k: topK };
    }
    setSimilarBusy(true);
    setSimilarResult(null);
    try {
      const resp = await API.findSimilar(payload);
      setSimilarResult(resp);
    } catch (e) {
      console.error('[findSimilar] 失败', e);
      setSimilarError(e.message || '查找失败，请稍后重试');
    } finally {
      setSimilarBusy(false);
    }
  }

  // 点击相似结果卡片：关闭弹窗并用「相似结果列表」作为翻页源打开详情
  function openSimilarResult(r) {
    setSimilarOpen(false);
    openDetail(r, 'similar');
  }

  function closeSimilarFinder() {
    if (similarBusy) return;
    setSimilarOpen(false);
    setSimilarResult(null);
  }

  function goToPrevProblem() {
    if (!detail) return;
    if (detailDirty) { setDetailError('当前有未保存修改，请先点击"保存修改"'); return; }
    if (!hasPrev) return;
    openDetail(prevProblem, detailSourceRef.current);
  }

  function goToNextProblem() {
    if (!detail) return;
    if (detailDirty) { setDetailError('当前有未保存修改，请先点击"保存修改"'); return; }
    if (!hasNext) return;
    openDetail(nextProblem, detailSourceRef.current);
  }

  function navigateAfterDelete(removedFilePath) {
    if (!detail || detail.file_path !== removedFilePath) return;
    setShowDeleteConfirm(false);
    // Prefer next, fallback to prev, else close
    if (hasNext) {
      openDetail(nextProblem, detailSourceRef.current);
    } else if (hasPrev) {
      openDetail(prevProblem, detailSourceRef.current);
    } else {
      activeDetailPathRef.current = null;
      detailAnalyzeSeqRef.current += 1;
      setDetail(null);
      setPreviewSolutionImage(null);
      setDetailModalOffset({ x: 0, y: 0 });
    }
  }

  function applyDetailDraft(updates) {
    if (!detail) return;
    setDetail((prev) => ({ ...prev, ...updates }));
    setDetailDirty(true);
  }

  async function saveDetail() {
    if (!detail) return;
    setDetailError(null);
    setDetailSaving(true);
    try {
      const title = editTitleValue.trim() || '未命名题目';
      const content = detailContentRef.current;
      const notes = detail.notes || ''; // 备注编辑框已移除，保存时保持原值
      const solution = serializeSolutionPayload({
        text: solutionTextRef.current,
        html: solutionHtmlRef.current,
        images: solutionImagesRef.current,
      });
      // 编辑并保存即视为一次练习：练习时间更新为当前时间，未练习时长立即重置
      const now = new Date();
      const practicedAt =
        now.getFullYear() + '-' +
        String(now.getMonth() + 1).padStart(2, '0') + '-' +
        String(now.getDate()).padStart(2, '0') + ' ' +
        String(now.getHours()).padStart(2, '0') + ':' +
        String(now.getMinutes()).padStart(2, '0') + ':' +
        String(now.getSeconds()).padStart(2, '0');
      const saveRes = await API.updateImage(
        detail.file_path,
        title,
        detail.summary,
        content,
        detail.tags || [],
        notes,
        detailMastery,
        detailPracticeCount,
        practicedAt,
        solution,
        detailDifficulty,
        detailSourceRef.current,
      );
      const savedTags = Array.isArray(saveRes?.tags) ? saveRes.tags : (detail.tags || []);
      const updated = {
        ...detail,
        title,
        content,
        tags: savedTags,
        notes,
        mastery: detailMastery,
        difficulty: detailDifficulty,
        practice_count: detailPracticeCount,
        last_practiced_at: practicedAt,
        solution,
        // 立即刷新重点练的未练习时长显示
        inactive_hours: 0,
        inactive_days_text: '0 天',
        is_focus_overdue: false,
      };
      setDetail(updated);
      ensureKnowledgePoints(detail.subject || activeSubject, true);
      setAllIndexed((prev) => prev.map((p) => (p.file_path === detail.file_path ? updated : p)));
      setFocusItems((prev) => prev.map((p) => (p.file_path === detail.file_path ? { ...p, ...updated } : p)));
      setTimelineDays((prev) => prev.map((day) => ({
        ...day,
        items: day.items.map((p) =>
          p.file_path === detail.file_path ? { ...p, ...updated } : p
        ),
      })));
      setDetailDirty(false);
      setConfirmDiscardClose(false);
      setDetailAnalyzeMsg(null);
    } catch (e) {
      console.error('update failed', e);
      setDetailError('保存失败 ' + (e.message || '未知错误'));
    } finally {
      setDetailSaving(false);
    }
  }

  // 轻量提示：后台自动保存 AI 结果后，短暂提示用户
  function showAutoSaveToast(text) {
    setAutoSaveToast(text);
    if (autoSaveToastTimerRef.current) clearTimeout(autoSaveToastTimerRef.current);
    autoSaveToastTimerRef.current = setTimeout(() => setAutoSaveToast(null), 5000);
  }

  // 卸载时清理自动保存提示的定时器
  useEffect(() => {
    return () => { if (autoSaveToastTimerRef.current) clearTimeout(autoSaveToastTimerRef.current); };
  }, []);

  // 重新分析的知识点标签：旧标签全部作废，仅保留 AI 本次识别的结果（去重、去空）
  function normalizeAnalyzedTags(tags) {
    const list = Array.isArray(tags) ? tags : [];
    const result = [];
    const seen = new Set();
    for (const raw of list) {
      if (typeof raw !== 'string') continue;
      const tag = raw.trim();
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      result.push(tag);
    }
    return result;
  }

  // --- AI 重新分析（详情弹窗） ---
  async function reanalyzeDetail() {
    if (!detail || detailAnalyzing) return;
    const prompt = (detailUserPromptRef.current || '').trim();
    // 上一次 AI 生成的解题思路（若有），让 AI 在既有思路基础上修正/深化
    const prevSummary = (detail.summary || '').trim();
    // 记录本次请求对应的题目与请求序号。
    // 结果返回后：
    //  - 若仍是当前打开的这道题（前台）→ 填充到编辑草稿，等用户点「保存修改」；
    //  - 若用户已关闭/切到别的题（后台）→ 自动把结果写回「原题 A」的数据库记录并刷新列表。
    const analyzedPath = detail.file_path;
    // 快照：后台自动保存时需要保留的原题字段（这些不随 AI 结果变化）
    const snapshot = {
      title: (detail.title || '').trim() || '未命名题目',
      notes: detail.notes || '',
      mastery: detailMastery || detail.mastery || 'unfamiliar',
      practice_count: detailPracticeCount ?? detail.practice_count ?? 0,
      last_practiced_at: detail.last_practiced_at || null,
      solution: serializeSolutionPayload({
        text: solutionTextRef.current,
        html: solutionHtmlRef.current,
        images: solutionImagesRef.current,
      }),
      existingSummary: prevSummary,
      existingContent: (detailContentRef.current || detail.content || ''),
      existingDifficulty: typeof detail.difficulty === 'number' ? detail.difficulty : 3,
    };
    const seq = ++detailAnalyzeSeqRef.current;
    setDetailAnalyzing(true);
    setDetailAnalyzeMsg(null);
    setDetailError(null);
    // 结果是否仍属于「当前打开的同一道题」——决定走前台草稿填充还是后台自动保存
    const isForeground = () =>
      seq === detailAnalyzeSeqRef.current && activeDetailPathRef.current === analyzedPath;
    try {
      const resp = await fetch('/api/analyze', withStudentHeader({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // 若「AI 提取题目内容」编辑框已有内容，直接复用，不再从图片提取
        // user_prompt：用户自定义的解题方向/知识范围提示（可选）
        // previous_summary：上一次 AI 解题思路（可选），作为重新分析的参考基础
        body: JSON.stringify({
          file_path: analyzedPath,
          content: (detailContentRef.current || '').trim() || undefined,
          user_prompt: prompt || undefined,
          previous_summary: prevSummary || undefined
        })
      }));
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.detail || `HTTP ${resp.status}`);
      }
      const result = await resp.json();

      // 计算 AI 结果在各字段上的最终值（前台/后台共用）
      const newContent = result.content || '';
      // 重新分析：丢弃原有知识点标签，直接使用 AI 本次识别的标签
      const analyzedTags = normalizeAnalyzedTags(result.tags);
      const newSummary = result.summary || snapshot.existingSummary;
      const d = Number(result.difficulty);
      const newDifficulty = (Number.isInteger(d) && d >= 1 && d <= 5)
        ? d : snapshot.existingDifficulty;

      // ===== 后台：题目已关闭/切换 → 自动写回原题 A，不丢弃 =====
      if (!isForeground()) {
        try {
          await API.updateImage(
            analyzedPath,
            snapshot.title,
            newSummary,
            newContent || snapshot.existingContent,
            analyzedTags,
            snapshot.notes,
            snapshot.mastery,
            snapshot.practice_count,
            snapshot.last_practiced_at,
            snapshot.solution,
            newDifficulty,
            'skip', // AI 自动回填不算用户练习，跳过时间线记录
          );
          // 同步刷新各列表中的该题，保证下次打开/切页看到最新结果
          const patch = {
            summary: newSummary,
            content: newContent || snapshot.existingContent,
            tags: analyzedTags,
            difficulty: newDifficulty,
          };
          setAllIndexed((prev) => prev.map((p) => (p.file_path === analyzedPath ? { ...p, ...patch } : p)));
          setFocusItems((prev) => prev.map((p) => (p.file_path === analyzedPath ? { ...p, ...patch } : p)));
          setTimelineDays((prev) => prev.map((day) => ({
            ...day,
            items: day.items.map((p) => (p.file_path === analyzedPath ? { ...p, ...patch } : p)),
          })));
          // 若该题在等待期间又被重新打开（序号已变化），同步刷新弹窗草稿，避免展示旧数据
          setDetail((prev) => (prev && prev.file_path === analyzedPath ? { ...prev, ...patch } : prev));
          if (activeDetailPathRef.current === analyzedPath) {
            const finalContent = newContent || snapshot.existingContent;
            detailContentRef.current = finalContent;
            if (detailContentTextareaRef.current) detailContentTextareaRef.current.value = finalContent;
          }
          showAutoSaveToast('✅ AI 分析已完成，结果已自动保存到对应错题');
        } catch (e) {
          console.error('[ReAnalyze] background save failed:', e);
          showAutoSaveToast('⚠️ AI 分析完成，但自动保存失败，请重新打开该题再试');
        }
        return;
      }

      // ===== 前台：题目仍是当前打开的这道题 → 填充草稿，等用户保存 =====
      // 题目内容（content）：更新到「题目内容」编辑框中
      if (newContent) {
        detailContentRef.current = newContent;
        if (detailContentTextareaRef.current) detailContentTextareaRef.current.value = newContent;
      }
      // 重置知识点标签：丢弃原有标签，替换为 AI 本次识别的标签
      setDetail((prev) => {
        // 双重校验：prev 必须是发起分析的那道题，否则不动
        if (!prev || prev.file_path !== analyzedPath) return prev;
        const updates = {
          tags: analyzedTags,
          // 解题思路（summary）直接覆盖更新
          summary: newSummary,
          // 题目内容更新为 AI 提取的完整内容
          content: newContent || prev.content,
          difficulty: newDifficulty,
        };
        return { ...prev, ...updates };
      });
      setDetailDirty(true);
      const promptSuffix = prompt ? '（已按你的提示方向重新分析）' : '';
      setDetailAnalyzeMsg((analyzedTags.length > 0
        ? `AI 重新分析完成：知识点标签已重置为 ${analyzedTags.length} 个，解题思路与题目内容已更新。`
        : 'AI 重新分析完成：原知识点标签已清空，解题思路与题目内容已更新。') + `请点击「保存修改」生效${promptSuffix}。`);
    } catch (e) {
      console.error('[ReAnalyze] failed:', e);
      // 题目已关闭/切换时，错误也走后台提示；前台则显示在弹窗内
      if (isForeground()) {
        setDetailError('AI 重新分析失败：' + (e.message || '未知错误'));
      } else {
        showAutoSaveToast('⚠️ AI 重新分析失败：' + (e.message || '未知错误'));
      }
    } finally {
      // 仅当本次仍是最新请求时才清除「分析中」状态，避免误清新题目的 spinner
      if (seq === detailAnalyzeSeqRef.current) setDetailAnalyzing(false);
    }
  }

  function updateDetailTags(newTags) {
    applyDetailDraft({ tags: newTags });
  }

  async function saveDetailTitle() {
    if (titleSavingRef.current) return;
    titleSavingRef.current = true;
    try {
      const v = editTitleValue.trim();
      if (v) {
        setEditingTitle(false);
        setEditTitleValue(v);
        applyDetailDraft({ title: v });
      } else {
        setEditTitleValue(detail.title || '');
        setEditingTitle(false);
      }
    } finally {
      titleSavingRef.current = false;
    }
  }

  function saveDetailContent() {
    applyDetailDraft({ content: detailContentRef.current });
  }

  function switchDetailContentMode(mode) {
    if (mode === detailContentMode) return;
    if (detailContentMode === 'edit' && mode === 'preview') {
      saveDetailContent();
    }
    setDetailContentMode(mode);
  }

  function getSolutionFullPath(filename) {
    if (!detail || !filename) return '';
    const normalized = detail.file_path.replace(/\\/g, '/');
    const idx = normalized.lastIndexOf('/');
    if (idx === -1) return filename;
    return `${detail.file_path.slice(0, idx + 1)}${filename}`;
  }

  function saveSolution(text, images, html = solutionHtmlRef.current) {
    applyDetailDraft({ solution: serializeSolutionPayload({ text, html, images }) });
  }

  function saveSolutionText() {
    saveSolution(solutionTextRef.current, solutionImagesRef.current, solutionHtmlRef.current);
  }

  async function uploadSolutionImage(base64Data, ext = 'png') {
    if (!detail) return;
    try {
      const resp = await fetch('/api/solution-image', withStudentHeader({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_path: detail.file_path, image_data: base64Data, ext })
      }));
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${resp.status}`);
      }
      const result = await resp.json();
      const newImages = [...solutionImagesRef.current, result.filename];
      setSolutionImages(newImages);
      solutionImagesRef.current = newImages;
      saveSolution(solutionTextRef.current, newImages);
    } catch (e) {
      console.error('upload solution image failed', e);
      setDetailError('解答图片上传失败 ' + (e.message || '未知错误'));
    }
  }

  async function deleteSolutionImage(filename) {
    try {
      const filePath = getSolutionFullPath(filename);
      const resp = await fetch(`/api/solution-image?path=${encodeURIComponent(filePath)}`, withStudentHeader({ method: 'DELETE' }));
      if (!resp.ok && resp.status !== 404) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${resp.status}`);
      }
      const newImages = solutionImagesRef.current.filter((f) => f !== filename);
      setSolutionImages(newImages);
      solutionImagesRef.current = newImages;
      saveSolution(solutionTextRef.current, newImages);
      // 如果删除的正是当前预览的图片，关闭预览
      if (previewSolutionImage && getSolutionFullPath(filename) === previewSolutionImage) {
        setPreviewSolutionImage(null);
      }
    } catch (e) {
      console.error('delete solution image failed', e);
      setDetailError('解答图片删除失败 ' + (e.message || '未知错误'));
    }
  }

  function handleSolutionFileSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => uploadSolutionImage(reader.result, file.type.split('/')[1] || 'png');
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  function saveDetailMastery(val) {
    setDetailMastery(val);
    applyDetailDraft({ mastery: val });
  }

  function incrementPractice() {
    const newCount = detailPracticeCount + 1;
    const now = new Date();
    const local = now.getFullYear() + '-' +
      String(now.getMonth() + 1).padStart(2, '0') + '-' +
      String(now.getDate()).padStart(2, '0') + ' ' +
      String(now.getHours()).padStart(2, '0') + ':' +
      String(now.getMinutes()).padStart(2, '0') + ':' +
      String(now.getSeconds()).padStart(2, '0');
    setDetailPracticeCount(newCount);
    applyDetailDraft({ practice_count: newCount, last_practiced_at: local });
  }

  function addDetailTagValue(rawTag) {
    const t = (rawTag != null ? String(rawTag) : detailTagInput).trim();
    if (!t || !detail) return;
    updateDetailTags(deduplicateTags([...(detail.tags || []), t]));
    setDetailTagInput('');
  }

  function removeDetailTag(t) {
    if (!detail) return;
    updateDetailTags((detail.tags || []).filter((x) => x !== t));
  }

  function editDetailTag(oldTag, newTag) {
    if (!detail) return;
    const newTags = deduplicateTags((detail.tags || []).map((t) => (t === oldTag ? newTag : t)));
    updateDetailTags(newTags);
  }

  async function executeTagMerge() {
    const target = tagMgrTarget.trim();
    if (!tagMgrSelected.length || !target || tagMgrBusy) return;
    setTagMgrBusy(true);
    setTagMgrMsg('');
    try {
      const res = await API.mergeTags(tagMgrSubject, tagMgrSelected, target);
      const mergedTarget = res.target_tag || target;
      if (tagMgrSubject === activeSubject) {
        setSelectedTags((prev) => prev.filter((t) => !tagMgrSelected.includes(t)));
      }
      setLibLoaded(false);
      setTagMgrSelected([]);
      setTagMgrTarget('');
      setTagMgrConfirmOpen(false);
      await ensureKnowledgePoints(tagMgrSubject, true);
      setTagMgrMsg(`已合并为「${mergedTarget}」，更新 ${res.updated_count ?? 0} 道题`);
    } catch (e) {
      setTagMgrMsg(`合并失败：${e.message || '未知错误'}`);
    } finally {
      setTagMgrBusy(false);
    }
  }

  // --- Render ---
  return (
    <div className="mnb" data-theme={theme}>
      <style>{CSS}</style>
      <header className="app-topbar">
        <div className="app-topbar-inner">
          <div className="topbar-brand">
            <h1 className="brand-wordmark">错题<span className="hl">本</span></h1>
          </div>
          <nav className="top-nav" aria-label="主导航">
            <button type="button" className={'top-nav-btn' + (tab === 'scan' ? ' active' : '')} onClick={() => setTab('scan')}
              title={analyzing ? 'AI 分析进行中，结果将保留在扫描页，可放心切换其它页面' : '目录扫描与入库'}>
              <FolderOpen size={14} /><span>扫描</span>
              {analyzing && <span className="tab-analyzing-dot" title="AI 分析中" />}
            </button>
            <button type="button" className={'top-nav-btn' + (tab === 'library' ? ' active' : '')} onClick={() => setTab('library')}
              title={analyzing ? 'AI 分析进行中，结果将保留在扫描页，去错题库编辑不会中断分析' : '错题库管理'}>
              <BookOpen size={14} /><span>错题库</span>
              {totalIndexedCount > 0 && <span className="top-nav-count">{totalIndexedCount}</span>}
            </button>
            <button type="button" className={'top-nav-btn' + (tab === 'sets' ? ' active' : '')} onClick={() => {
              setTab('sets');
              if (!practiceSetsLoaded) loadPracticeSets();
            }}
              title="组题与题集训练历史：专题组卷、沉浸式刷题、多轮统计与打印导出">
              <Layers size={14} /><span>题集</span>
              {practiceSets.length > 0 && <span className="top-nav-count">{practiceSets.length}</span>}
            </button>
            <button type="button" className={'top-nav-btn' + (tab === 'homework' ? ' active' : '')} onClick={() => setTab('homework')}
              title="初中老师视角 AI 整卷批改：上传/粘贴多页作业卷、逐题核查步骤、历史趋势分析与错题入库">
              <ClipboardCheck size={14} /><span>改卷</span>
            </button>
            <button type="button" className={'top-nav-btn' + (tab === 'focus' ? ' active' : '')} onClick={() => switchToFocus()}
              title={analyzing ? 'AI 分析进行中，结果将保留在扫描页，切换页面不会中断分析' : '重点练'}>
              <Target size={14} /><span>重点练</span>
            </button>
            <button type="button" className={'top-nav-btn' + (tab === 'timeline' ? ' active' : '')} onClick={() => setTab('timeline')}
              title={analyzing ? 'AI 分析进行中，结果将保留在扫描页，切换页面不会中断分析' : '练习时间线'}>
              <History size={14} /><span>时间线</span>
            </button>
            <button type="button" className={'top-nav-btn' + (tab === 'knowledge' ? ' active' : '')} onClick={() => setTab('knowledge')}
              title="sida-agent 知识库：教材 / 对话 / 导入">
              <Sparkles size={14} /><span>知识库</span>
            </button>
          </nav>
          <div className="header-actions">
            <button
              type="button"
              className={'topbar-icon-btn' + (tab === 'config' ? ' active' : '')}
              onClick={() => setTab('config')}
              title="配置与统计"
              aria-label="配置与统计"
            >
              <Settings size={16} />
            </button>
            <ThemeSwitcher theme={theme} onSelect={selectTheme} />
            {students.length > 0 && (
              <StudentSwitcher students={students} currentStudentId={currentStudentId}
                onSwitch={switchStudent} onManage={() => setTab('config')} />
            )}
          </div>
        </div>
      </header>
      <div className="shell">

        {/* ============ CONFIG TAB ============ */}
        {tab === 'config' && (
          <div className="panel">
            {/* ============ 学生管理 ============ */}
            <div className="config-box">
              <h2 className="config-title">学生管理</h2>
              <p className="config-hint">
                每个学生拥有独立的错题库、重点练与图片目录，数据完全隔离。切换学生在顶部右上角进行。
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
                <input type="text" value={newStudentName}
                  onChange={(e) => setNewStudentName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addStudent(); }}
                  placeholder="新学生姓名" style={{ flex: 1, minWidth: 160, maxWidth: 240 }} />
                <button className="save-btn" style={{ marginTop: 0, padding: '6px 14px', fontSize: 13 }}
                  onClick={addStudent} disabled={studentBusy || !newStudentName.trim()}>
                  <Plus size={14} style={{ marginRight: 4, verticalAlign: -2 }} />添加学生
                </button>
              </div>
              {studentMsg && <div className={'save-msg' + (studentMsg.includes('失败') ? ' error' : '')} style={{ marginTop: 0, marginBottom: 10 }}>{studentMsg}</div>}
              <div className="student-list">
                {students.map((s) => (
                  <div key={s.id} className={'student-row' + (s.id === currentStudentId ? ' current' : '')}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {renamingId === s.id ? (
                        <input type="text" value={renameValue} autoFocus
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => renameStudent(s.id)}
                          onKeyDown={(e) => { if (e.key === 'Enter') renameStudent(s.id); if (e.key === 'Escape') setRenamingId(null); }}
                          style={{ fontSize: 14, fontWeight: 700, width: '100%', maxWidth: 200 }} />
                      ) : (
                        <span style={{ fontSize: 14, fontWeight: s.id === currentStudentId ? 700 : 400 }}>
                          {s.name}
                          {s.id === currentStudentId && <span style={{ fontSize: 11, color: 'var(--accent)', marginLeft: 6 }}>当前</span>}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      {s.id !== currentStudentId && (
                        <button className="mini-btn" title="切换到该学生" onClick={() => switchStudent(s.id)}>切换</button>
                      )}
                      <button className="mini-btn" title="重命名"
                        onClick={() => { setRenamingId(s.id); setRenameValue(s.name); }}>
                        <Edit3 size={13} />
                      </button>
                      <button className="mini-btn danger" title="删除该学生（含其全部错题数据）"
                        disabled={students.length <= 1 || studentBusy}
                        onClick={() => setDeleteStudentTarget(s)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {deleteStudentTarget && (
                <div className="confirm-bar">
                  确认删除「{deleteStudentTarget.name}」？该学生的错题库、重点练与 AI 统计将一并删除，且不可恢复。
                  <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
                    <button className="mini-btn" onClick={() => setDeleteStudentTarget(null)}>取消</button>
                    <button className="mini-btn danger" disabled={studentBusy}
                      onClick={() => removeStudent(deleteStudentTarget.id)}>确认删除</button>
                  </div>
                </div>
              )}
            </div>

            <div className="config-box" style={{ marginTop: 20 }}>
              <h2 className="config-title">基础配置</h2>
              <div className="field" style={{ marginBottom: 14 }}>
                <label className="field-label">图片目录路径</label>
                <input type="text" value={dirInput}
                  onChange={(e) => setDirInput(e.target.value)}
                  placeholder="例如：C:\Users\me\Pictures\错题" />
                <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 3, display: 'block' }}>
                  程序将扫描该目录下所有图片（jpg / png / gif / webp / bmp）
                </span>
              </div>
              <div className="field" style={{ marginBottom: 14 }}>
                <label className="field-label">作业卷目录路径（可选，留空自动使用默认本地隔离目录）</label>
                <input type="text" value={homeworkDirInput}
                  onChange={(e) => setHomeworkDirInput(e.target.value)}
                  placeholder="例如：C:\Users\me\Pictures\作业卷" />
                <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 3, display: 'block' }}>
                  当前实际归档目录：{effectiveHomeworkDir || '默认 server/homework_papers/<学生库名>'}（自动按科目建子目录，与错题扫描目录完全隔离）
                </span>
              </div>
              <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                <div className="field" style={{ flex: 1, minWidth: 200, marginBottom: 0 }}>
                  <label className="field-label">重点练超时阈值（小时）</label>
                  <input type="number" value={focusTimeoutInput}
                    min={1} max={720}
                    onChange={(e) => setFocusTimeoutInput(e.target.value)}
                    placeholder="默认 48（即 2 天）" />
                  <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 3, display: 'block' }}>
                    当前：{focusTimeoutHours} 小时 ≈ {Math.round(focusTimeoutHours / 24 * 10) / 10} 天，超时未练将触发督促提醒
                  </span>
                </div>
                <div className="field" style={{ flex: 1, minWidth: 200, marginBottom: 0 }}>
                  <label className="field-label">重点练每学科上限</label>
                  <input type="number" value={focusMaxPerSubject}
                    min={1} max={50}
                    onChange={(e) => setFocusMaxPerSubject(Number(e.target.value) || 10)}
                    placeholder="默认 10" />
                  <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 3, display: 'block' }}>
                    当前：{focusMaxPerSubject} 道/学科
                  </span>
                </div>
              </div>
              <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
                <label className="field-label">AI 解题禁用知识点（黑名单）</label>
                <textarea rows={4} value={blacklistInput}
                  onChange={(e) => setBlacklistInput(e.target.value)}
                  placeholder={'一行一个，例如：\n韦达定理\n相似三角形\n导数'} />
                <span style={{ fontSize: 11.5, color: 'var(--ink-soft)', marginTop: 3, display: 'block' }}>
                  这些知识点将作为硬性约束注入 AI 解题 Prompt，禁止其用于推导和 tags；学科内置的初中超纲清单始终生效。
                  最多 {BLACKLIST_MAX_ITEMS} 条、每条不超过 {BLACKLIST_MAX_ITEM_CHARS} 字（当前 {blacklistInput.split(/[\n,，;；]+/).filter((s) => s.trim()).length} 条），超限部分会被忽略。
                  建议写标准考点名称（如「积分法」而非「积分」），避免误伤正常考点。
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14 }}>
                <button className="save-btn" style={{ marginTop: 0 }} onClick={saveImageDir} disabled={dirSaving}>
                  {dirSaving ? '保存中…' : '保存配置'}
                </button>
                {dirMsg && <div className={'save-msg' + (dirMsg.includes('失败') ? ' error' : '')} style={{ marginTop: 0 }}>{dirMsg}</div>}
              </div>
              {dirMsg && dirMsg.includes('成功') && (
                <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 6 }}>
                  💡 提示：设置每学科重点练上限后，需切换一次「重点练」标签页即可生效。
                </div>
              )}
            </div>

            {/* ============ 知识库服务（sida-agent）配置 ============ */}
            <div className="config-box" style={{ marginTop: 20 }}>
              <h2 className="config-title">知识库服务（sida-agent）</h2>
              <p className="config-hint" style={{ marginTop: 0 }}>
                错题本「知识库」页通过本服务对接 sida-agent 的 HTTP API（README 3.4）。请确保 sida-agent 已启动：
                <code style={{ marginLeft: 4 }}>uv run python main.py --stage serve --host 127.0.0.1 --port 6173</code>
              </p>
              <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                <div className="field" style={{ flex: 2, minWidth: 220, marginBottom: 0 }}>
                  <label className="field-label">服务地址（Host）</label>
                  <input type="text" value={sidaHostInput}
                    onChange={(e) => setSidaHostInput(e.target.value)}
                    placeholder="例如：127.0.0.1 或 http://192.168.1.10" />
                </div>
                <div className="field" style={{ flex: 1, minWidth: 120, marginBottom: 0 }}>
                  <label className="field-label">端口（Port）</label>
                  <input type="number" value={sidaPortInput}
                    onChange={(e) => setSidaPortInput(e.target.value)}
                    placeholder="默认 6173" />
                </div>
                <div className="field" style={{ flex: 1, minWidth: 150, marginBottom: 0 }}>
                  <label className="field-label">会话列表每批条数</label>
                  <input type="number" min="1" max="200" value={chatPageSizeInput}
                    onChange={(e) => setChatPageSizeInput(e.target.value)}
                    placeholder="默认 20，最大 200" />
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
                <button className="save-btn" style={{ marginTop: 0 }} onClick={saveSidaConfig} disabled={sidaSaving}>
                  {sidaSaving ? '保存中…' : '保存配置'}
                </button>
                <button className="kb-btn" onClick={testSidaConnection} disabled={sidaTesting} style={{ height: 34 }}>
                  {sidaTesting ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />} 测试连接
                </button>
                {sidaMsg && <div className={'save-msg' + (sidaMsg.includes('失败') || sidaMsg.includes('无法') ? ' error' : '')} style={{ marginTop: 0 }}>{sidaMsg}</div>}
              </div>
            </div>

            {/* ============ AI TOKEN 统计 ============ */}
            <div className="config-box" style={{ marginTop: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 className="config-title" style={{ margin: 0 }}>AI Token 统计</h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div className="scope-toggle">
                    <button className={'scope-btn' + (tokenScope === 'student' ? ' active' : '')}
                      onClick={() => { setTokenScope('student'); loadTokenStats('student'); }}>当前学生</button>
                    <button className={'scope-btn' + (tokenScope === 'all' ? ' active' : '')}
                      onClick={() => { setTokenScope('all'); loadTokenStats('all'); }}>全家合计</button>
                  </div>
                  <button className="save-btn" style={{ marginTop: 0, padding: '4px 10px', fontSize: 12 }}
                    onClick={() => loadTokenStats()} disabled={tokenStatsLoading}>
                    {tokenStatsLoading ? '刷新中…' : '刷新'}
                  </button>
                </div>
              </div>
              <p className="config-hint">
                按「图片题目提取」与「解题分析」两类分别统计 token 消耗。历史总量永久累计；每日明细仅保留当前月（{tokenStats?.month || '—'}）。缓存命中来自 API 返回的 cached_tokens（Ollama 端点不上报，恒为 0）。
              </p>

              {tokenStatsError && (
                <div className="save-msg error" style={{ marginTop: 8 }}>{tokenStatsError}</div>
              )}

              {tokenStats && (
                <div style={{ marginTop: 12 }}>
                  {/* 顶部合计 */}
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                    <TokenStatCard label={tokenScope === 'all' ? '全家历史总消耗' : '历史总消耗'} value={tokenStats.grand.history.total}
                      sub={`${(tokenStats.grand.history.calls || 0).toLocaleString()} 次调用 · 输入 ${fmtTokens(tokenStats.grand.history.prompt)} / 输出 ${fmtTokens(tokenStats.grand.history.completion)} · 缓存命中 ${fmtTokens(tokenStats.grand.history.cached)}`} />
                    <TokenStatCard label={`${tokenScope === 'all' ? '全家' : ''}本月合计（${tokenStats.month}）`} value={tokenStats.grand.month.total}
                      sub={`${(tokenStats.grand.month.calls || 0).toLocaleString()} 次调用 · 输入 ${fmtTokens(tokenStats.grand.month.prompt)} / 输出 ${fmtTokens(tokenStats.grand.month.completion)} · 缓存命中 ${fmtTokens(tokenStats.grand.month.cached)}`} />
                  </div>

                  {/* 各学生分项（仅全家合计） */}
                  {tokenScope === 'all' && tokenStats.students && (
                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 6 }}>各学生消耗</div>
                      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                        {tokenStats.students.map((st) => (
                          <TokenStatCard key={st.id} label={st.name}
                            value={st.grand?.history?.total || 0}
                            valueColor={st.id === currentStudentId ? 'var(--accent-2)' : undefined}
                            sub={`本月 ${fmtTokens(st.grand?.month?.total || 0)} · 历史 ${(st.grand?.history?.calls || 0).toLocaleString()} 次调用`} />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 分类卡片 */}
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
                    {TOKEN_CATEGORIES.map((cat) => {
                      const h = tokenStats.categories[cat.key]?.history || {};
                      const m = tokenStats.categories[cat.key]?.month || {};
                      const hitRate = h.prompt ? Math.round((h.cached || 0) / h.prompt * 100) : 0;
                      return (
                        <TokenStatCard key={cat.key}
                          label={cat.label}
                          value={h.total || 0}
                          valueColor={cat.color}
                          sub={`本月 ${fmtTokens(m.total || 0)} · 本月 ${(m.calls || 0).toLocaleString()} 次 · 历史缓存命中 ${fmtTokens(h.cached || 0)}（${hitRate}%）`} />
                      );
                    })}
                  </div>

                  {/* 当月每日消耗柱状图（仅单学生视图） */}
                  {tokenScope === 'student' && (
                    <React.Fragment>
                      <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 6 }}>
                        本月每日消耗
                      </div>
                      <TokenDailyChart daily={tokenStats.daily} />
                    </React.Fragment>
                  )}
                </div>
              )}

              {!tokenStats && !tokenStatsLoading && !tokenStatsError && (
                <div style={{ fontSize: 13, color: 'var(--ink-soft)', marginTop: 8 }}>暂无统计数据</div>
              )}
            </div>

            {/* ============ 知识点标签管理（防重复 / 一键合并） ============ */}
            {(() => {
              const mgrKp = kpCache[tagMgrSubject] || { standard: [], existing: [] };
              const allExisting = mgrKp.existing || [];
              const nonStdCount = allExisting.filter((item) => !item.is_standard).length;
              const baseList = tagMgrFilter === 'non_standard'
                ? allExisting.filter((item) => !item.is_standard)
                : allExisting;
              const itemByName = new Map(baseList.map((item) => [item.name, item]));
              const filteredPairs = filterAndSortTags(
                baseList.map((item) => [item.name, item.count]),
                tagMgrSearch
              );
              const mgrSubjects = Array.from(
                new Set(['数学', '物理', '化学', '英语', '语文', ...(subjects || []).map((s) => s.name)])
              );

              return (
                <div className="config-box" style={{ marginTop: 20 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                    <h2 className="config-title" style={{ margin: 0 }}>知识点标签管理</h2>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {mgrSubjects.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={'filter-pill' + (tagMgrSubject === s ? ' active' : '')}
                          onClick={() => {
                            setTagMgrSubject(s);
                            setTagMgrSelected([]);
                            setTagMgrTarget('');
                            setTagMgrMsg('');
                            setTagMgrConfirmOpen(false);
                          }}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="config-hint">
                    统一查看当前学科下已入库的知识点标签；保存错题时后端会自动按标准考点与已有写法归一化。如发现零星非标准或重复标签，可勾选后一键合并到目标考点（同题自动去重）。
                  </p>

                  <div className="tag-mgr-controls">
                    <div className="scope-toggle">
                      <button
                        type="button"
                        className={'scope-btn' + (tagMgrFilter === 'non_standard' ? ' active' : '')}
                        onClick={() => setTagMgrFilter('non_standard')}
                      >
                        仅看非标准 ({nonStdCount})
                      </button>
                      <button
                        type="button"
                        className={'scope-btn' + (tagMgrFilter === 'all' ? ' active' : '')}
                        onClick={() => setTagMgrFilter('all')}
                      >
                        全部标签 ({allExisting.length})
                      </button>
                    </div>
                    <input
                      type="text"
                      className="tag-mgr-search"
                      placeholder="搜索当前学科标签 / 拼音…"
                      value={tagMgrSearch}
                      onChange={(e) => setTagMgrSearch(e.target.value)}
                    />
                  </div>

                  <div className="tag-mgr-list">
                    {filteredPairs.length === 0 ? (
                      <div className="tag-sidebar-empty" style={{ padding: '14px 6px' }}>
                        {tagMgrFilter === 'non_standard' && nonStdCount === 0
                          ? `「${tagMgrSubject}」当前已全部为标准考点 🎉`
                          : '没有匹配的标签'}
                      </div>
                    ) : (
                      filteredPairs.map((m) => {
                        const info = itemByName.get(m.tag);
                        const checked = tagMgrSelected.includes(m.tag);
                        return (
                          <label
                            key={m.tag}
                            className={'tag-mgr-row' + (checked ? ' checked' : '')}
                            title={m.tag}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setTagMgrConfirmOpen(false);
                                setTagMgrSelected((prev) =>
                                  prev.includes(m.tag)
                                    ? prev.filter((x) => x !== m.tag)
                                    : [...prev, m.tag]
                                );
                              }}
                            />
                            <span className="tag-mgr-name">{m.tag}</span>
                            <span className={'tag-ac-badge ' + (info?.is_standard ? 'std' : 'custom')}>
                              {info?.is_standard ? '标准' : '自定义'}
                            </span>
                            <span className="tag-mgr-count">{m.count} 题</span>
                          </label>
                        );
                      })
                    )}
                  </div>

                  <div className="tag-mgr-merge-bar">
                    <TagAutocompleteInput
                      value={tagMgrTarget}
                      onChange={(v) => {
                        setTagMgrTarget(v);
                        setTagMgrConfirmOpen(false);
                      }}
                      onSelect={(t) => {
                        setTagMgrTarget(t);
                        setTagMgrConfirmOpen(false);
                      }}
                      standardPoints={mgrKp.standard}
                      existingTags={mgrKp.existing}
                      excludeTags={tagMgrSelected}
                      placeholder="选择目标标准考点（支持拼音）或输入统一名称…"
                      allowCreate={true}
                      showAddButton={false}
                      style={{ flex: '1 1 280px' }}
                    />
                    <button
                      type="button"
                      className="save-btn"
                      style={{ marginTop: 0 }}
                      disabled={tagMgrBusy || tagMgrSelected.length === 0 || !tagMgrTarget.trim()}
                      onClick={() => setTagMgrConfirmOpen(true)}
                    >
                      合并所选 ({tagMgrSelected.length})
                    </button>
                    {tagMgrSelected.length > 0 && (
                      <button
                        type="button"
                        className="tag-sidebar-clear"
                        onClick={() => {
                          setTagMgrSelected([]);
                          setTagMgrConfirmOpen(false);
                        }}
                      >
                        清空选择
                      </button>
                    )}
                  </div>

                  {tagMgrConfirmOpen && (
                    <div className="tag-mgr-confirm">
                      <span>
                        确认将所选 <strong>{tagMgrSelected.length}</strong> 个标签（{tagMgrSelected.slice(0, 3).join('、')}{tagMgrSelected.length > 3 ? ' 等' : ''}）
                        合并为 <strong>「{tagMgrTarget.trim()}」</strong>？
                      </span>
                      <button
                        type="button"
                        className="save-btn"
                        style={{ marginTop: 0, padding: '4px 12px', fontSize: 12 }}
                        disabled={tagMgrBusy}
                        onClick={executeTagMerge}
                      >
                        {tagMgrBusy ? '合并中…' : '确认合并'}
                      </button>
                      <button
                        type="button"
                        className="tag-sidebar-clear"
                        disabled={tagMgrBusy}
                        onClick={() => setTagMgrConfirmOpen(false)}
                      >
                        取消
                      </button>
                    </div>
                  )}

                  {tagMgrMsg && (
                    <div className={'save-msg' + (tagMgrMsg.includes('失败') ? ' error' : '')}>
                      {tagMgrMsg}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* ============ SCAN TAB ============ */}
        {tab === 'scan' && (
          <div className="panel">
            <div className="scan-header">
              {imageDir ? (
                <span className="scan-dir">{imageDir}</span>
              ) : (
                <span style={{ color: 'var(--margin)', fontSize: 13 }}>请先在"配置"页面设置图片目录</span>
              )}
              <button className="refresh-btn" onClick={doScan} disabled={scanning || !imageDir || analyzing}
                title={analyzing ? 'AI 分析进行中，刷新扫描会丢弃当前分析结果，请等待完成或先取消' : undefined}>
                {scanning ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                {analyzing && !scanning ? '分析中，暂不可刷新' : scanning ? '扫描中…' : '刷新扫描'}
              </button>
              {scanData && (
                <span className="scan-stats">
                  待索引 {scanData.unindexed_count} 张
                </span>
              )}
            </div>
            {scanError && <div className="error-msg"><AlertCircle size={13} /> {scanError}</div>}

            {/* Analyzing overlay */}
            {analyzingFile && (() => {
              const scanSubj = getScanFileSubject(analyzingFile) || activeSubject || '未分类';
              const scanFileName = analyzingFile.split(/[\\/]/).pop() || analyzingFile;
              const scanKp = kpCache[scanSubj] || { standard: [], existing: [] };
              const summaryModeToggle = (
                <div className="scope-toggle">
                  <button
                    type="button"
                    className={'scope-btn' + (scanSummaryMode === 'preview' ? ' active' : '')}
                    onClick={() => setScanSummaryMode('preview')}
                  >
                    排版预览
                  </button>
                  <button
                    type="button"
                    className={'scope-btn' + (scanSummaryMode === 'edit' ? ' active' : '')}
                    onClick={() => setScanSummaryMode('edit')}
                  >
                    编辑原文
                  </button>
                </div>
              );

              if (!draft) {
                return (
                  <div className="analyze-overlay analyze-pending">
                    <div className="detail-header">
                      <div className="detail-header-main">
                        <span className="detail-subject-badge">{scanSubj}</span>
                        <span className="detail-card-title">
                          {analyzing ? '正在 AI 分析错题…' : '准备分析错题'}
                        </span>
                      </div>
                      <div className="detail-header-meta">
                        <span className="detail-meta-chip analyze-filename" title={scanFileName}>
                          {scanFileName}
                        </span>
                        <button
                          type="button"
                          className="modal-close detail-header-close"
                          onClick={cancelAnalyze}
                          title="返回列表"
                        >
                          <X size={15} />
                        </button>
                      </div>
                    </div>
                    <div className="analyze-pending-body">
                      <div className="detail-img-card">
                        <img
                          src={API.imageUrl(analyzingFile)}
                          alt="分析中"
                          onClick={() => setScanPreviewImage(analyzingFile)}
                          title="点击查看大图（可滚轮缩放）"
                        />
                        <span className="detail-img-zoom-hint">点击查看大图</span>
                      </div>
                      {analysisError && (
                        <div className="error-msg" style={{ marginTop: 0 }}>
                          <AlertCircle size={13} /> {analysisError}
                        </div>
                      )}
                      <div className="analyze-pending-actions">
                        <button
                          type="button"
                          className="analyze-btn"
                          onClick={() => startAnalyze(analyzingFile)}
                          disabled={analyzing}
                        >
                          {analyzing ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
                          {analyzing ? 'AI 分析中…' : 'AI 分析知识点'}
                        </button>
                        {analyzing && (
                          <button
                            type="button"
                            className="analyze-btn secondary"
                            onClick={cancelAnalyze}
                          >
                            取消分析
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  className="analyze-overlay analyze-workspace"
                  style={{ '--detail-left-fr': leftFr, '--detail-right-fr': rightFr }}
                >
                  {/* 顶栏：学科徽标 + 题目标题输入 + 文件名 + 返回关闭 */}
                  <div className="detail-header">
                    <div className="detail-header-main">
                      <span className="detail-subject-badge">{scanSubj}</span>
                      <input
                        type="text"
                        className="detail-title analyze-title-input"
                        value={draft.title}
                        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                        placeholder="输入题目标题，例如：相似三角形与中位线综合题"
                      />
                    </div>
                    <div className="detail-header-meta">
                      <span className="detail-meta-chip analyze-filename" title={scanFileName}>
                        {scanFileName}
                      </span>
                      <button
                        type="button"
                        className="modal-close detail-header-close"
                        onClick={cancelAnalyze}
                        title="返回列表"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  </div>

                  {/* 双栏独立滚动主体 */}
                  <div className="detail-body">
                    <div className="detail-layout" ref={scanLayoutRef}>
                      {/* 左栏：原题图 + 知识点标签（水平流式） + 难度评分 */}
                      <div className="detail-visual">
                        <div className="detail-img-card">
                          <img
                            src={API.imageUrl(analyzingFile)}
                            alt="原题图片"
                            onClick={() => setScanPreviewImage(analyzingFile)}
                            title="点击查看大图（可滚轮缩放）"
                          />
                          <span className="detail-img-zoom-hint">点击查看大图</span>
                        </div>

                        <div className="detail-card detail-tags">
                          <div className="detail-card-head">
                            <span className="detail-card-title">🏷️ 知识点标签</span>
                            <span className="detail-card-meta">
                              {draft.tags.length} 个 · 双击编辑
                            </span>
                          </div>
                          <div className="tag-flow">
                            {draft.tags.map((t) => (
                              <TagPill key={t} tag={t} onDelete={removeTag} onEdit={editTag} />
                            ))}
                            {draft.tags.length === 0 && (
                              <span style={{ fontSize: 12.5, color: 'var(--pencil)' }}>
                                还没有标签，请在下方搜索或添加
                              </span>
                            )}
                          </div>
                          <TagAutocompleteInput
                            value={tagInput}
                            onChange={setTagInput}
                            onSelect={addTagValue}
                            standardPoints={scanKp.standard}
                            existingTags={scanKp.existing}
                            excludeTags={draft.tags}
                            placeholder="搜索标准考点 / 拼音，或输入新标签…"
                          />
                        </div>

                        <div className="detail-card">
                          <div className="analyze-difficulty-row">
                            <span className="detail-card-title">⭐ 难度评分</span>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                              <StarRating
                                value={draft.difficulty}
                                onChange={(v) => setDraft({ ...draft, difficulty: v })}
                              />
                              <span className="analyze-difficulty-val">
                                {draft.difficulty || 3} / 5 星
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div
                        className={'detail-splitter' + (detailSplitDragging ? ' dragging' : '')}
                        role="separator"
                        aria-orientation="vertical"
                        title="拖动调整左右栏宽度，双击恢复默认比例"
                        onPointerDown={(e) => startDetailSplitDrag(scanLayoutRef.current, e)}
                        onDoubleClick={() => setDetailSplitRatio(DEFAULT_SPLIT_RATIO)}
                      />

                      {/* 右栏：AI 解题思路（全量展示/编辑） + 默认折叠的 AI 提取题目内容 */}
                      <div className="detail-content">
                        {scanSummaryMode === 'preview' && (draft.summary || '').trim() ? (
                          <AiSummaryView
                            summary={draft.summary}
                            collapsible={false}
                            showHeader={true}
                            headerRight={summaryModeToggle}
                            resetKey={analyzingFile || ''}
                          />
                        ) : (
                          <div className="ai-sum-card">
                            <div className="ai-sum-head">
                              <div className="ai-sum-head-left">
                                <span className="ai-badge">AI 思路</span>
                              </div>
                              <div className="ai-sum-head-right">{summaryModeToggle}</div>
                            </div>
                            <textarea
                              className="analyze-summary-textarea"
                              rows={10}
                              value={draft.summary}
                              onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
                              placeholder="AI 解题思路，支持按「思路 / 1. 2. 3. / 结论」分段编写或微调"
                            />
                          </div>
                        )}

                        <div className="detail-collapsible-card">
                          <div
                            className="detail-collapsible-head"
                            role="button"
                            tabIndex={0}
                            onClick={() => setScanContentExpanded((v) => !v)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setScanContentExpanded((v) => !v);
                              }
                            }}
                          >
                            <span className="detail-card-title">
                              <ChevronDown
                                size={14}
                                className={'detail-collapsible-chevron' + (scanContentExpanded ? '' : ' collapsed')}
                              />
                              <Sparkles size={13} color="#4a7fd4" />
                              AI 提取题目内容
                              {!scanContentExpanded && (
                                <span className="detail-collapsible-hint">点击展开查看 / 修正 OCR 题干</span>
                              )}
                            </span>
                            {scanContentExpanded && (
                              <div className="scope-toggle" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className={'scope-btn' + (scanContentMode === 'preview' ? ' active' : '')}
                                  onClick={() => setScanContentMode('preview')}
                                >
                                  排版预览
                                </button>
                                <button
                                  type="button"
                                  className={'scope-btn' + (scanContentMode === 'edit' ? ' active' : '')}
                                  onClick={() => setScanContentMode('edit')}
                                >
                                  编辑原文
                                </button>
                              </div>
                            )}
                          </div>
                          {scanContentExpanded && (
                            <div className="detail-collapsible-body">
                              {scanContentMode === 'preview' ? (
                                (draft.content || '').trim() ? (
                                  <div className="detail-ocr-preview">
                                    <AiSummaryMarkdown text={draft.content} />
                                  </div>
                                ) : (
                                  <div style={{ fontSize: 13, color: 'var(--pencil)' }}>
                                    暂无提取内容，可切换到「编辑原文」补充题干
                                  </div>
                                )
                              ) : (
                                <textarea
                                  rows={7}
                                  value={draft.content}
                                  onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                                  placeholder="AI 从图片中提取的题目内容，可手动修正"
                                />
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 底栏：状态提示 + 重新分析 / 取消 / 保存索引 */}
                  <div className="detail-footer">
                    <div className="detail-footer-bar">
                      <div className="detail-footer-status">
                        {analysisError ? (
                          <span className="error-msg" style={{ marginTop: 0 }}>
                            <AlertCircle size={13} /> {analysisError}
                          </span>
                        ) : saveMsg ? (
                          <span
                            className={'save-msg' + (saveMsg.includes('失败') ? ' error' : '')}
                            style={{ marginTop: 0 }}
                          >
                            {saveMsg}
                          </span>
                        ) : (
                          <span className="analyze-footer-hint">
                            核对标题、知识点与解题思路后点击保存入库
                          </span>
                        )}
                      </div>
                      <div className="detail-footer-actions">
                        <button
                          type="button"
                          className="save-btn secondary"
                          onClick={() => startAnalyze(analyzingFile)}
                          disabled={analyzing || saving}
                        >
                          {analyzing ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                          {analyzing ? '分析中…' : '重新分析'}
                        </button>
                        <button
                          type="button"
                          className="save-btn secondary"
                          onClick={cancelAnalyze}
                        >
                          {analyzing ? '取消分析' : '取消'}
                        </button>
                        <button
                          type="button"
                          className="save-btn primary-save"
                          onClick={saveIndex}
                          disabled={saving || analyzing}
                        >
                          {saving ? '保存中…' : '保存索引'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Empty / No scan */}
            {!scanData && !scanning && !analyzingFile && imageDir && (
              <div className="empty"><RefreshCw size={36} /><p>点击"刷新扫描"查看目录中的图片</p></div>
            )}
            {!imageDir && (
              <div className="empty"><FolderOpen size={36} /><p>请先在"配置"页面设置图片存放目录</p></div>
            )}

            {/* 仅显示未索引题目 */}
            {scanData && !analyzingFile && (scanData.subject_order || Object.keys(scanData.by_subject || {})).map((subject) => {
              const group = scanData.by_subject[subject]; if (!group) return null;
              // 该学科下无未索引题目时跳过
              if (!group.unindexed || group.unindexed.length === 0) return null;
              return (
                <div key={subject} style={{ marginBottom: 24 }}>
                  <div className="section-title">{subject || '未分类'} <span className="badge" style={{ marginLeft: 8, fontSize: 11 }}>{(group.unindexed || []).length} 张</span></div>
                  <div className="scan-grid">
                    {group.unindexed.map((img) => (
                      <div key={img.file_path} className="scan-card unindexed"
                        onClick={() => handleScanCardClick(img.file_path)}
                        title="单击开始 AI 分析，双击查看原图">
                        <button className="scan-card-delete-btn"
                          onClick={(e) => { e.stopPropagation(); setScanDeleteTarget(img.file_path); }}
                          title="删除图片">
                          <X size={13} />
                        </button>
                        <div className="thumb">
                          <img src={API.imageUrl(img.file_path)} alt={img.file_name} loading="lazy" />
                        </div>
                        <div className="info">
                          <span className="status new">● 待索引</span>
                          <div style={{ fontSize: 12, marginTop: 2 }}>{img.file_name}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
            {/* 扫描页删除确认弹窗 */}
            {scanDeleteTarget && (
              <div className="modal-overlay" onClick={() => { if (!scanDeleting) setScanDeleteTarget(null); }}>
                <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
                  <button className="modal-close" onClick={() => { if (!scanDeleting) setScanDeleteTarget(null); }}>
                    <X size={16} />
                  </button>
                  <h2 style={{ fontSize: 17, marginBottom: 8 }}>确认删除</h2>
                  <p style={{ fontSize: 13, color: 'var(--ink-soft)', lineHeight: 1.7, marginBottom: 16 }}>
                    将<strong style={{ color: 'var(--margin)' }}>彻底删除</strong>该图片文件，包括：
                  </p>
                  <ul style={{ fontSize: 13, color: 'var(--ink-soft)', lineHeight: 1.8, marginBottom: 16, paddingLeft: 20 }}>
                    <li>原题图片 <code style={{ fontSize: 11, background: 'var(--paper)', padding: '1px 6px', borderRadius: 3 }}>{scanDeleteTarget.split(/[\\/]/).pop()}</code></li>
                    <li>该题关联的解答图片等资源</li>
                  </ul>
                  <p style={{ fontSize: 12, color: 'var(--margin)', fontWeight: 600, marginBottom: 16 }}>
                    ⚠️ 此操作不可恢复
                  </p>
                  <div className="modal-actions" style={{ borderTop: 'none', paddingTop: 0 }}>
                    <button className="save-btn secondary" style={{ marginTop: 0 }}
                      onClick={() => { if (!scanDeleting) setScanDeleteTarget(null); }}
                      disabled={scanDeleting}>
                      取消
                    </button>
                    <button className="save-btn" style={{ marginTop: 0, background: 'var(--margin)', borderColor: 'var(--margin)' }}
                      onClick={deleteScanImage} disabled={scanDeleting}>
                      {scanDeleting ? '删除中…' : '彻底删除'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 扫描页大图预览 */}
            {scanPreviewImage && (
              <ZoomableImagePreview
                src={API.imageUrl(scanPreviewImage)}
                alt="原题预览"
                onClose={() => setScanPreviewImage(null)}
                floating={true}
                initialAlign="left"
              />
            )}
          </div>
        )}

        {/* ============ LIBRARY TAB ============ */}
        {tab === 'library' && (() => {
          return (
            <div className="panel library-panel">
              {!libLoaded ? (
                <div className="empty"><Loader2 size={28} className="spin" /><p>加载中…</p></div>
              ) : subjects.length === 0 ? (
                /* 空状态：整个错题库没有任何已索引的错题 */
                <div className="empty"><BookOpen size={40} /><p>还没有索引任何错题，去"扫描"页面导入吧</p></div>
              ) : (
                <>
                  {/* ---- 学科标题 + 统计 + 学科分类按钮：同一行显示 ---- */}
                  <div className="subject-page-header">
                    <div className="subject-title-block">
                      <h2 className="subject-page-title">{getSubjectLabel()}</h2>
                      <span className="subject-page-stats">
                        共 {allIndexed.length} 题
                        {filtered.length !== allIndexed.length && (
                          <span className="subject-filtered-hint">，当前筛出 {filtered.length} 题</span>
                        )}
                      </span>
                    </div>
                    {/* 学科主标签行 */}
                    <div className="subject-tab-bar">
                      {subjects.map((s) => (
                        <button key={s.name}
                          className={'filter-pill' + (activeSubject === s.name ? ' active' : '')}
                          onClick={() => switchSubject(s.name)}>
                          {s.name}<span className="count-badge">{s.total_count}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 左右布局：左侧知识点侧栏 + 右侧主区 */}
                  <div className="library-layout">
                    {/* 左侧知识点侧栏 */}
                    <div className="tag-sidebar">
                      <div className="tag-sidebar-header">
                        <span className="tag-sidebar-title">
                          知识点
                          {selectedTags.length > 0 && (
                            <span className="tag-sidebar-sel-count">({selectedTags.length})</span>
                          )}
                        </span>
                        {selectedTags.length > 0 && (
                          <button type="button" className="tag-sidebar-clear" onClick={clearSelectedTags}>
                            清除 ×
                          </button>
                        )}
                      </div>
                      {selectedTags.length >= 2 && (
                        <div className="tag-mode-bar">
                          <span className="tag-mode-label">筛选关系</span>
                          <div className="tag-mode-group" role="group" aria-label="知识点筛选关系">
                            <button
                              type="button"
                              className={'tag-mode-btn' + (tagMatchMode === 'and' ? ' active' : '')}
                              onClick={() => setTagMatchMode('and')}
                              title="同时包含全部已选知识点（AND）"
                            >
                              同时包含
                            </button>
                            <button
                              type="button"
                              className={'tag-mode-btn' + (tagMatchMode === 'or' ? ' active' : '')}
                              onClick={() => setTagMatchMode('or')}
                              title="包含任意一个已选知识点（OR）"
                            >
                              包含任一
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="tag-sidebar-search">
                        <Search size={13} className="tag-sidebar-search-icon" />
                        <input
                          ref={tagSearchInputRef}
                          type="text"
                          placeholder="搜索知识点 / 拼音…"
                          value={tagQuery}
                          onChange={(e) => setTagQuery(e.target.value)}
                          onKeyDown={handleTagSearchKeyDown}
                          aria-label="搜索知识点"
                        />
                        {tagQuery && (
                          <button
                            type="button"
                            className="tag-sidebar-search-clear"
                            onClick={() => {
                              setTagQuery('');
                              tagSearchInputRef.current?.focus();
                            }}
                            title="清空搜索"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                      {hasTagQuery && (
                        <div className="tag-sidebar-match-bar">
                          <span className="tag-sidebar-match-info">
                            匹配 {matchedTags.length} / {allTags.length}
                          </span>
                          {matchedTags.length > 0 && (
                            <button
                              type="button"
                              className={'tag-sidebar-select-all' + (isAllMatchedSelected ? ' active' : '')}
                              onClick={selectAllMatchedTags}
                              title={isAllMatchedSelected ? '取消选中全部匹配知识点' : '用全部匹配知识点替换当前已选（多项自动设为包含任一）'}
                            >
                              {isAllMatchedSelected ? '取消全选' : '全选匹配'}
                            </button>
                          )}
                        </div>
                      )}
                      <div className="tag-sidebar-list">
                        {allTags.length === 0 && selectedTags.length === 0 ? (
                          <div className="tag-sidebar-empty">暂无知识点标签</div>
                        ) : (
                          <>
                            {pinnedSelectedItems.map((item) => renderSidebarTagButton(item, true))}
                            {pinnedSelectedItems.length > 0 &&
                              (unselectedMatchedItems.length > 0 || (hasTagQuery && matchedTags.length === 0)) && (
                                <div className="tag-sidebar-divider" aria-hidden="true" />
                              )}
                            {unselectedMatchedItems.map((item) => renderSidebarTagButton(item, false))}
                            {hasTagQuery && matchedTags.length === 0 && (
                              <div className="tag-sidebar-empty">
                                <span>未找到匹配「{tagQuery.trim()}」的知识点</span>
                                <button
                                  type="button"
                                  className="tag-sidebar-reset-search"
                                  onClick={() => {
                                    setTagQuery('');
                                    tagSearchInputRef.current?.focus();
                                  }}
                                >
                                  清空搜索
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {/* 右侧主区 */}
                    <div className={'library-main' + ((pickMode || draftBasket.length > 0) ? ' has-pick-dock' : '')}>
                      {/* 搜索和筛选工具栏 */}
                      <div className="library-toolbar">
                        <div className="search-box">
                          <Search size={15} color="#57648A" />
                          <input type="text" placeholder="搜索标题、内容或标签" value={query}
                            onChange={(e) => setQuery(e.target.value)} />
                        </div>
                        <button className="similar-open-btn" onClick={() => openSimilarFinder(null)}
                          title="拿一道题来，在错题库中查找相同 / 变体 / 类似的题目（本地快筛，可勾选 AI 智能判断）">
                          🔍 找相似题
                        </button>
                        <button
                          type="button"
                          className={'pick-mode-btn' + (pickMode ? ' active' : '')}
                          onClick={() => {
                            setPickMode((v) => !v);
                            if (!practiceSetsLoaded) loadPracticeSets();
                          }}
                          title={pickMode ? '退出组题模式' : '开启组题模式，点选错题加入题集篮'}
                        >
                          <ListChecks size={14} /> {pickMode ? `退出组题 (${draftBasket.length})` : '进入组题'}
                        </button>
                        {pickMode && draftBasket.length > 0 && (
                          <button
                            type="button"
                            className="btn-primary ps-btn-sm"
                            onClick={() => {
                              setCreateSetName(buildDefaultSetName(activeSubject, { sourceType: 'manual' }));
                              setCreateSetDesc('');
                              setCreateSetOpen(true);
                            }}
                          >
                            <Check size={14} /> 确认完成 · 新建题集 ({draftBasket.length})
                          </button>
                        )}
                        <button
                          type="button"
                          className="smart-pick-btn"
                          onClick={() => {
                            setSmartPickSubject(activeSubject);
                            setSmartPickOpen(true);
                          }}
                          title="按掌握度、知识点、难度和久未练规则一键智能抽取题集"
                        >
                          <Wand2 size={14} /> 智能快组
                        </button>
                        {pickMode && filtered.length > 0 && (
                          <button
                            type="button"
                            className="date-section-pick-btn"
                            style={{ marginLeft: 0 }}
                            onClick={() => {
                              const allPaths = filtered.map((p) => p.file_path);
                              updateDraftBasket((prev) => addDraftItems(prev, allPaths));
                            }}
                          >
                            全选筛选 ({filtered.length})
                          </button>
                        )}
                        <label className="date-filter-check">
                          <input type="checkbox" checked={dateFilterEnabled}
                            onChange={(e) => setDateFilterEnabled(e.target.checked)} />
                          按添加时间筛选
                        </label>
                        <input type="date" className="date-input" value={startDate}
                          onChange={(e) => setStartDate(e.target.value)}
                          disabled={!dateFilterEnabled} title="开始日期" />
                        <span className="date-sep">—</span>
                        <input type="date" className="date-input" value={endDate}
                          onChange={(e) => setEndDate(e.target.value)}
                          disabled={!dateFilterEnabled} title="结束日期" />
                        <select className="mastery-select" value={masteryFilter}
                          onChange={(e) => setMasteryFilter(e.target.value)} title="按掌握程度筛选">
                          <option value="">全部掌握程度</option>
                          <option value="mastered">已掌握</option>
                          <option value="unfamiliar">待攻克</option>
                          <option value="practice">勤复习</option>
                        </select>
                        <select className="view-type-select" value={dateViewType}
                          onChange={(e) => setDateViewType(e.target.value)} title="日期视图类型">
                          <option value="week">📅 按周</option>
                          <option value="day">📅 按日</option>
                          <option value="month">📅 按月</option>
                        </select>
                        {(query || selectedTags.length > 0 || tagQuery || dateFilterEnabled || masteryFilter) && (
                          <button className="clear-filter-btn" onClick={clearAllFilters}>清空筛选</button>
                        )}
                        {dateFilterEnabled && startDate && endDate && startDate > endDate && (
                          <span className="date-error">开始日期不能大于结束日期</span>
                        )}
                      </div>

                      {/* 按日期视图分组的题目 */}
                      {allIndexed.length === 0 ? (
                        <div className="empty"><BookOpen size={36} /><p>该学科暂无已索引的错题</p></div>
                      ) : filtered.length === 0 ? (
                        <div className="empty"><Search size={32} /><p>没有匹配的题目，试试调整筛选条件</p></div>
                      ) : (
                        groupedFiltered.map((group) => {
                          const groupPaths = group.items.map((x) => x.file_path);
                          const allGroupSelected =
                            pickMode &&
                            groupPaths.length > 0 &&
                            groupPaths.every((gp) => draftBasket.includes(gp));
                          return (
                            <div key={group.key} className="date-section">
                              <div className="date-section-header">
                                <span className="date-section-label">{group.label}</span>
                                <span className="date-section-count">{group.items.length} 题</span>
                                {pickMode && (
                                  <button
                                    type="button"
                                    className="date-section-pick-btn"
                                    onClick={() =>
                                      updateDraftBasket((prev) =>
                                        allGroupSelected
                                          ? removeDraftItems(prev, groupPaths)
                                          : addDraftItems(prev, groupPaths)
                                      )
                                    }
                                  >
                                    {allGroupSelected ? '取消本组' : '全选本组'}
                                  </button>
                                )}
                              </div>
                              <div className="grid">
                                {group.items.map((p) => (
                                  <ProblemCard
                                    key={p.file_path}
                                    problem={p}
                                    imageUrl={API.imageUrl(p.file_path)}
                                    onClick={() => openDetail(p)}
                                    onImageDoubleClick={() => openDetail(p)}
                                    selectable={pickMode}
                                    selectedIndex={pickMode ? draftBasket.indexOf(p.file_path) + 1 : 0}
                                    onToggleSelect={(fp) => updateDraftBasket((prev) => toggleDraftItem(prev, fp))}
                                    onPreviewDetail={() => openDetail(p)}
                                  />
                                ))}
                              </div>
                            </div>
                          );
                        })
                      )}

                      {/* 底部悬浮组题篮 */}
                      {(pickMode || draftBasket.length > 0) && (() => {
                        const problemMap = new Map(allIndexed.map((x) => [x.file_path, x]));
                        const sameSubjectSets = practiceSets.filter((s) => s.subject === activeSubject);
                        return (
                          <div className="pick-basket-dock">
                            <div className="pick-basket-bar">
                              <div className="pick-basket-summary">
                                <span>
                                  <strong>{activeSubject}</strong> 组题篮：已选 <strong>{draftBasket.length}</strong> 题
                                </span>
                                {draftBasket.length > 0 && (
                                  <span className="pick-basket-thumbs">
                                    {draftBasket.slice(0, 5).map((fp) => (
                                      <img key={fp} src={API.imageUrl(fp)} alt="" />
                                    ))}
                                  </span>
                                )}
                                {draftBasket.length > 0 && (
                                  <button
                                    type="button"
                                    className="btn-ghost ps-btn-xs"
                                    onClick={() => setBasketExpanded((v) => !v)}
                                  >
                                    {basketExpanded ? '收起清单 ▾' : '调整顺序 ▴'}
                                  </button>
                                )}
                              </div>
                              <div className="pick-basket-actions">
                                {sameSubjectSets.length > 0 && draftBasket.length > 0 && (
                                  <>
                                    <select
                                      className="pick-basket-append-select"
                                      value={appendTargetSetId}
                                      onChange={(e) => setAppendTargetSetId(e.target.value)}
                                      aria-label="选择要追加的已有题集"
                                    >
                                      <option value="">追加到已有题集…</option>
                                      {sameSubjectSets.map((s) => (
                                        <option key={s.id} value={String(s.id)}>
                                          {s.name}（{s.item_count}题）
                                        </option>
                                      ))}
                                    </select>
                                    {appendTargetSetId && (
                                      <button
                                        type="button"
                                        className="btn-ghost ps-btn-sm"
                                        onClick={() => handleAppendBasketToSet(appendTargetSetId)}
                                      >
                                        确认追加
                                      </button>
                                    )}
                                  </>
                                )}
                                {draftBasket.length > 0 && (
                                  <button
                                    type="button"
                                    className="btn-ghost ps-btn-sm"
                                    onClick={() => {
                                      updateDraftBasket([]);
                                      setBasketExpanded(false);
                                    }}
                                  >
                                    清空
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn-primary ps-btn-sm"
                                  disabled={draftBasket.length === 0}
                                  onClick={() => {
                                    setCreateSetName(buildDefaultSetName(activeSubject, { sourceType: 'manual' }));
                                    setCreateSetDesc('');
                                    setCreateSetOpen(true);
                                  }}
                                >
                                  <Plus size={14} /> 新建题集 ({draftBasket.length})
                                </button>
                              </div>
                            </div>

                            {basketExpanded && draftBasket.length > 0 && (
                              <div className="pick-basket-drawer">
                                {draftBasket.map((fp, idx) => {
                                  const item = problemMap.get(fp);
                                  return (
                                    <div key={fp} className="pick-basket-row">
                                      <span className="ps-item-num">#{idx + 1}</span>
                                      <img src={API.imageUrl(fp)} alt="" />
                                      <span className="pick-basket-row-title">
                                        {item?.title || fp}
                                      </span>
                                      <button
                                        type="button"
                                        className="ps-icon-btn"
                                        disabled={idx === 0}
                                        onClick={() => updateDraftBasket((prev) => moveDraftItem(prev, idx, idx - 1))}
                                        title="上移"
                                      >
                                        <ArrowUp size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        className="ps-icon-btn"
                                        disabled={idx === draftBasket.length - 1}
                                        onClick={() => updateDraftBasket((prev) => moveDraftItem(prev, idx, idx + 1))}
                                        title="下移"
                                      >
                                        <ArrowDown size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        className="ps-icon-btn danger"
                                        onClick={() => updateDraftBasket((prev) => removeDraftItems(prev, [fp]))}
                                        title="移出组题篮"
                                      >
                                        <X size={13} />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </>
              )}
            </div>
          );
        })()}

        {/* ============ PRACTICE SETS TAB ============ */}
        {tab === 'sets' && (
          <PracticeSetsTab
            API={API}
            sets={practiceSets}
            setsLoading={practiceSetsLoading}
            onReloadSets={loadPracticeSets}
            activeSetId={activePracticeSetId}
            onSelectSetId={setActivePracticeSetId}
            autoStartSetId={autoStartPracticeSetId}
            onClearAutoStart={() => setAutoStartPracticeSetId(null)}
            subjects={subjects.map((s) => (typeof s === 'string' ? s : s?.name)).filter(Boolean)}
            studentName={(students.find((s) => s.id === currentStudentId) || {}).name || ''}
            imageUrl={API.imageUrl}
            AiSummaryView={AiSummaryView}
            onGoPickInLibrary={handleGoPickInLibrary}
            onOpenSmartPick={(subj) => {
              setSmartPickSubject(subj || activeSubject || '数学');
              setSmartPickOpen(true);
            }}
            onOpenDetail={(problem, orderedList) => {
              practiceSetDetailListRef.current = orderedList || [];
              openDetail(problem, 'practice_set');
            }}
            onOpenPreviewImage={(url, title) => {
              // 从 url 中还原 path，复用透明靠左悬浮预览
              try {
                const u = new URL(url, window.location.origin);
                const fp = u.searchParams.get('path');
                if (fp) setPreviewSolutionImage(fp);
              } catch {
                // ignore
              }
            }}
            onProblemUpdated={handleProblemUpdatedFromSet}
            AgentAPI={AgentAPI}
            readSSEStream={readSSEStream}
            KbMsgNode={KbMsgNode}
          />
        )}

        {/* ============ HOMEWORK GRADING TAB ============ */}
        {tab === 'homework' && (
          <HomeworkGradingTab
            key={`hw-${currentStudentId || 'default'}`}
            API={API}
            subjects={subjects.map((s) => (typeof s === 'string' ? s : s?.name)).filter(Boolean)}
            activeSubject={activeSubject}
            effectiveHomeworkDir={effectiveHomeworkDir}
            imageDir={imageDir}
            AiSummaryMarkdown={AiSummaryMarkdown}
            onOpenPreviewImage={(url, alt, urls, idx) => {
              setHwPreview({
                urls: Array.isArray(urls) && urls.length > 0 ? urls : [url],
                index: Math.max(0, Number(idx) || 0),
                alt: alt || '作业卷原图',
              });
            }}
            onGoConfig={() => setTab('config')}
            onMistakeImported={(subj) => {
              loadLibrary({ subject: subj || activeSubject });
            }}
          />
        )}

        {/* ============ FOCUS PRACTICE TAB ============ */}
        {tab === 'focus' && (() => {
          return (
            <div className="panel">
              <div className="focus-page">
                <div className="focus-page-header">
                  <div>
                    <h2 className="focus-page-title">📌 重点练</h2>
                    <p className="focus-page-desc">
                      从错题库中标记需要重点练习的题目，集中攻克薄弱环节。
                      <br />每学科最多同时标记 <strong>{focusMaxPerSubject}</strong> 道题为重点练。
                      {focusTimeoutCfg > 0 && (
                        <span> 超 {focusTimeoutCfg} 小时（{Math.round(focusTimeoutCfg / 24 * 10) / 10} 天）未练即触发督促。</span>
                      )}
                    </p>
                  </div>
                  <div className="focus-count-badge">
                    <span className="focus-count-num">{focusCount}</span>
                    <span className="focus-count-unit">道</span>
                  </div>
                </div>

                {/* 督促提醒横幅已删除 */}

                {!focusLoaded ? (
                  <div className="empty"><Loader2 size={28} className="spin" /><p>加载中…</p></div>
                ) : focusError ? (
                  <div className="empty"><AlertCircle size={32} /><p>{focusError}</p></div>
                ) : focusItems.length === 0 ? (
                  <div className="empty"><BookOpen size={40} /><p>还没有重点练题目</p>
                    <p style={{ fontSize: 13, color: 'var(--ink-soft)' }}>在错题库中打开任意错题，点击「设为重点练」即可加入</p>
                  </div>
                ) : (() => {
                  // 按学科分组
                  const groups = {};
                  focusItems.forEach(p => {
                    const subj = p.subject || '未分类';
                    if (!groups[subj]) groups[subj] = [];
                    groups[subj].push(p);
                  });
                  const subjectOrder = ['数学', '物理', '化学', '英语', '语文'];
                  const sortedKeys = Object.keys(groups).sort((a, b) => {
                    const ia = subjectOrder.indexOf(a);
                    const ib = subjectOrder.indexOf(b);
                    if (ia !== -1 && ib !== -1) return ia - ib;
                    if (ia !== -1) return -1;
                    if (ib !== -1) return 1;
                    return a.localeCompare(b, 'zh');
                  });
                  return sortedKeys.map(subj => (
                    <div key={subj} className="focus-subject-section">
                      <div className="focus-subject-header">
                        <span className="focus-subject-label">{subj}</span>
                        <span className="focus-subject-count">{groups[subj].length} 题</span>
                      </div>
                      <div className="grid">
                        {groups[subj].map((p) => (
                          <ProblemCard key={p.file_path} problem={p}
                            imageUrl={API.imageUrl(p.file_path)}
                            onClick={() => openDetail(p, 'focus')}
                            showOverdue={true}
                            reminder={focusReminders[p.file_path]}
                            reminderLoading={focusRemindersLoading} />
                        ))}
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </div>
          );
        })()}

        {/* ============ TIMELINE TAB ============ */}
        {tab === 'timeline' && (
          <div className="panel">
            {!timelineLoaded ? (
              <div className="empty"><Loader2 size={28} className="spin" /><p>加载中…</p></div>
            ) : timelineDays.length === 0 ? (
              <div className="empty"><History size={40} /><p>时间线为空</p>
                <p style={{ fontSize: 13, color: 'var(--ink-soft)' }}>
                  编辑错题的解答后，编辑记录会按时间出现在这里
                </p>
              </div>
            ) : (
              <div className="timeline-page">
                {timelineDays.map((day) => (
                  <div key={day.date} className="timeline-day">
                    <div className="timeline-day-header">
                      <div className="timeline-day-dot" />
                      <span className="timeline-day-date">{day.date}</span>
                      <span className="timeline-day-weekday">{day.weekday}</span>
                      <span className="timeline-day-count">{day.count}<span className="count-unit">题</span></span>
                    </div>
                    <div className="timeline-day-items">
                      {day.items.map((p) => (
                        <ProblemCard key={p.file_path} problem={p}
                          imageUrl={API.imageUrl(p.file_path)}
                          onClick={() => openDetail(p, 'timeline')}
                          extraFooter={
                            <div className="timeline-card-footer">
                              <span>✏️ 编辑 {p.edit_count} 次</span>
                              {p.last_time_display && <span>· {p.last_time_display}</span>}
                            </div>
                          } />
                      ))}
                    </div>
                  </div>
                ))}
                {/* Sentinel for infinite scroll */}
                <div ref={timelineSentinelRef} className="timeline-sentinel">
                  {timelineLoading && (
                    <div className="timeline-loading"><Loader2 size={18} className="spin" /> 加载更多…</div>
                  )}
                  {!timelineHasMore && timelineDays.length > 0 && (
                    <div className="timeline-end">已加载全部时间线</div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ============ KNOWLEDGE BASE TAB ============ */}
        {/* 常驻挂载、切页仅隐藏：条件渲染会在切走时卸载组件，丢失对话消息 /
            当前会话 / 正在流式生成的回答；隐藏保留则回来即恢复原对话 */}
        <div style={{ display: tab === 'knowledge' ? undefined : 'none' }}>
          <KnowledgeBaseTab active={tab === 'knowledge'} />
        </div>
      </div>

      {/* ============ DETAIL MODAL ============ */}
      {detail && (
        <div
          className="modal-overlay"
          onClick={() => {
            if (justResizedRef.current) return;
            closeDetailModal();
          }}
        >
          <div
            className="modal-container"
            style={viewportSize.w >= 1100 ? {
              transform: `translate3d(${effectiveDetailOffset.x}px, ${effectiveDetailOffset.y}px, 0)`,
            } : undefined}
          >
            {/* 翻页箭头 - 未全屏且两侧空间足够时放在 modal 外部；否则自动收敛到顶栏 */}
            {!useInlineNav && (
              <>
                <button className="detail-nav-btn left" onClick={(e) => { e.stopPropagation(); goToPrevProblem(); }} disabled={!hasPrev} title="上一题 ←">
                  <ChevronLeft size={20} />
                </button>
                <button className="detail-nav-btn right" onClick={(e) => { e.stopPropagation(); goToNextProblem(); }} disabled={!hasNext} title="下一题 →">
                  <ChevronRight size={20} />
                </button>
              </>
            )}

            <div
              className={
                'modal detail-modal' +
                (detailMaximized ? ' maximized' : '') +
                (detailMoving ? ' moving' : '') +
                (detailResizing || detailSplitDragging || detailMoving ? ' resizing' : '')
              }
              role="dialog"
              aria-modal="true"
              aria-label="错题详情"
              onClick={(e) => e.stopPropagation()}
              style={viewportSize.w >= 1100 ? {
                width: `${effectiveDetailSize.width}px`,
                height: `${effectiveDetailSize.height}px`,
                '--detail-left-fr': leftFr,
                '--detail-right-fr': rightFr,
                '--detail-img-min-h': `${detailMetrics.imgCardMinHeight}px`,
                '--detail-img-max-h': `${detailMetrics.imgMaxHeight}px`,
                '--detail-solution-min-h': `${detailMetrics.solutionMinHeight}px`,
                '--detail-ocr-max-h': `${detailMetrics.ocrPreviewMaxHeight}px`,
              } : undefined}
            >
              {/* 1. 固定顶栏：按住空白处拖动移动，双击最大化/还原 */}
              <div
                className="detail-header"
                onPointerDown={startDetailMove}
                onDoubleClick={handleDetailHeaderDoubleClick}
                title={detailMaximized ? undefined : '按住空白处拖动移动弹窗，双击最大化'}
              >
                <div className="detail-header-main">
                  {(detail.subject || activeSubject) && (
                    <span className="detail-subject-badge">{detail.subject || activeSubject}</span>
                  )}
                  {editingTitle ? (
                    <input
                      type="text"
                      className="detail-title"
                      value={editTitleValue}
                      onChange={(e) => setEditTitleValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveDetailTitle();
                        if (e.key === 'Escape') { setEditTitleValue(detail.title || ''); setEditingTitle(false); }
                      }}
                      onBlur={saveDetailTitle}
                      autoFocus
                    />
                  ) : (
                    <h2
                      className="detail-title"
                      onClick={() => { setEditingTitle(true); setEditTitleValue(detail.title || ''); }}
                      style={{ cursor: 'pointer' }}
                      title="点击编辑标题"
                    >
                      {detail.title || '未命名题目'} <Edit3 size={13} style={{ opacity: 0.45, verticalAlign: 'middle' }} />
                    </h2>
                  )}
                </div>
                <div className="detail-header-meta">
                  {detailPositionText && (
                    useInlineNav ? (
                      <div className="detail-inline-nav">
                        <button
                          type="button"
                          className="detail-inline-nav-btn"
                          onClick={goToPrevProblem}
                          disabled={!hasPrev}
                          title="上一题 ←"
                          aria-label="上一题"
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <span className="detail-meta-chip">{detailPositionText}</span>
                        <button
                          type="button"
                          className="detail-inline-nav-btn"
                          onClick={goToNextProblem}
                          disabled={!hasNext}
                          title="下一题 →"
                          aria-label="下一题"
                        >
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    ) : (
                      <span className="detail-meta-chip">{detailPositionText}</span>
                    )
                  )}
                  {detail.created_at && (
                    <span className="detail-meta-chip" title="添加时间">
                      添加于 {formatTime(detail.created_at)}
                    </span>
                  )}
                  {detail.last_practiced_at && (
                    <span className="detail-meta-chip" title="最近练习时间">
                      最近练习 {formatTime(detail.last_practiced_at)}
                    </span>
                  )}
                  <button
                    type="button"
                    className={'detail-header-kb-btn' + (detailKbOpen ? ' active' : '')}
                    onClick={(e) => {
                      e.stopPropagation();
                      setDetailKbOpen((v) => !v);
                    }}
                    title="打开独立悬浮知识库对话窗（可拖动缩放，不遮挡 AI 解题步骤）"
                  >
                    <Sparkles size={13} /> 问知识库
                    {detailKbBoundCount > 0 && (
                      <span className="detail-right-tab-badge">{detailKbBoundCount}</span>
                    )}
                  </button>
                  {isCustomDetailLayout && (
                    <button
                      type="button"
                      className="detail-header-tool-btn"
                      onClick={resetDetailLayout}
                      title="恢复默认弹窗大小与左右比例"
                      aria-label="恢复默认弹窗大小"
                    >
                      <RotateCcw size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="detail-header-tool-btn"
                    onClick={toggleDetailMaximize}
                    title={detailMaximized ? '还原弹窗大小（也可双击顶栏）' : '最大化弹窗（也可双击顶栏）'}
                    aria-label={detailMaximized ? '还原弹窗大小' : '最大化弹窗'}
                  >
                    {detailMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  </button>
                  <button
                    type="button"
                    className="modal-close detail-header-close"
                    onClick={closeDetailModal}
                    aria-label="关闭"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* 2. 中间双栏独立滚动区 */}
              <div className="detail-body">
                <div className="detail-layout" ref={detailLayoutRef}>
                  {/* 左栏：高清原题图 + 流式知识点标签 + 掌握/难度/练习 */}
                  <div className="detail-visual">
                    <div className="detail-img-card">
                      <img
                        src={API.imageUrl(detail.file_path)}
                        alt={detail.title}
                        onDoubleClick={() => setPreviewSolutionImage(detail.file_path)}
                        style={{ cursor: 'zoom-in' }}
                        title="双击查看大图（滚轮缩放）"
                      />
                      <span className="detail-img-zoom-hint">双击查看大图</span>
                    </div>

                    <div className="detail-card detail-tags">
                      <div className="detail-card-head">
                        <span className="detail-card-title">🏷️ 知识点标签</span>
                        <span className="detail-card-meta">{(detail.tags || []).length} 个</span>
                      </div>
                      <div className="tag-flow">
                        {(detail.tags || []).map((t) => (
                          <TagPill
                            key={t}
                            tag={t}
                            onDelete={removeDetailTag}
                            onEdit={editDetailTag}
                            onAskKb={(tag) => {
                              setDetailKbOpen(true);
                              setDetailKbPendingAsk({
                                id: `${Date.now()}-${Math.random()}`,
                                question: buildTagAskPrompt(tag, detail.subject || activeSubject),
                              });
                            }}
                          />
                        ))}
                        {(detail.tags || []).length === 0 && (
                          <span style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>还没有标签</span>
                        )}
                      </div>
                      {(() => {
                        const detailSubj = detail.subject || activeSubject;
                        const detailKp = kpCache[detailSubj] || { standard: [], existing: [] };
                        return (
                          <TagAutocompleteInput
                            value={detailTagInput}
                            onChange={setDetailTagInput}
                            onSelect={addDetailTagValue}
                            standardPoints={detailKp.standard}
                            existingTags={detailKp.existing}
                            excludeTags={detail.tags || []}
                            placeholder="搜索标准考点 / 拼音，或输入新标签…"
                          />
                        );
                      })()}
                    </div>

                    <div className="detail-card">
                      <div className="detail-card-head">
                        <span className="detail-card-title">🎯 掌握与练习</span>
                      </div>
                      <div className="detail-status-row">
                        <span className="detail-status-label">掌握程度</span>
                        <div className="mastery-group">
                          {['mastered', 'unfamiliar', 'practice'].map((val) => (
                            <label key={val} className={'mastery-option' + (detailMastery === val ? ' active' : '')}>
                              <input
                                type="radio"
                                name="mastery"
                                value={val}
                                checked={detailMastery === val}
                                onChange={() => saveDetailMastery(val)}
                              />
                              <span
                                className="mastery-light"
                                style={{ width: 10, height: 10, background: MASTERY_META[val].color }}
                              />
                              <span>{MASTERY_META[val].label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                      <div className="detail-status-split">
                        <div className="detail-status-metric">
                          <span className="detail-status-label">难度</span>
                          <StarRating value={detailDifficulty} onChange={setDetailDifficulty} />
                        </div>
                        <div className="detail-status-metric">
                          <span className="detail-status-label">练习次数</span>
                          <span className="practice-count">{detailPracticeCount}</span>
                          <button type="button" className="practice-btn" onClick={incrementPractice} title="练习 +1">
                            +1
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div
                    className={'detail-splitter' + (detailSplitDragging ? ' dragging' : '')}
                    role="separator"
                    aria-orientation="vertical"
                    title="拖动调整左右栏宽度，双击恢复默认比例"
                    onPointerDown={(e) => startDetailSplitDrag(detailLayoutRef.current, e)}
                    onDoubleClick={() => setDetailSplitRatio(DEFAULT_SPLIT_RATIO)}
                  />

                  {/* 右栏：纯净展示 AI 思路 + 我的解答 + 默认折叠的 AI 题干提取（支持划词即问知识库） */}
                  <div
                    className="detail-content"
                    onScroll={() => { if (aiSelAsk) setAiSelAsk(null); }}
                  >
                    <div
                      ref={aiSelBoxRef}
                      onMouseUp={() => {
                        if (typeof window === 'undefined') return;
                        const sel = window.getSelection();
                        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
                          setAiSelAsk(null);
                          return;
                        }
                        const text = String(sel.toString() || '').trim();
                        if (text.length < 2 || text.length > 180) {
                          setAiSelAsk(null);
                          return;
                        }
                        const box = aiSelBoxRef.current;
                        if (box && sel.anchorNode && !box.contains(sel.anchorNode)) {
                          setAiSelAsk(null);
                          return;
                        }
                        const rect = sel.getRangeAt(0).getBoundingClientRect();
                        if (!rect || (rect.width === 0 && rect.height === 0)) {
                          setAiSelAsk(null);
                          return;
                        }
                        setAiSelAsk({
                          text,
                          x: Math.max(80, Math.min(window.innerWidth - 80, rect.left + rect.width / 2)),
                          y: Math.max(48, rect.top - 10),
                        });
                      }}
                    >
                    {detail.summary ? (
                      <AiSummaryView
                        summary={detail.summary}
                        collapsible={true}
                        maxCollapsedHeight={detailMetrics.summaryCollapseHeight}
                        resetKey={detail.file_path}
                      />
                    ) : (
                      <div className="detail-card" style={{ color: 'var(--pencil)' }}>
                        暂无 AI 解题思路，可在下方点击「AI 重新分析」生成
                      </div>
                    )}
                    </div>

                    <div className="detail-card detail-solution-card">
                      <div className="detail-card-head">
                        <span className="detail-card-title">📝 我的解答</span>
                        <button
                          type="button"
                          className="solution-add-btn"
                          onClick={() => solutionFileInputRef.current?.click()}
                        >
                          <Plus size={13} /> 添加图片
                        </button>
                      </div>
                      <input
                        type="file"
                        accept="image/*"
                        ref={solutionFileInputRef}
                        onChange={handleSolutionFileSelect}
                        style={{ display: 'none' }}
                      />
                      <SolutionRichEditor
                        problemKey={`${detail.file_path}::${solutionEditorVersion}`}
                        initialHtml={solutionHtmlRef.current}
                        onContentChange={({ text, html }) => {
                          solutionTextRef.current = text;
                          solutionHtmlRef.current = html;
                          setDetailDirty(true);
                        }}
                        onBlurSave={saveSolutionText}
                        onPasteImage={uploadSolutionImage}
                        placeholder="输入你的解题思路或易错反思（选中文字可标色 / 加粗 / 高亮），也可直接粘贴截图…"
                      />
                      {solutionImages.length > 0 && (
                        <div className="solution-images">
                          {solutionImages.map((filename) => (
                            <div key={filename} className="solution-img-wrapper">
                              <img
                                src={API.imageUrl(getSolutionFullPath(filename))}
                                alt={filename}
                                onDoubleClick={() => setPreviewSolutionImage(getSolutionFullPath(filename))}
                                title="双击查看原图"
                              />
                              <button
                                type="button"
                                className="solution-img-delete"
                                onClick={(e) => { e.stopPropagation(); deleteSolutionImage(filename); }}
                                title="删除解答图片"
                              >
                                <X size={10} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="detail-collapsible-card">
                      <div
                        className="detail-collapsible-head"
                        role="button"
                        tabIndex={0}
                        onClick={() => setDetailContentExpanded((v) => !v)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setDetailContentExpanded((v) => !v);
                          }
                        }}
                      >
                        <span className="detail-card-title">
                          <ChevronDown
                            size={14}
                            className={'detail-collapsible-chevron' + (detailContentExpanded ? '' : ' collapsed')}
                          />
                          <Sparkles size={13} color="#4a7fd4" />
                          AI 提取题目内容
                          {!detailContentExpanded && (
                            <span className="detail-collapsible-hint">点击展开查看 / 修正 OCR 题干</span>
                          )}
                        </span>
                        {detailContentExpanded && (
                          <div className="scope-toggle" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className={'scope-btn' + (detailContentMode === 'preview' ? ' active' : '')}
                              onClick={() => switchDetailContentMode('preview')}
                            >
                              排版预览
                            </button>
                            <button
                              type="button"
                              className={'scope-btn' + (detailContentMode === 'edit' ? ' active' : '')}
                              onClick={() => switchDetailContentMode('edit')}
                            >
                              编辑原文
                            </button>
                          </div>
                        )}
                      </div>
                      {detailContentExpanded && (
                        <div className="detail-collapsible-body">
                          {detailContentMode === 'preview' ? (
                            (detailContentRef.current || detail.content || '').trim() ? (
                              <div className="detail-ocr-preview">
                                <AiSummaryMarkdown text={detailContentRef.current || detail.content || ''} />
                              </div>
                            ) : (
                              <div style={{ fontSize: 12.5, color: 'var(--pencil)' }}>
                                暂无提取文本，可切换到「编辑原文」手动补充。
                              </div>
                            )
                          ) : (
                            <textarea
                              key={`content-${detail.file_path}`}
                              ref={detailContentTextareaRef}
                              rows={7}
                              defaultValue={detailContentRef.current}
                              onChange={(e) => { detailContentRef.current = e.target.value; setDetailDirty(true); }}
                              onBlur={saveDetailContent}
                              placeholder="AI 从图片中提取的题目内容，可手动修正"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. 固定底栏：状态提示 + 方向提示抽屉 + 操作按钮 */}
              <div className="detail-footer">
                {confirmDiscardClose && (
                  <div className="confirm-bar" role="alertdialog" aria-label="确认放弃未保存的修改" style={{ marginTop: 0, marginBottom: 10 }}>
                    <span>当前有未保存的修改，关闭后将丢失。确定要放弃并关闭吗？</span>
                    <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8 }}>
                      <button type="button" className="mini-btn" onClick={cancelDiscardClose}>继续编辑</button>
                      <button type="button" className="mini-btn danger" onClick={() => { setConfirmDiscardClose(false); closeDetailModal(); }}>放弃并关闭</button>
                    </span>
                  </div>
                )}

                {detailPromptOpen && (
                  <div className="detail-prompt-drawer">
                    <div className="detail-prompt-drawer-head">
                      <span>🎯 AI 分析方向提示（可选）</span>
                      <button
                        type="button"
                        className="tag-sidebar-search-clear"
                        onClick={() => setDetailPromptOpen(false)}
                        title="收起方向提示"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      defaultValue={detailUserPromptRef.current}
                      onChange={(e) => { detailUserPromptRef.current = e.target.value; }}
                      placeholder="告诉 AI 你的解题方向或知识范围，例如：我还没学动能定理，请用受力分析和牛顿第二定律的方法讲解；或：请用初中方法解答…"
                    />
                  </div>
                )}

                <div className="detail-footer-bar">
                  <div className="detail-footer-status">
                    {detailError ? (
                      <span className="save-msg error" style={{ margin: 0 }}>{detailError}</span>
                    ) : focusError ? (
                      <span className="save-msg error" style={{ margin: 0 }}>{focusError}</span>
                    ) : detailSaving ? (
                      <span className="save-msg" style={{ margin: 0 }}>保存中…</span>
                    ) : detailAnalyzeMsg ? (
                      <span className="save-msg" style={{ margin: 0 }}>{detailAnalyzeMsg}</span>
                    ) : detailDirty ? (
                      <span className="detail-dirty-dot">● 有未保存修改</span>
                    ) : null}
                  </div>
                  <div className="detail-footer-actions">
                    <button
                      type="button"
                      className={'reanalyze-prompt-toggle' + (detailPromptOpen ? ' open' : '')}
                      onClick={() => setDetailPromptOpen((v) => !v)}
                      title="填写后，AI 重新分析会优先按你指定的方向/知识范围解题"
                    >
                      <Target size={13} /> 方向提示
                    </button>
                    <button
                      type="button"
                      className={'focus-btn' + (detail.is_focus_practice === 1 ? ' active' : '')}
                      style={{ marginTop: 0 }}
                      onClick={async () => {
                        const isFocus = detail.is_focus_practice === 1;
                        try {
                          await toggleFocusPractice(detail.file_path, !isFocus);
                        } catch (e) {
                          // 错误已由 toggleFocusPractice 设置到 focusError
                        }
                      }}
                      title={detail.is_focus_practice === 1 ? '取消重点练标识' : `将该题加入重点练（每学科最多 ${focusMaxPerSubject} 道）`}
                    >
                      {detail.is_focus_practice === 1 ? '⭐ 取消重点练' : '⚡ 设为重点练'}
                    </button>
                    <button
                      type="button"
                      className="save-btn secondary similar-detail-btn"
                      style={{ marginTop: 0 }}
                      onClick={openSimilarFromDetail}
                      disabled={detailSaving}
                      title="根据当前题目的题干和知识点，在错题库中查找相同 / 变体 / 类似的题（自动排除本题）"
                    >
                      🔍 找相似
                    </button>
                    <button
                      type="button"
                      className="save-btn secondary"
                      style={{ marginTop: 0 }}
                      onClick={reanalyzeDetail}
                      disabled={detailAnalyzing || detailSaving}
                      title="调用 AI 重新识别题目，标签将与已有标签合并，解题思路将被更新"
                    >
                      {detailAnalyzing ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                      {detailAnalyzing ? 'AI 分析中…' : 'AI 重新分析'}
                    </button>
                    <button type="button" className="del-btn" onClick={openDeleteConfirm}>
                      <Trash2 size={14} /> 删除
                    </button>
                    <button
                      type="button"
                      className="save-btn primary-save"
                      style={{ marginTop: 0 }}
                      onClick={saveDetail}
                      disabled={detailSaving || !detailDirty}
                    >
                      {detailSaving ? '保存中…' : '保存修改'}
                    </button>
                  </div>
                </div>
              </div>

              {!detailMaximized && viewportSize.w >= 1100 && (
                ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((dir) => (
                  <div
                    key={dir}
                    className={`detail-resize-handle ${dir}`}
                    onPointerDown={(e) => startDetailResize(dir, e)}
                    title="拖动边缘或角落调整弹窗大小"
                  />
                ))
              )}
              {detailResizing && (
                <div className="detail-size-hud">
                  {effectiveDetailSize.width} × {effectiveDetailSize.height}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============ 找相似题弹窗 ============ */}
      {similarOpen && (
        <div className="modal-overlay similar-modal-overlay" onClick={() => { if (!similarBusy) closeSimilarFinder(); }}>
          <div className="modal similar-modal" role="dialog" aria-modal="true" aria-label="找相似题" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-close" onClick={closeSimilarFinder} disabled={similarBusy} aria-label="关闭">
              <X size={16} />
            </button>
            <h2 style={{ fontSize: 18, marginBottom: 8 }}>🔍 找相似题</h2>
            <p className="similar-desc" style={{ fontSize: 12.5, color: 'var(--ink-soft)', lineHeight: 1.7, marginBottom: 12 }}>
              {similarSourceFile ? (
                <>拿当前这道题去错题库里找<b>相同 / 变体 / 类似</b>的题：自动使用它的题干文字和知识点标签，并排除它本身。</>
              ) : (
                <>拿一道题来，在错题库中查找<b>相同 / 变体 / 类似</b>的题：可以直接粘贴题目文字（例如拍照识别的题干）。</>
              )}
            </p>

            {similarSourceFile && (
              <div className="similar-source-row" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
                <span className="similar-source-chip" title={detail?.file_path}>
                  📄 {detail?.title || detail?.file_path || '当前题目'}
                </span>
                <button type="button" className="similar-small-btn"
                  onClick={() => { if (!similarBusy) setSimilarSourceFile(null); }}
                  title="改为手动粘贴题目文字再查找">
                  改为手动输入文字
                </button>
              </div>
            )}

            {!similarSourceFile && (
              <div className="field" style={{ marginBottom: 8 }}>
                <label className="field-label">
                  题目文字
                  <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--pencil)', marginLeft: 6 }}>
                    （至少 2 个字，可只输入题目片段，越完整越准确）
                  </span>
                </label>
                <textarea rows={4} value={similarText}
                  onChange={(e) => setSimilarText(e.target.value)}
                  placeholder="粘贴题目文字，例如：甲乙两地相距 240 千米，一辆汽车从甲地开往乙地，每小时行 60 千米，几小时可以到达？" />
              </div>
            )}

            <div className="similar-options">
              <label className="similar-check" title="勾选后会把本地候选交给 AI 智能判断同题 / 变体 / 类似，并说明判断理由；AI 不可用时自动退回本地快筛结果">
                <input type="checkbox" checked={similarSmart}
                  onChange={(e) => setSimilarSmart(e.target.checked)} disabled={similarBusy} />
                <span>用 AI 智能判断</span>
                <span className="similar-check-hint">更准，但需要 AI 可用</span>
              </label>
              <label className="similar-check" style={{ gap: 4 }}>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 500 }}>显示</span>
                <select className="similar-topk" value={similarTopK}
                  onChange={(e) => setSimilarTopK(Number(e.target.value))} disabled={similarBusy}>
                  {[3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <span style={{ color: 'var(--ink-soft)', fontWeight: 500 }}>条</span>
              </label>
            </div>

            <div className="modal-actions" style={{ borderTop: 'none', paddingTop: 10, justifyContent: 'flex-end' }}>
              <button className="save-btn" style={{ marginTop: 0 }}
                onClick={runSimilarSearch}
                disabled={similarBusy || (!similarSourceFile && similarText.trim().length < 2)}>
                {similarBusy ? <Loader2 size={14} className="spin" /> : '🔍'}
                {similarBusy ? '查找中…' : '查找相似题'}
              </button>
            </div>

            {similarError && <div className="save-msg error" style={{ marginTop: 4 }}>{similarError}</div>}

            {similarBusy && (
              <div className="similar-loading">
                <Loader2 size={18} className="spin" />
                {similarSmart ? '正在比对并调用 AI 精排，请稍候…' : '正在本地题库中比对文字与知识点…'}
              </div>
            )}

            {!similarBusy && similarResult && (
              <div className="similar-result">
                <div className="similar-result-head">
                  <span className={'similar-mode-badge ' + (similarResult.mode === 'smart' ? 'smart' : similarResult.mode === 'fast_degraded' ? 'degraded' : 'fast')}>
                    {similarResult.mode === 'smart' ? '✨ AI 智能精排' : similarResult.mode === 'fast_degraded' ? '⚠️ 已自动退回本地' : '⚡ 本地快筛'}
                  </span>
                  {similarResult.results.length > 0 && (
                    <span className="similar-result-count">
                      共 {similarResult.results.length} 条结果，相关度由高到低
                    </span>
                  )}
                </div>

                {similarResult.mode === 'fast_degraded' && (
                  <div className="similar-degraded-banner">
                    AI 智能判断当前不可用，已自动切换到本地快筛结果。你可以稍后重试，或在设置中检查 AI 配置。
                  </div>
                )}

                {similarResult.results.length === 0 ? (
                  <div className="empty" style={{ padding: '28px 12px' }}>
                    <Search size={30} />
                    <p>没有找到相似题目</p>
                    <p style={{ fontSize: 12, opacity: 0.75, maxWidth: 420, margin: '0 auto' }}>
                      试试：输入更完整的题干文字 / 勾选「用 AI 智能判断」以放宽为同类题型 / 增加显示条数
                    </p>
                  </div>
                ) : (
                  <div className="similar-list">
                    {similarResult.results.map((r, i) => {
                      const kind = r.match_kind && SIMILAR_KIND_META[r.match_kind] ? r.match_kind : 'weak';
                      const kindMeta = SIMILAR_KIND_META[kind];
                      return (
                        <div key={r.file_path} className="similar-item"
                          onClick={() => openSimilarResult(r)} title="点击打开该题详情（可左右翻页浏览全部结果）">
                          <div className="similar-item-thumb">
                            <img src={API.imageUrl(r.file_path)} alt={r.title} loading="lazy" />
                          </div>
                          <div className="similar-item-body">
                            <div className="similar-item-title">
                              {r.title || '未命名题目'}
                              <span className="similar-rank">#{i + 1}</span>
                              <span className="similar-score" title="与输入题目的综合相关度">相关度 {Math.round((r.score || 0) * 100)}%</span>
                            </div>
                            <div className="similar-item-tags">
                              <span className="similar-subject-chip">{r.subject || ''}</span>
                              {(r.tags || []).slice(0, 4).map((t) => (
                                <span key={t} className="similar-tag-chip">{t}</span>
                              ))}
                              {(r.practice_count > 0) && (
                                <span className="similar-tag-chip" style={{ background: '#F3F7FC', borderColor: 'var(--grid)', color: 'var(--ink-soft)' }}>
                                  练习 {r.practice_count} 次
                                </span>
                              )}
                            </div>
                            <div className="similar-item-summary">{r.summary || '（暂无解题思路摘要）'}</div>
                            {r.reason && (
                              <div className="similar-item-reason">💬 {r.reason}</div>
                            )}
                          </div>
                          <div className="similar-item-side">
                            <span className={'similar-kind ' + kind} title={kindMeta.desc}>
                              {kindMeta.icon} {kindMeta.label}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 删除确认弹窗 */}
      {showDeleteConfirm && (
        <div className="modal-overlay" onClick={() => { if (!deleting) setShowDeleteConfirm(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="确认删除" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-close" onClick={() => { if (!deleting) setShowDeleteConfirm(false); }} aria-label="关闭">
              <X size={16} />
            </button>
            <h2 style={{ fontSize: 17, marginBottom: 8 }}>确认删除</h2>
            <p style={{ fontSize: 13, color: 'var(--ink-soft)', lineHeight: 1.7, marginBottom: 16 }}>
              请选择删除方式：
            </p>

            <label className="delete-option" style={{
              display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 14px',
              border: `1.5px solid ${deleteMode === 'index' ? 'var(--accent-2)' : 'var(--grid)'}`,
              borderRadius: 8, marginBottom: 10, cursor: deleting ? 'not-allowed' : 'pointer',
              background: deleteMode === 'index' ? '#E8F5F2' : 'var(--card)',
              transition: 'all .15s', opacity: deleting ? 0.6 : 1,
            }} onClick={() => { if (!deleting) setDeleteMode('index'); }}>
              <input type="radio" name="deleteMode" value="index"
                checked={deleteMode === 'index'}
                onChange={() => setDeleteMode('index')}
                disabled={deleting}
                style={{ marginTop: 2, accentColor: 'var(--accent-2)' }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>仅移除索引</div>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.6 }}>
                  只删除错题库中的索引记录<br />
                  保留原题图片、解答图片和其他资源<br />
                  删除后可在扫描页再次看到并重新索引
                </div>
              </div>
            </label>

            <label className="delete-option" style={{
              display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 14px',
              border: `1.5px solid ${deleteMode === 'purge' ? 'var(--margin)' : 'var(--grid)'}`,
              borderRadius: 8, marginBottom: 16, cursor: deleting ? 'not-allowed' : 'pointer',
              background: deleteMode === 'purge' ? '#FDF0F0' : 'var(--card)',
              transition: 'all .15s', opacity: deleting ? 0.6 : 1,
            }} onClick={() => { if (!deleting) setDeleteMode('purge'); }}>
              <input type="radio" name="deleteMode" value="purge"
                checked={deleteMode === 'purge'}
                onChange={() => setDeleteMode('purge')}
                disabled={deleting}
                style={{ marginTop: 2, accentColor: 'var(--margin)' }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4, color: 'var(--margin)' }}>彻底删除</div>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.6 }}>
                  删除索引记录<br />
                  删除原题图片<br />
                  删除该题关联的解答图片等资源<br />
                  删除后不会再出现在扫描页<br />
                  <span style={{ color: 'var(--margin)', fontWeight: 600 }}>不可恢复</span>
                </div>
              </div>
            </label>

            <div className="modal-actions" style={{ borderTop: 'none', paddingTop: 0 }}>
              <button className="save-btn secondary" style={{ marginTop: 0 }}
                onClick={() => { if (!deleting) setShowDeleteConfirm(false); }}
                disabled={deleting}>
                取消
              </button>
              {deleteMode === 'index' ? (
                <button className="save-btn" style={{ marginTop: 0, background: 'var(--accent-2-deep)', borderColor: 'var(--accent-2-deep)' }}
                  onClick={() => deleteFromIndex(detail.file_path)}
                  disabled={deleting}>
                  仅移除索引
                </button>
              ) : (
                <button className="save-btn" style={{ marginTop: 0, background: 'var(--margin)', borderColor: 'var(--margin)' }}
                  onClick={() => purgeImage(detail.file_path)}
                  disabled={deleting}>
                  {deleting ? '删除中…' : '彻底删除'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 独立透明可拖动/缩放的知识库伴学悬浮窗（不遮挡右侧 AI 思路与我的解答） */}
      {detail && (
        <FloatingKbChatWindow
          open={detailKbOpen}
          onClose={() => setDetailKbOpen(false)}
          problem={detail}
          API={API}
          AgentAPI={AgentAPI}
          readSSEStream={readSSEStream}
          KbMsgNode={KbMsgNode}
          pendingAsk={detailKbPendingAsk}
          onClearPendingAsk={() => setDetailKbPendingAsk(null)}
          onBindingCountChange={setDetailKbBoundCount}
          onExcerptToSolution={(excerptHtml) => {
            const prevHtml = solutionHtmlRef.current || '';
            const sep = prevHtml.trim() ? '<div><br></div>' : '';
            const nextHtml = `${prevHtml}${sep}${excerptHtml}`;
            solutionHtmlRef.current = nextHtml;
            solutionTextRef.current = solutionHtmlToPlainText(nextHtml);
            setSolutionEditorVersion((v) => v + 1);
            setDetailDirty(true);
            setAutoSaveToast('📌 已实时摘录到右侧「我的解答」，记得点击保存修改');
          }}
        />
      )}

      {/* AI 思路划词即问浮窗按钮 */}
      {detail && aiSelAsk && (
        <button
          type="button"
          className="ai-sel-ask-pill"
          style={{ left: aiSelAsk.x, top: aiSelAsk.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const q = buildSelectionAskPrompt(aiSelAsk.text, detail.subject || activeSubject);
            setAiSelAsk(null);
            if (q) {
              setDetailKbOpen(true);
              setDetailKbPendingAsk({
                id: `${Date.now()}-${Math.random()}`,
                question: q,
              });
            }
          }}
          title="带着选中的内容向知识库提问"
        >
          <Sparkles size={12} /> 问知识库
        </button>
      )}

      {/* 解答图片预览（支持左右箭头翻页浏览原题与多张解答图片） */}
      {previewSolutionImage && (
        <ZoomableImagePreview
          src={API.imageUrl(previewSolutionImage)}
          alt={detail && previewSolutionImage === detail.file_path ? '原题图片预览' : '解答图片预览'}
          onClose={() => setPreviewSolutionImage(null)}
          images={previewNavPaths.map((p) => API.imageUrl(p))}
          index={Math.max(0, previewNavPaths.indexOf(previewSolutionImage))}
          onNavigate={(i) => { const p = previewNavPaths[i]; if (p) setPreviewSolutionImage(p); }}
          floating={true}
          initialAlign="left"
        />
      )}

      {/* 新建题集弹窗（从错题库组题篮创建） */}
      {createSetOpen && (
        <div className="modal-overlay" onClick={() => setCreateSetOpen(false)}>
          <div className="ps-confirm-modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(480px, 92vw)' }}>
            <h3>新建题集（{activeSubject} · {draftBasket.length} 题）</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: '12px 0 18px' }}>
              <label className="ps-form-label">题集名称</label>
              <input
                type="text"
                className="ps-text-input"
                value={createSetName}
                onChange={(e) => setCreateSetName(e.target.value)}
                placeholder="例如：数学 · 二次函数专题巩固"
                autoFocus
              />
              <label className="ps-form-label">备注（可选）</label>
              <input
                type="text"
                className="ps-text-input"
                value={createSetDesc}
                onChange={(e) => setCreateSetDesc(e.target.value)}
                placeholder="记录组卷目的、预计用时等"
              />
            </div>
            <div className="ps-confirm-actions">
              <button type="button" className="btn-ghost" onClick={() => setCreateSetOpen(false)}>取消</button>
              <button
                type="button"
                className="btn-ghost"
                disabled={createSetSaving}
                onClick={() => handleConfirmCreateFromBasket(false)}
              >
                仅创建题集
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={createSetSaving}
                onClick={() => handleConfirmCreateFromBasket(true)}
              >
                {createSetSaving ? '创建中…' : '创建并开始训练'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 智能快组弹窗（错题库 & 题集页共用） */}
      <SmartPickModal
        open={smartPickOpen}
        onClose={() => setSmartPickOpen(false)}
        subject={smartPickSubject || activeSubject}
        subjects={subjects.map((s) => (typeof s === 'string' ? s : s?.name)).filter(Boolean)}
        allIndexed={allIndexed}
        activeSubject={activeSubject}
        fetchSubjectProblems={fetchSubjectProblems}
        onCreateSet={handleCreatePracticeSet}
        imageUrl={API.imageUrl}
      />

      {/* 作业卷原图悬浮预览（透明可穿透，靠左停靠） */}
      {hwPreview && hwPreview.urls[hwPreview.index] && (
        <ZoomableImagePreview
          src={hwPreview.urls[hwPreview.index]}
          alt={hwPreview.alt}
          onClose={() => setHwPreview(null)}
          images={hwPreview.urls}
          index={hwPreview.index}
          onNavigate={(i) => setHwPreview((prev) => (prev ? { ...prev, index: i } : null))}
          floating={true}
          initialAlign="left"
        />
      )}

      {/* AI 结果后台自动保存的轻量提示（toast） */}
      {autoSaveToast && (
        <div
          onClick={() => setAutoSaveToast(null)}
          style={{
            position: 'fixed', right: 24, bottom: 24, zIndex: 10000,
            maxWidth: 360, padding: '12px 16px', borderRadius: 10,
            background: 'rgba(17, 24, 39, 0.94)', color: '#fff',
            fontSize: 13, lineHeight: 1.6, boxShadow: '0 8px 28px rgba(0,0,0,0.28)',
            cursor: 'pointer',
          }}>
          {autoSaveToast}
        </div>
      )}
    </div>
  );
}
