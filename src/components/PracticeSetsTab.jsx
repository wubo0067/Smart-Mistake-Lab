import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Plus,
  Search,
  Loader2,
  Trash2,
  Play,
  Printer,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Pause,
  Eye,
  EyeOff,
  RotateCcw,
  RefreshCw,
  Award,
  Layers,
  Wand2,
  AlertCircle,
  Check,
  Edit3,
  BookOpen,
} from 'lucide-react';
import {
  smartPickProblems,
  extractIdeaHints,
  formatDuration,
  buildDefaultSetName,
  computeSetAccuracy,
} from '../utils/practiceSets.js';
import { PracticePrintSheet } from './PracticePrintSheet.jsx';
import { ProblemKbChat } from './ProblemKbChat.jsx';

const SOURCE_META = {
  manual: { label: '手动', cls: 'manual' },
  smart: { label: '智能快组', cls: 'smart' },
  retry: { label: '二刷', cls: 'retry' },
};

const STATUS_META = {
  not_started: { label: '未开始', cls: 'not-started' },
  in_progress: { label: '进行中', cls: 'in-progress' },
  completed: { label: '已完成', cls: 'completed' },
};

const MASTERY_LABELS = {
  mastered: { label: '已掌握', color: '#2E9E5B' },
  practice: { label: '勤复习', color: '#D9A013' },
  unfamiliar: { label: '待攻克', color: '#D64545' },
};

function shortDate(ts) {
  if (!ts) return '';
  return String(ts).slice(5, 10);
}

function normalizeSubjectNames(list) {
  const names = (list || [])
    .map((item) => (typeof item === 'string' ? item : item?.name))
    .filter((x) => typeof x === 'string' && x.trim().length > 0);
  return names.length > 0 ? names : ['数学', '物理', '化学'];
}

// ============== 智能快组弹窗（错题库 & 题集页共用） ==============

export function SmartPickModal({
  open,
  onClose,
  subject,
  subjects = [],
  allIndexed = [],
  activeSubject = '',
  fetchSubjectProblems,
  onCreateSet,
  imageUrl,
}) {
  const [pickSubject, setPickSubject] = useState(subject || activeSubject || '数学');
  const [pool, setPool] = useState([]);
  const [poolLoading, setPoolLoading] = useState(false);
  const [count, setCount] = useState(10);
  const [masteries, setMasteries] = useState(['unfamiliar', 'practice']);
  const [minDiff, setMinDiff] = useState(1);
  const [maxDiff, setMaxDiff] = useState(5);
  const [strategy, setStrategy] = useState('overdue_first');
  const [selectedTags, setSelectedTags] = useState([]);
  const [seed, setSeed] = useState(0);
  const [excluded, setExcluded] = useState([]);
  const [setName, setSetName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const subjectList = useMemo(() => normalizeSubjectNames(subjects), [subjects]);

  useEffect(() => {
    if (!open) return;
    const initSubj = subject || activeSubject || subjectList[0];
    setPickSubject(initSubj);
    setSelectedTags([]);
    setExcluded([]);
    setSeed(0);
    setErr('');
    setNameTouched(false);
    setSetName(buildDefaultSetName(initSubj, { sourceType: 'smart' }));
  }, [open, subject, activeSubject, subjectList]);

  useEffect(() => {
    if (!open || !pickSubject) return;
    let cancelled = false;
    async function loadPool() {
      if (pickSubject === activeSubject && allIndexed.length > 0) {
        setPool(allIndexed);
        setPoolLoading(false);
        return;
      }
      if (typeof fetchSubjectProblems === 'function') {
        setPoolLoading(true);
        try {
          const items = await fetchSubjectProblems(pickSubject);
          if (!cancelled) setPool(Array.isArray(items) ? items : []);
        } catch (e) {
          if (!cancelled) {
            setErr(e.message || '加载题目失败');
            setPool([]);
          }
        } finally {
          if (!cancelled) setPoolLoading(false);
        }
      } else {
        setPool(allIndexed);
      }
    }
    loadPool();
    return () => { cancelled = true; };
  }, [open, pickSubject, activeSubject, allIndexed, fetchSubjectProblems]);

  useEffect(() => {
    if (!open || nameTouched) return;
    setSetName(buildDefaultSetName(pickSubject, { sourceType: 'smart', tags: selectedTags }));
  }, [open, pickSubject, selectedTags, nameTouched]);

  const availableTags = useMemo(() => {
    const counts = new Map();
    for (const p of pool) {
      for (const t of p.tags || []) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24);
  }, [pool]);

  const pickResult = useMemo(() => {
    const filteredPool = excluded.length
      ? pool.filter((p) => !excluded.includes(p.file_path))
      : pool;
    return smartPickProblems(filteredPool, {
      count,
      masteries,
      tags: selectedTags,
      minDifficulty: minDiff,
      maxDifficulty: maxDiff,
      strategy,
      seed,
    });
  }, [pool, excluded, count, masteries, selectedTags, minDiff, maxDiff, strategy, seed]);

  if (!open) return null;

  function toggleMastery(m) {
    setMasteries((prev) =>
      prev.includes(m)
        ? (prev.length > 1 ? prev.filter((x) => x !== m) : prev)
        : [...prev, m]
    );
  }

  function toggleTag(tag) {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]
    );
    setExcluded([]);
  }

  async function handleSubmit(startNow) {
    if (pickResult.picked.length === 0) {
      setErr('当前筛选条件没有匹配到题目，请放宽条件重试');
      return;
    }
    const cleanName = setName.trim() || buildDefaultSetName(pickSubject, { sourceType: 'smart', tags: selectedTags });
    setSaving(true);
    setErr('');
    try {
      await onCreateSet({
        name: cleanName,
        subject: pickSubject,
        file_paths: pickResult.picked.map((p) => p.file_path),
        source_type: 'smart',
        description: `智能快组 · ${masteries.map((m) => MASTERY_LABELS[m]?.label || m).join('/')}`,
        startNow,
      });
      onClose?.();
    } catch (e) {
      setErr(e.message || '创建题集失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="ps-smart-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ps-smart-head">
          <div className="ps-smart-title">
            <Wand2 size={18} />
            <span>智能快组题集</span>
          </div>
          <button type="button" className="modal-close" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="ps-smart-body">
          <div className="ps-smart-controls">
            <div className="ps-form-row">
              <label className="ps-form-label">学科</label>
              <div className="ps-pill-group">
                {subjectList.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={'ps-pill' + (pickSubject === s ? ' active' : '')}
                    onClick={() => {
                      setPickSubject(s);
                      setSelectedTags([]);
                      setExcluded([]);
                      setSeed(0);
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div className="ps-form-row">
              <label className="ps-form-label">题数</label>
              <div className="ps-pill-group">
                {[5, 8, 10, 15].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={'ps-pill' + (count === n ? ' active' : '')}
                    onClick={() => setCount(n)}
                  >
                    {n} 题
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={50}
                  className="ps-num-input"
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                  aria-label="自定义题数"
                />
              </div>
            </div>

            <div className="ps-form-row">
              <label className="ps-form-label">掌握度</label>
              <div className="ps-pill-group">
                {['unfamiliar', 'practice', 'mastered'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={'ps-pill' + (masteries.includes(m) ? ' active' : '')}
                    onClick={() => toggleMastery(m)}
                  >
                    <span className="ps-dot" style={{ background: MASTERY_LABELS[m].color }} />
                    {MASTERY_LABELS[m].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="ps-form-row">
              <label className="ps-form-label">难度区间</label>
              <div className="ps-inline-range">
                <select value={minDiff} onChange={(e) => setMinDiff(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{d} ★</option>)}
                </select>
                <span>至</span>
                <select value={maxDiff} onChange={(e) => setMaxDiff(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{d} ★</option>)}
                </select>
              </div>
            </div>

            <div className="ps-form-row">
              <label className="ps-form-label">优先策略</label>
              <div className="ps-pill-group">
                {[
                  { id: 'overdue_first', label: '久未练优先' },
                  { id: 'least_practiced', label: '少练优先' },
                  { id: 'hardest_first', label: '难题优先' },
                  { id: 'random', label: '随机抽样' },
                ].map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    className={'ps-pill' + (strategy === st.id ? ' active' : '')}
                    onClick={() => { setStrategy(st.id); setSeed(0); }}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {availableTags.length > 0 && (
              <div className="ps-form-row">
                <label className="ps-form-label">知识点（可选）</label>
                <div className="ps-tag-cloud">
                  {availableTags.map(([tag, c]) => (
                    <button
                      key={tag}
                      type="button"
                      className={'ps-tag-chip' + (selectedTags.includes(tag) ? ' active' : '')}
                      onClick={() => toggleTag(tag)}
                    >
                      {tag} <span>{c}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="ps-form-row">
              <label className="ps-form-label">题集名称</label>
              <input
                type="text"
                className="ps-text-input"
                value={setName}
                onChange={(e) => { setSetName(e.target.value); setNameTouched(true); }}
                placeholder="输入题集名称"
              />
            </div>
          </div>

          <div className="ps-smart-preview">
            <div className="ps-smart-preview-head">
              <span>
                预览：已抽中 <strong>{pickResult.picked.length}</strong> 题
                <span className="ps-muted">（候选池 {pickResult.totalMatched} 题）</span>
              </span>
              <button
                type="button"
                className="btn-ghost ps-btn-xs"
                onClick={() => setSeed((s) => s + 1)}
                disabled={pickResult.totalMatched <= 1}
              >
                <RefreshCw size={12} /> 换一批
              </button>
            </div>
            {poolLoading ? (
              <div className="ps-center-hint"><Loader2 size={18} className="spin" /> 正在读取题库…</div>
            ) : pickResult.picked.length === 0 ? (
              <div className="ps-center-hint">没有符合条件的题目</div>
            ) : (
              <div className="ps-smart-list">
                {pickResult.picked.map((p, idx) => (
                  <div key={p.file_path} className="ps-smart-item">
                    <span className="ps-smart-idx">#{idx + 1}</span>
                    <img src={imageUrl(p.file_path)} alt="" className="ps-smart-thumb" />
                    <div className="ps-smart-info">
                      <div className="ps-smart-item-title">{p.title || '未命名题目'}</div>
                      <div className="ps-smart-item-reason">{pickResult.reasons[p.file_path]}</div>
                    </div>
                    <button
                      type="button"
                      className="ps-icon-btn"
                      onClick={() => setExcluded((prev) => [...prev, p.file_path])}
                      title="移出本次抽取"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {err && (
          <div className="ps-error-bar">
            <AlertCircle size={14} /> {err}
          </div>
        )}

        <div className="ps-smart-foot">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => handleSubmit(false)}
            disabled={saving || pickResult.picked.length === 0}
          >
            仅创建题集
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => handleSubmit(true)}
            disabled={saving || pickResult.picked.length === 0}
          >
            {saving ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
            创建并开始训练
          </button>
        </div>
      </div>
    </div>
  );
}

// ============== 顶层「题集」Tab ==============

export function PracticeSetsTab({
  API,
  sets,
  setsLoading,
  onReloadSets,
  activeSetId,
  onSelectSetId,
  autoStartSetId,
  onClearAutoStart,
  subjects = [],
  studentName = '',
  imageUrl,
  AiSummaryView,
  onGoPickInLibrary,
  onOpenSmartPick,
  onOpenDetail,
  onOpenPreviewImage,
  onProblemUpdated,
  AgentAPI,
  readSSEStream,
  KbMsgNode,
}) {
  const [filterSubject, setFilterSubject] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterQuery, setFilterQuery] = useState('');

  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailErr, setDetailErr] = useState('');
  const [selectedRoundId, setSelectedRoundId] = useState(null);

  const [editingMeta, setEditingMeta] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  // 训练模式状态
  const [mode, setMode] = useState('overview'); // 'overview' | 'train' | 'summary'
  const [session, setSession] = useState(null);
  const [trainIndex, setTrainIndex] = useState(0);
  const [showTagsInTrain, setShowTagsInTrain] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [showFullSolution, setShowFullSolution] = useState(false);
  const [showKbInTrain, setShowKbInTrain] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerPaused, setTimerPaused] = useState(false);
  const [timerHidden, setTimerHidden] = useState(false);
  const [summaryData, setSummaryData] = useState(null);

  const elapsedRef = useRef(0);
  elapsedRef.current = elapsedSec;
  const sessionRef = useRef(null);
  sessionRef.current = session;

  function flash(msg) {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? '' : cur)), 2800);
  }

  // 加载题集详情
  async function loadDetail(setId, { keepMode = false } = {}) {
    if (!setId) {
      setDetail(null);
      return null;
    }
    setDetailLoading(true);
    setDetailErr('');
    try {
      const res = await API.getPracticeSet(setId);
      const s = res.set || null;
      setDetail(s);
      if (s) {
        setEditName(s.name || '');
        setEditDesc(s.description || '');
        setSelectedRoundId((prev) =>
          s.sessions && s.sessions.some((x) => x.id === prev)
            ? prev
            : (s.latest_session ? s.latest_session.id : null)
        );
      }
      if (!keepMode) setMode('overview');
      return s;
    } catch (e) {
      setDetailErr(e.message || '加载题集详情失败');
      return null;
    } finally {
      setDetailLoading(false);
    }
  }

  useEffect(() => {
    if (activeSetId) {
      loadDetail(activeSetId, { keepMode: false });
    } else if (sets.length > 0) {
      onSelectSetId(sets[0].id);
    } else {
      setDetail(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSetId, sets.length === 0 ? 0 : 1]);

  // 创建后直达训练模式
  useEffect(() => {
    if (!autoStartSetId || !detail || detail.id !== autoStartSetId) return;
    onClearAutoStart?.();
    if (detail.valid_item_count > 0) {
      startTraining(detail, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartSetId, detail]);

  // 柔和计时器（仅训练模式未暂停时递增）
  useEffect(() => {
    if (mode !== 'train' || timerPaused || !session) return undefined;
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [mode, timerPaused, session]);

  // 定期静默保存用时
  useEffect(() => {
    if (mode !== 'train' || !session) return undefined;
    const id = setInterval(() => {
      if (sessionRef.current) {
        API.updatePracticeDuration(sessionRef.current.id, elapsedRef.current).catch(() => {});
      }
    }, 20000);
    return () => clearInterval(id);
  }, [mode, session, API]);

  // 切换题目时重置防剧透折叠态
  useEffect(() => {
    setShowHint(false);
    setShowFullSolution(false);
    setShowKbInTrain(false);
    setShowTagsInTrain(false);
  }, [trainIndex, session?.id]);

  const filteredSets = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return (sets || []).filter((s) => {
      if (filterSubject && s.subject !== filterSubject) return false;
      if (filterStatus && s.computed_status !== filterStatus) return false;
      if (q && !String(s.name || '').toLowerCase().includes(q) && !String(s.description || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [sets, filterSubject, filterStatus, filterQuery]);

  const validItems = useMemo(
    () => (detail?.items || []).filter((it) => !it.is_missing && it.problem),
    [detail]
  );

  const selectedSession = useMemo(() => {
    if (!detail?.sessions || detail.sessions.length === 0) return null;
    return detail.sessions.find((s) => s.id === selectedRoundId) || detail.sessions[0];
  }, [detail, selectedRoundId]);

  const activeTrainItem = validItems[trainIndex] || null;
  const activeTrainProblem = activeTrainItem?.problem || null;
  const activeTrainAnswer = activeTrainItem && session?.answers
    ? session.answers[activeTrainItem.file_path]
    : null;
  const activeHints = useMemo(
    () => (activeTrainProblem ? extractIdeaHints(activeTrainProblem.summary) : []),
    [activeTrainProblem]
  );

  async function startTraining(targetDetail, forceNew = false) {
    const d = targetDetail || detail;
    if (!d) return;
    setActionBusy(true);
    try {
      const res = await API.startPracticeSession(d.id, forceNew);
      const sess = res.session;
      setSession(sess);
      setElapsedSec(sess.duration_sec || 0);
      setTimerPaused(false);
      // 续练时自动定位到第一道未作答题
      const items = (d.items || []).filter((it) => !it.is_missing && it.problem);
      const firstUnanswered = items.findIndex((it) => !sess.answers?.[it.file_path]);
      setTrainIndex(firstUnanswered >= 0 ? firstUnanswered : 0);
      setSummaryData(null);
      setMode('train');
      onReloadSets?.();
    } catch (e) {
      flash(e.message || '开启训练失败');
    } finally {
      setActionBusy(false);
    }
  }

  async function exitTrainingToOverview() {
    if (session) {
      await API.updatePracticeDuration(session.id, elapsedRef.current).catch(() => {});
    }
    setMode('overview');
    if (detail) {
      await loadDetail(detail.id, { keepMode: true });
    }
    onReloadSets?.();
  }

  async function handleAnswer(result, masteryOverride = null) {
    if (!session || !activeTrainItem) return;
    const usedHint = Boolean(showHint || showFullSolution || activeTrainAnswer?.used_hint);
    try {
      const res = await API.recordPracticeAnswer(session.id, {
        file_path: activeTrainItem.file_path,
        result,
        used_hint: usedHint,
        duration_sec: elapsedRef.current,
        mastery_override: masteryOverride,
      });
      setSession(res.session);
      if (res.updated_problem) {
        setDetail((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            items: prev.items.map((it) =>
              it.file_path === res.updated_problem.file_path && it.problem
                ? { ...it, problem: { ...it.problem, ...res.updated_problem } }
                : it
            ),
          };
        });
        onProblemUpdated?.(res.updated_problem);
      }
      flash(result === 'correct' ? '已标记：做对 ✅' : '已标记：仍需巩固 🔁');
    } catch (e) {
      flash(e.message || '保存作答失败');
    }
  }

  async function handleMasteryTweak(nextMastery) {
    if (!session || !activeTrainItem) return;
    const currentResult = activeTrainAnswer?.result || (nextMastery === 'mastered' ? 'correct' : 'wrong');
    await handleAnswer(currentResult, nextMastery);
  }

  async function handleFinishRound() {
    if (!session) return;
    setActionBusy(true);
    try {
      const res = await API.finishPracticeSession(session.id, elapsedRef.current);
      setSession(res.session);
      setSummaryData(res);
      setMode('summary');
      await loadDetail(detail.id, { keepMode: true });
      setSelectedRoundId(res.session.id);
      onReloadSets?.();
    } catch (e) {
      flash(e.message || '结算失败');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCreateRetrySet(sessionId) {
    if (!detail || !sessionId) return;
    setActionBusy(true);
    try {
      const res = await API.retryWrongPracticeSet(detail.id, sessionId);
      const newSet = res.set;
      await onReloadSets?.();
      onSelectSetId(newSet.id);
      flash(`已生成二刷巩固题集「${newSet.name}」`);
    } catch (e) {
      flash(e.message || '生成二刷题集失败');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleSaveMeta() {
    if (!detail) return;
    const clean = editName.trim();
    if (!clean) {
      flash('题集名称不能为空');
      return;
    }
    try {
      const res = await API.updatePracticeSet(detail.id, {
        name: clean,
        description: editDesc.trim(),
      });
      setDetail(res.set);
      setEditingMeta(false);
      onReloadSets?.();
      flash('已更新题集信息');
    } catch (e) {
      flash(e.message || '更新失败');
    }
  }

  async function handleMoveItem(idx, delta) {
    if (!detail) return;
    const items = detail.items || [];
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    const nextPaths = items.map((it) => it.file_path);
    const [moved] = nextPaths.splice(idx, 1);
    nextPaths.splice(target, 0, moved);
    try {
      const res = await API.updatePracticeSet(detail.id, { file_paths: nextPaths });
      setDetail(res.set);
      onReloadSets?.();
    } catch (e) {
      flash(e.message || '调整顺序失败');
    }
  }

  async function handleRemoveItem(filePath) {
    if (!detail) return;
    try {
      const res = await API.removePracticeSetItem(detail.id, filePath);
      setDetail(res.set);
      onReloadSets?.();
      flash('已从题集中移出（原错题未删除）');
    } catch (e) {
      flash(e.message || '移出失败');
    }
  }

  async function handleCleanupMissing() {
    if (!detail) return;
    try {
      const res = await API.cleanupMissingSetItems(detail.id);
      setDetail(res.set);
      onReloadSets?.();
      flash('已清理失效条目');
    } catch (e) {
      flash(e.message || '清理失败');
    }
  }

  async function handleDeleteSet(setId) {
    setActionBusy(true);
    try {
      await API.deletePracticeSet(setId);
      setConfirmDeleteId(null);
      const nextSets = (await onReloadSets?.()) || [];
      if (activeSetId === setId) {
        onSelectSetId(nextSets[0]?.id || null);
      }
      flash('已删除题集');
    } catch (e) {
      flash(e.message || '删除失败');
    } finally {
      setActionBusy(false);
    }
  }

  // 训练页快捷键
  useEffect(() => {
    if (mode !== 'train') return undefined;
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
      if (e.key === 'ArrowLeft') setTrainIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setTrainIndex((i) => Math.min(validItems.length - 1, i + 1));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, validItems.length]);

  const subjectTabs = useMemo(() => normalizeSubjectNames(subjects), [subjects]);

  return (
    <div className="panel ps-panel">
      <div className="ps-layout">
        {/* 左侧：题集历史列表 */}
        <aside className="ps-sidebar">
          <div className="ps-sidebar-head">
            <div className="ps-sidebar-title">
              <Layers size={16} /> 题集历史
            </div>
            <div className="ps-sidebar-actions">
              <button
                type="button"
                className="ps-mini-btn"
                onClick={() => onOpenSmartPick?.(filterSubject || subjectTabs[0])}
                title="按条件智能抽取题集"
              >
                <Wand2 size={12} /> 快组
              </button>
              <button
                type="button"
                className="ps-mini-btn primary"
                onClick={() => onGoPickInLibrary?.(null, filterSubject || subjectTabs[0])}
                title="前往错题库勾选题目组成新题集"
              >
                <Plus size={12} /> 挑题
              </button>
            </div>
          </div>

          <div className="ps-sidebar-search">
            <Search size={13} className="ps-search-icon" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="搜索题集名称…"
            />
            {filterQuery && (
              <button type="button" className="ps-clear-x" onClick={() => setFilterQuery('')}>
                <X size={12} />
              </button>
            )}
          </div>

          <div className="ps-filter-pills">
            <button
              type="button"
              className={'ps-chip' + (filterSubject === '' ? ' active' : '')}
              onClick={() => setFilterSubject('')}
            >
              全部
            </button>
            {subjectTabs.map((s) => (
              <button
                key={s}
                type="button"
                className={'ps-chip' + (filterSubject === s ? ' active' : '')}
                onClick={() => setFilterSubject(s)}
              >
                {s}
              </button>
            ))}
          </div>

          <div className="ps-filter-pills subtle">
            {[
              { id: '', label: '全部状态' },
              { id: 'not_started', label: '未开始' },
              { id: 'in_progress', label: '进行中' },
              { id: 'completed', label: '已完成' },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                className={'ps-chip' + (filterStatus === st.id ? ' active' : '')}
                onClick={() => setFilterStatus(st.id)}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="ps-set-list">
            {setsLoading && sets.length === 0 ? (
              <div className="ps-center-hint"><Loader2 size={16} className="spin" /> 加载题集中…</div>
            ) : filteredSets.length === 0 ? (
              <div className="ps-empty-side">
                <BookOpen size={28} />
                <p>暂无匹配的题集</p>
                <span>去错题库勾选题目，或使用「快组」一键生成</span>
              </div>
            ) : (
              filteredSets.map((s) => {
                const src = SOURCE_META[s.source_type] || SOURCE_META.manual;
                const st = STATUS_META[s.computed_status] || STATUS_META.not_started;
                const acc = computeSetAccuracy(s.latest_session);
                const isActive = s.id === activeSetId;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={'ps-set-card' + (isActive ? ' active' : '')}
                    onClick={() => {
                      if (mode === 'train') exitTrainingToOverview();
                      onSelectSetId(s.id);
                    }}
                  >
                    <div className="ps-set-card-top">
                      <span className="ps-set-card-name">{s.name}</span>
                      <span className={`ps-status-dot ${st.cls}`} title={st.label} />
                    </div>
                    <div className="ps-set-card-badges">
                      <span className="ps-subj-badge">{s.subject || '综合'}</span>
                      <span className={`ps-src-badge ${src.cls}`}>{src.label}</span>
                      <span className="ps-muted">{s.item_count} 题</span>
                      {s.completed_rounds > 0 && (
                        <span className="ps-muted">已练 {s.completed_rounds} 轮</span>
                      )}
                    </div>
                    {acc !== null ? (
                      <div className="ps-set-progress-row">
                        <div className="ps-progress-bar">
                          <div className="ps-progress-fill" style={{ width: `${acc}%` }} />
                        </div>
                        <span className="ps-progress-text">{acc}%</span>
                      </div>
                    ) : (
                      <div className="ps-set-card-date">
                        {shortDate(s.last_practiced_at || s.created_at) || st.label}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* 右侧主区 */}
        <section className="ps-main">
          {toastMsg && <div className="ps-toast">{toastMsg}</div>}

          {!detail && !detailLoading ? (
            <div className="ps-empty-main">
              <Layers size={42} />
              <h3>开始你的专题训练</h3>
              <p>从错题库挑选题目组成题集，或按「待攻克 / 久未练」条件一键智能快组。</p>
              <div className="ps-empty-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => onGoPickInLibrary?.(null, filterSubject || subjectTabs[0])}
                >
                  <Plus size={15} /> 去错题库挑题组卷
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => onOpenSmartPick?.(filterSubject || subjectTabs[0])}
                >
                  <Wand2 size={15} /> ✨ 智能快组
                </button>
              </div>
            </div>
          ) : detailLoading && !detail ? (
            <div className="ps-center-hint"><Loader2 size={22} className="spin" /> 正在加载题集详情…</div>
          ) : detailErr ? (
            <div className="ps-error-bar"><AlertCircle size={15} /> {detailErr}</div>
          ) : mode === 'train' && session && activeTrainProblem ? (
            /* ========== 模式 B：沉浸式逐题训练 ========== */
            <div className="ps-train">
              <div className="ps-train-topbar">
                <button type="button" className="btn-ghost ps-btn-sm" onClick={exitTrainingToOverview}>
                  <ChevronLeft size={15} /> 返回总览
                </button>
                <div className="ps-train-title">
                  <span>第 {session.round_no} 轮</span>
                  <strong>{detail.name}</strong>
                  <span className="ps-muted">（{trainIndex + 1} / {validItems.length}）</span>
                </div>
                <div className="ps-train-tools">
                  {!timerHidden && (
                    <span className={'ps-timer' + (timerPaused ? ' paused' : '')}>
                      <Clock size={13} /> {formatDuration(elapsedSec)}
                    </span>
                  )}
                  <button
                    type="button"
                    className="ps-icon-btn"
                    onClick={() => setTimerPaused((v) => !v)}
                    title={timerPaused ? '继续计时' : '暂停计时'}
                  >
                    {timerPaused ? <Play size={14} /> : <Pause size={14} />}
                  </button>
                  <button
                    type="button"
                    className="ps-icon-btn"
                    onClick={() => setTimerHidden((v) => !v)}
                    title={timerHidden ? '显示计时器' : '隐藏计时器'}
                  >
                    {timerHidden ? <Eye size={14} /> : <EyeOff size={14} />}
                  </button>
                  <button
                    type="button"
                    className="btn-primary ps-btn-sm"
                    onClick={handleFinishRound}
                    disabled={actionBusy}
                  >
                    结束本轮结算
                  </button>
                </div>
              </div>

              <div className="ps-train-jumpbar">
                {validItems.map((it, i) => {
                  const ans = session.answers?.[it.file_path];
                  const cls = ans?.result === 'correct'
                    ? 'correct'
                    : ans?.result === 'wrong'
                      ? 'wrong'
                      : 'todo';
                  return (
                    <button
                      key={it.file_path}
                      type="button"
                      className={`ps-jump-pill ${cls}${i === trainIndex ? ' active' : ''}`}
                      onClick={() => setTrainIndex(i)}
                      title={`第 ${i + 1} 题`}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>

              <div className="ps-train-workspace">
                <div className="ps-train-left">
                  <div
                    className="ps-train-img-box"
                    onClick={() =>
                      onOpenPreviewImage?.(
                        imageUrl(activeTrainItem.file_path),
                        activeTrainProblem.title || `第 ${trainIndex + 1} 题`
                      )
                    }
                    title="点击靠左悬浮查看大图（不遮挡右侧解析）"
                  >
                    <img
                      src={imageUrl(activeTrainItem.file_path)}
                      alt={activeTrainProblem.title || `第 ${trainIndex + 1} 题`}
                    />
                    <span className="ps-img-tip">点击悬浮看大图</span>
                  </div>

                  <div className="ps-train-meta-fold">
                    <button
                      type="button"
                      className="ps-fold-btn"
                      onClick={() => setShowTagsInTrain((v) => !v)}
                    >
                      {showTagsInTrain ? '收起考点提示 ▴' : '查看考点与难度 ▾'}
                    </button>
                    {showTagsInTrain && (
                      <div className="ps-train-tags">
                        <span className="ps-diff-label">
                          难度 {'★'.repeat(activeTrainProblem.difficulty || 3)}
                        </span>
                        {(activeTrainProblem.tags || []).map((t) => (
                          <span key={t} className="ps-tag-chip">{t}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="ps-train-right">
                  <div className="ps-spoiler-card">
                    <div className="ps-spoiler-actions">
                      <button
                        type="button"
                        className={'btn-ghost ps-btn-sm' + (showHint ? ' ps-active-hint' : '')}
                        onClick={() => setShowHint((v) => !v)}
                        disabled={activeHints.length === 0}
                      >
                        💡 {showHint ? '隐藏思路提示' : '看思路提示'}
                      </button>
                      <button
                        type="button"
                        className={'btn-ghost ps-btn-sm' + (showFullSolution ? ' ps-active-sol' : '')}
                        onClick={() => setShowFullSolution((v) => !v)}
                      >
                        {showFullSolution ? <EyeOff size={13} /> : <Eye size={13} />}
                        {showFullSolution ? '收起 AI 解析' : '展开完整 AI 解析'}
                      </button>
                      {AgentAPI && readSSEStream && KbMsgNode && (
                        <button
                          type="button"
                          className={'btn-ghost ps-btn-sm' + (showKbInTrain ? ' ps-active-sol' : '')}
                          onClick={() => setShowKbInTrain((v) => !v)}
                        >
                          ✨ {showKbInTrain ? '收起知识库对话' : '问知识库'}
                        </button>
                      )}
                    </div>

                    {!showHint && !showFullSolution && !showKbInTrain && (
                      <div className="ps-spoiler-mask">
                        <p>已隐藏解题思路与答案，防止剧透</p>
                        <span>先独立思考作答，再按需点开思路提示、完整解析或问知识库</span>
                      </div>
                    )}

                    {showHint && !showFullSolution && !showKbInTrain && (
                      <div className="ps-hint-box">
                        {activeHints.map((h, i) => (
                          <div key={i} className="ps-hint-row">
                            {h.label && <span className="ps-hint-label">{h.label}</span>}
                            <span>{h.text}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {showFullSolution && !showKbInTrain && (
                      <div className="ps-sol-box">
                        {activeTrainProblem.summary ? (
                          <AiSummaryView
                            summary={activeTrainProblem.summary}
                            collapsible={false}
                            showHeader={true}
                            resetKey={activeTrainItem.file_path}
                          />
                        ) : (
                          <div className="ps-center-hint">该题暂无 AI 解析</div>
                        )}
                      </div>
                    )}

                    {showKbInTrain && AgentAPI && readSSEStream && KbMsgNode && (
                      <div className="ps-kb-panel">
                        <ProblemKbChat
                          problem={activeTrainProblem}
                          API={API}
                          AgentAPI={AgentAPI}
                          readSSEStream={readSSEStream}
                          KbMsgNode={KbMsgNode}
                          compact={true}
                        />
                      </div>
                    )}
                  </div>

                  <div className="ps-judge-card">
                    <div className="ps-judge-row">
                      <button
                        type="button"
                        className={'ps-judge-btn correct' + (activeTrainAnswer?.result === 'correct' ? ' selected' : '')}
                        onClick={() => handleAnswer('correct')}
                      >
                        ✅ 已做对
                      </button>
                      <button
                        type="button"
                        className={'ps-judge-btn wrong' + (activeTrainAnswer?.result === 'wrong' ? ' selected' : '')}
                        onClick={() => handleAnswer('wrong')}
                      >
                        🔁 仍需巩固
                      </button>
                    </div>
                    <div className="ps-mastery-row">
                      <span className="ps-muted">同步掌握度：</span>
                      {['unfamiliar', 'practice', 'mastered'].map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={'ps-mastery-pill' + ((activeTrainProblem.mastery || 'unfamiliar') === m ? ' active' : '')}
                          onClick={() => handleMasteryTweak(m)}
                        >
                          <span className="ps-dot" style={{ background: MASTERY_LABELS[m].color }} />
                          {MASTERY_LABELS[m].label}
                        </button>
                      ))}
                      <span className="ps-muted ps-ml-auto">
                        已练 {activeTrainProblem.practice_count || 0} 次
                      </span>
                    </div>
                  </div>

                  <div className="ps-train-nav">
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setTrainIndex((i) => Math.max(0, i - 1))}
                      disabled={trainIndex <= 0}
                    >
                      <ChevronLeft size={15} /> 上一题
                    </button>
                    {trainIndex < validItems.length - 1 ? (
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => setTrainIndex((i) => Math.min(validItems.length - 1, i + 1))}
                      >
                        下一题 <ChevronRight size={15} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={handleFinishRound}
                        disabled={actionBusy}
                      >
                        完成本轮结算 <Award size={15} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : mode === 'summary' && summaryData ? (
            /* ========== 模式 C：本轮结算页 ========== */
            <div className="ps-summary">
              <div className="ps-summary-card">
                <div className="ps-summary-hero">
                  <Award size={36} className="ps-award-icon" />
                  <h2>第 {summaryData.session.round_no} 轮训练完成！</h2>
                  <p>{detail.name}</p>
                </div>
                <div className="ps-summary-stats">
                  <div className="ps-stat-box">
                    <span className="ps-stat-val">
                      {computeSetAccuracy(summaryData.session) ?? 0}%
                    </span>
                    <span className="ps-stat-label">正确率</span>
                  </div>
                  <div className="ps-stat-box">
                    <span className="ps-stat-val">
                      {summaryData.session.correct_count} / {summaryData.session.total_count}
                    </span>
                    <span className="ps-stat-label">已做对</span>
                  </div>
                  <div className="ps-stat-box">
                    <span className="ps-stat-val warn">
                      {summaryData.session.wrong_count}
                    </span>
                    <span className="ps-stat-label">仍需巩固</span>
                  </div>
                  <div className="ps-stat-box">
                    <span className="ps-stat-val">
                      {formatDuration(summaryData.session.duration_sec)}
                    </span>
                    <span className="ps-stat-label">本轮用时</span>
                  </div>
                </div>

                {summaryData.prev_session && (() => {
                  const prevAcc = computeSetAccuracy(summaryData.prev_session) ?? 0;
                  const curAcc = computeSetAccuracy(summaryData.session) ?? 0;
                  const diff = curAcc - prevAcc;
                  return (
                    <div className={'ps-delta-banner' + (diff >= 0 ? ' up' : ' down')}>
                      较第 {summaryData.prev_session.round_no} 轮（{prevAcc}%）
                      <strong>{diff >= 0 ? ` +${diff}% ↗` : ` ${diff}% ↘`}</strong>
                    </div>
                  );
                })()}

                <div className="ps-summary-actions">
                  {summaryData.wrong_file_paths?.length > 0 && (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => handleCreateRetrySet(summaryData.session.id)}
                      disabled={actionBusy}
                    >
                      🎯 将这 {summaryData.wrong_file_paths.length} 道待巩固题生成二刷题集
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => startTraining(detail, true)}
                    disabled={actionBusy}
                  >
                    <RotateCcw size={14} /> 再练一轮
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setMode('overview')}
                  >
                    返回题集总览
                  </button>
                </div>
              </div>
            </div>
          ) : detail ? (
            /* ========== 模式 A：题集总览与历史轮次 ========== */
            <div className="ps-overview">
              <div className="ps-ov-header">
                <div className="ps-ov-title-area">
                  {editingMeta ? (
                    <div className="ps-edit-meta">
                      <input
                        type="text"
                        className="ps-text-input"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="题集名称"
                      />
                      <input
                        type="text"
                        className="ps-text-input"
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        placeholder="备注（可选）"
                      />
                      <button type="button" className="btn-primary ps-btn-xs" onClick={handleSaveMeta}>
                        <Check size={13} /> 保存
                      </button>
                      <button type="button" className="btn-ghost ps-btn-xs" onClick={() => setEditingMeta(false)}>
                        取消
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="ps-ov-title-row">
                        <span className="ps-subj-badge lg">{detail.subject || '综合'}</span>
                        <h2>{detail.name}</h2>
                        <span className={`ps-src-badge ${(SOURCE_META[detail.source_type] || SOURCE_META.manual).cls}`}>
                          {(SOURCE_META[detail.source_type] || SOURCE_META.manual).label}
                        </span>
                        <button
                          type="button"
                          className="ps-icon-btn"
                          onClick={() => {
                            setEditName(detail.name || '');
                            setEditDesc(detail.description || '');
                            setEditingMeta(true);
                          }}
                          title="重命名或编辑备注"
                        >
                          <Edit3 size={14} />
                        </button>
                      </div>
                      {detail.description && <p className="ps-ov-desc">{detail.description}</p>}
                      <div className="ps-ov-meta">
                        <span>共 {detail.valid_item_count} 道有效题</span>
                        <span>创建于 {String(detail.created_at || '').slice(0, 16)}</span>
                        {detail.last_practiced_at && (
                          <span>最近训练 {String(detail.last_practiced_at).slice(0, 16)}</span>
                        )}
                      </div>
                    </>
                  )}
                </div>

                <div className="ps-ov-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => startTraining(detail, false)}
                    disabled={actionBusy || detail.valid_item_count === 0}
                  >
                    <Play size={14} />
                    {detail.active_session
                      ? `继续第 ${detail.active_session.round_no} 轮`
                      : '开始训练'}
                  </button>
                  {detail.sessions && detail.sessions.length > 0 && (
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => startTraining(detail, true)}
                      disabled={actionBusy || detail.valid_item_count === 0}
                    >
                      <RotateCcw size={14} /> 再来一轮
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setPrintOpen(true)}
                    disabled={detail.valid_item_count === 0}
                  >
                    <Printer size={14} /> 打印 / PDF
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => onGoPickInLibrary?.(detail.id, detail.subject)}
                  >
                    <Plus size={14} /> 追加题目
                  </button>
                  <button
                    type="button"
                    className="btn-ghost ps-danger-btn"
                    onClick={() => setConfirmDeleteId(detail.id)}
                    title="删除题集（不影响原错题）"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {detail.missing_item_count > 0 && (
                <div className="ps-missing-banner">
                  <span>
                    <AlertCircle size={14} /> 有 {detail.missing_item_count} 道原错题已从错题库删除
                  </span>
                  <button type="button" className="btn-ghost ps-btn-xs" onClick={handleCleanupMissing}>
                    一键清理失效题
                  </button>
                </div>
              )}

              {/* 多轮历史条 */}
              {detail.sessions && detail.sessions.length > 0 && (
                <div className="ps-rounds-section">
                  <div className="ps-rounds-head">
                    <span>训练轮次历史（共 {detail.sessions.length} 轮）</span>
                    {selectedSession && selectedSession.wrong_count > 0 && (
                      <button
                        type="button"
                        className="ps-retry-btn"
                        onClick={() => handleCreateRetrySet(selectedSession.id)}
                        disabled={actionBusy}
                      >
                        🎯 将第 {selectedSession.round_no} 轮错题生成二刷集（{selectedSession.wrong_count} 题）
                      </button>
                    )}
                  </div>
                  <div className="ps-rounds-strip">
                    {detail.sessions.map((s) => {
                      const acc = computeSetAccuracy(s);
                      const isSel = selectedSession?.id === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={'ps-round-chip' + (isSel ? ' active' : '')}
                          onClick={() => setSelectedRoundId(s.id)}
                        >
                          <strong>第 {s.round_no} 轮</strong>
                          <span className="ps-muted">{shortDate(s.finished_at || s.started_at)}</span>
                          <span>
                            {s.status === 'in_progress'
                              ? `进行中 ${s.answered_count}/${s.total_count}`
                              : `${s.correct_count}/${s.total_count}${acc !== null ? ` · ${acc}%` : ''}`}
                          </span>
                          <span className="ps-muted">{formatDuration(s.duration_sec)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 题集有序清单 */}
              <div className="ps-items-list">
                {(detail.items || []).map((it, idx) => {
                  if (it.is_missing || !it.problem) {
                    return (
                      <div key={it.file_path} className="ps-item-row missing">
                        <span className="ps-item-num">#{idx + 1}</span>
                        <span className="ps-missing-text">原题已从错题库删除（{it.file_path}）</span>
                        <button
                          type="button"
                          className="ps-icon-btn"
                          onClick={() => handleRemoveItem(it.file_path)}
                          title="移出题集"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  }
                  const p = it.problem;
                  const ans = selectedSession?.answers?.[it.file_path];
                  const mMeta = MASTERY_LABELS[p.mastery] || MASTERY_LABELS.unfamiliar;
                  return (
                    <div
                      key={it.file_path}
                      className="ps-item-row"
                      onClick={() =>
                        onOpenDetail?.(
                          p,
                          validItems.map((vi) => vi.problem)
                        )
                      }
                    >
                      <span className="ps-item-num">#{idx + 1}</span>
                      <img src={imageUrl(it.file_path)} alt={p.title} className="ps-item-thumb" loading="lazy" />
                      <div className="ps-item-info">
                        <div className="ps-item-title">{p.title || '未命名题目'}</div>
                        <div className="ps-item-meta">
                          <span className="ps-item-mastery">
                            <span className="ps-dot" style={{ background: mMeta.color }} />
                            {mMeta.label}
                          </span>
                          <span>{'★'.repeat(p.difficulty || 3)}</span>
                          <span className="ps-muted">练 {p.practice_count || 0} 次</span>
                          {(p.tags || []).slice(0, 3).map((t) => (
                            <span key={t} className="ps-mini-tag">{t}</span>
                          ))}
                        </div>
                      </div>
                      {ans ? (
                        <span className={'ps-ans-badge ' + ans.result}>
                          {ans.result === 'correct' ? '✅ 已做对' : '🔁 待巩固'}
                        </span>
                      ) : selectedSession ? (
                        <span className="ps-ans-badge todo">未作答</span>
                      ) : null}
                      <div className="ps-item-ops" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="ps-icon-btn"
                          disabled={idx === 0}
                          onClick={() => handleMoveItem(idx, -1)}
                          title="上移"
                        >
                          <ArrowUp size={14} />
                        </button>
                        <button
                          type="button"
                          className="ps-icon-btn"
                          disabled={idx === (detail.items.length - 1)}
                          onClick={() => handleMoveItem(idx, 1)}
                          title="下移"
                        >
                          <ArrowDown size={14} />
                        </button>
                        <button
                          type="button"
                          className="ps-icon-btn danger"
                          onClick={() => handleRemoveItem(it.file_path)}
                          title="从题集中移出（不删原错题）"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>
      </div>

      {/* 删除确认弹窗 */}
      {confirmDeleteId && (
        <div className="modal-overlay" onClick={() => setConfirmDeleteId(null)}>
          <div className="ps-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <h3>确认删除该题集？</h3>
            <p>将一并删除该题集的多轮训练记录，但<strong>不会删除</strong>错题库中的原错题。</p>
            <div className="ps-confirm-actions">
              <button type="button" className="btn-ghost" onClick={() => setConfirmDeleteId(null)}>取消</button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => handleDeleteSet(confirmDeleteId)}
                disabled={actionBusy}
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* A4 打印 / 导出 PDF 预览 */}
      <PracticePrintSheet
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        practiceSet={detail}
        studentName={studentName}
        imageUrl={imageUrl}
        AiSummaryView={AiSummaryView}
      />
    </div>
  );
}
