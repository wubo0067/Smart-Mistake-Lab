import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Loader2,
  Trash2,
  Upload,
  RotateCw,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  BarChart3,
  ClipboardCheck,
  AlertCircle,
  BookOpen,
  X,
  Inbox,
  Check,
  Settings,
} from 'lucide-react';
import {
  VERDICT_META,
  BASIS_META,
  QUESTION_TYPE_META,
  STEP_STATUS_META,
  buildDefaultPaperTitle,
  movePageItem,
  formatTeacherCommentSections,
  summarizeQuestionsByPage,
  formatHomeworkAccuracyDisplay,
  canStartHomeworkGrading,
} from '../utils/homeworkGrading.js';
import { HomeworkCropImportModal } from './HomeworkCropImportModal.jsx';

const MAX_HW_PAGES = 20;
const MAX_HW_LONG_SIDE = 2200;
const MAX_HW_RAW_BYTES = 2 * 1024 * 1024;
const MAX_HW_REF_CHARS = 8000;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function loadAndCompressImageFile(file, maxSide = MAX_HW_LONG_SIDE, quality = 0.88) {
  return readFileAsDataUrl(file).then(
    (dataUrl) =>
      new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const nw = img.naturalWidth || 0;
          const nh = img.naturalHeight || 0;
          const longSide = Math.max(nw, nh);
          const needResize = longSide > maxSide;
          const needReencode = (file.size || 0) > MAX_HW_RAW_BYTES;
          if (!nw || !nh || (!needResize && !needReencode)) {
            resolve(dataUrl);
            return;
          }
          const scale = needResize ? maxSide / longSide : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(nw * scale));
          canvas.height = Math.max(1, Math.round(nh * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      })
  );
}

function rotateDataUrl90(dataUrl, quarterTurns) {
  const turns = ((quarterTurns % 4) + 4) % 4;
  if (turns === 0) return Promise.resolve(dataUrl);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const swap = turns % 2 === 1;
      const canvas = document.createElement('canvas');
      canvas.width = swap ? img.naturalHeight : img.naturalWidth;
      canvas.height = swap ? img.naturalWidth : img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('浏览器不支持图片旋转处理'));
        return;
      }
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((turns * Math.PI) / 2);
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('旋转作业卷图片失败，请重新上传该页'));
    img.src = dataUrl;
  });
}

export function HomeworkGradingTab({
  API,
  subjects = [],
  activeSubject = '数学',
  effectiveHomeworkDir = '',
  imageDir = '',
  AiSummaryMarkdown,
  onOpenPreviewImage,
  onGoConfig,
  onMistakeImported,
}) {
  const subjectList = useMemo(() => {
    const names = (subjects || [])
      .map((s) => (typeof s === 'string' ? s : s?.name))
      .filter((x) => typeof x === 'string' && x.trim().length > 0);
    return Array.from(new Set(names.length > 0 ? names : ['数学', '物理', '化学']));
  }, [subjects]);

  const [view, setView] = useState('create'); // 'create' | 'detail' | 'analytics'
  const [papers, setPapers] = useState([]);
  const [papersLoading, setPapersLoading] = useState(false);
  const [filterSubject, setFilterSubject] = useState('');
  const [filterQuery, setFilterQuery] = useState('');

  // 新建批改区（每次进入均强制重新选择科目，禁止继承上次或全局科目）
  const [formSubject, setFormSubject] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [formReference, setFormReference] = useState('');
  const [formRefOpen, setFormRefOpen] = useState(false);
  const [draftPages, setDraftPages] = useState([]); // { id, data_url, file_name, rotation }
  const [grading, setGrading] = useState(false);
  const [formError, setFormError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);

  // 批改详情对照视图
  const [activePaperId, setActivePaperId] = useState(null);
  const [paperDetail, setPaperDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activePageIdx, setActivePageIdx] = useState(1);
  const [pageRotation, setPageRotation] = useState(0);
  const [activeQId, setActiveQId] = useState(null);
  const [pageScope, setPageScope] = useState('current_page'); // 'current_page' | 'all_pages'
  const [qFilter, setQFilter] = useState('all'); // 'all' | 'wrong_only' | 'needs_review' | 'choice' | 'blank' | 'solution'
  const [refDraft, setRefDraft] = useState('');
  const [refOpen, setRefOpen] = useState(false);
  const [savingRef, setSavingRef] = useState(false);
  const [regrading, setRegrading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [cropTargetQ, setCropTargetQ] = useState(null);
  const [toast, setToast] = useState('');
  const questionCardRefs = useRef({});
  const suppressPageScrollRef = useRef(false);

  // 历史分析
  const [analyticsSubject, setAnalyticsSubject] = useState('');
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  function flash(msg) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3000);
  }

  async function loadPapers() {
    setPapersLoading(true);
    try {
      const res = await API.listHomeworkPapers();
      setPapers(res.papers || []);
      return res.papers || [];
    } catch (e) {
      flash(`加载历史作业卷失败：${e.message}`);
      return [];
    } finally {
      setPapersLoading(false);
    }
  }

  async function loadPaperDetail(paperId) {
    setDetailLoading(true);
    try {
      const res = await API.getHomeworkPaper(paperId);
      const p = res.paper || null;
      setPaperDetail(p);
      setActivePaperId(paperId);
      setActivePageIdx(p?.pages?.[0]?.page_index || 1);
      setPageRotation(0);
      setActiveQId(null);
      setPageScope('current_page');
      setQFilter('all');
      setRefDraft(p?.grading_reference || '');
      setRefOpen(Boolean(p?.grading_reference));
      setView('detail');
    } catch (e) {
      flash(`读取作业卷详情失败：${e.message}`);
    } finally {
      setDetailLoading(false);
    }
  }

  async function loadAnalytics(subj = analyticsSubject) {
    setAnalyticsLoading(true);
    try {
      const data = await API.getHomeworkAnalytics(subj);
      setAnalytics(data);
    } catch (e) {
      flash(`加载历史分析失败：${e.message}`);
    } finally {
      setAnalyticsLoading(false);
    }
  }

  function resetCreateSubject(resetTitle = false) {
    setFormSubject('');
    setFormError('');
    if (resetTitle || !titleTouched) {
      setTitleTouched(false);
      setFormTitle('');
    }
  }

  useEffect(() => {
    loadPapers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!titleTouched) {
      setFormTitle(formSubject ? buildDefaultPaperTitle(formSubject) : '');
    }
  }, [formSubject, titleTouched]);

  useEffect(() => {
    if (view === 'analytics') {
      loadAnalytics(analyticsSubject);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, analyticsSubject]);

  // 在「新建批改」视图下监听全局 Ctrl+V 连续粘贴多张作业卷照片
  useEffect(() => {
    if (view !== 'create') return undefined;
    const onPaste = async (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files = [];
      for (const it of items) {
        if (it.type && it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length === 0) return;
      e.preventDefault();
      await appendFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  async function appendFiles(fileList) {
    const valid = Array.from(fileList || []).filter((f) => f && f.type.startsWith('image/'));
    if (valid.length === 0) return;
    if (draftPages.length >= MAX_HW_PAGES) {
      setFormError(`单份作业卷最多支持 ${MAX_HW_PAGES} 页图片`);
      return;
    }
    const allowCount = MAX_HW_PAGES - draftPages.length;
    const toLoad = valid.slice(0, allowCount);
    setFormError('');
    try {
      const loaded = await Promise.all(
        toLoad.map(async (f, i) => ({
          id: `${Date.now()}-${i}-${Math.random()}`,
          data_url: await loadAndCompressImageFile(f),
          file_name: f.name || `paste_${Date.now()}.png`,
          rotation: 0,
        }))
      );
      setDraftPages((prev) => [...prev, ...loaded]);
      if (valid.length > allowCount) {
        flash(`已添加 ${loaded.length} 张（超出 ${MAX_HW_PAGES} 页上限的部分已忽略）`);
      } else {
        flash(`已添加 ${loaded.length} 张图片`);
      }
    } catch (e) {
      setFormError(e.message || '读取图片失败');
    }
  }

  async function handleStartGrading() {
    const cleanSubject = formSubject.trim();
    if (!cleanSubject) {
      setFormError('请先选择作业卷所属科目');
      return;
    }
    if (draftPages.length === 0) {
      setFormError('请先上传或 Ctrl+V 粘贴至少 1 张作业卷图片');
      return;
    }
    if (formReference.trim().length > MAX_HW_REF_CHARS) {
      setFormError(`参考答案/评分细则最多支持 ${MAX_HW_REF_CHARS} 字，请精简后再批改`);
      return;
    }
    setGrading(true);
    setFormError('');
    try {
      const pagesPayload = await Promise.all(
        draftPages.map(async (pg) => ({
          file_name: pg.file_name,
          data_url: await rotateDataUrl90(pg.data_url, pg.rotation),
        }))
      );
      const res = await API.createAndGradeHomework({
        subject: cleanSubject,
        title: formTitle.trim() || buildDefaultPaperTitle(cleanSubject),
        grading_reference: formReference.trim(),
        pages: pagesPayload,
      });
      await loadPapers();
      if (res.paper) {
        setPaperDetail(res.paper);
        setActivePaperId(res.paper.id);
        setActivePageIdx(res.paper.pages?.[0]?.page_index || 1);
        setPageScope('current_page');
        setQFilter('all');
        setRefDraft(res.paper.grading_reference || '');
        setRefOpen(Boolean(res.paper.grading_reference));
        setDraftPages([]);
        setFormReference('');
        setFormRefOpen(false);
        resetCreateSubject(true);
        setView('detail');
        if (res.error) {
          flash(`原卷已保存，但 AI 批改失败：${res.error}`);
        } else {
          flash(`🎉 批改完成！共识别 ${res.paper.total_questions} 道题`);
        }
      }
    } catch (e) {
      setFormError(e.message || '提交批改失败');
    } finally {
      setGrading(false);
    }
  }

  async function handleRegrade() {
    if (!paperDetail) return;
    setRegrading(true);
    try {
      const res = await API.regradeHomeworkPaper(paperDetail.id);
      if (res.paper) setPaperDetail(res.paper);
      await loadPapers();
      if (res.error) {
        flash(`重新批改失败：${res.error}`);
      } else {
        flash('重新批改完成');
      }
    } catch (e) {
      const msg = String(e?.message || '');
      if (msg.includes('正在批改中')) {
        flash('⏳ 该作业卷正在批改中，请稍候');
      } else {
        flash(`重新批改失败：${msg}`);
      }
    } finally {
      setRegrading(false);
    }
  }

  async function handleSaveReference(andRegrade = false) {
    if (!paperDetail) return;
    if (refDraft.trim().length > MAX_HW_REF_CHARS) {
      flash(`参考材料最多支持 ${MAX_HW_REF_CHARS} 字`);
      return;
    }
    setSavingRef(true);
    try {
      const res = await API.updateHomeworkPaper(paperDetail.id, {
        grading_reference: refDraft.trim(),
      });
      if (res.paper) {
        setPaperDetail(res.paper);
        setRefDraft(res.paper.grading_reference || '');
      }
      await loadPapers();
      if (andRegrade) {
        setSavingRef(false);
        await handleRegrade();
        return;
      }
      flash('已保存参考答案/评分细则');
    } catch (e) {
      flash(`保存参考材料失败：${e.message}`);
    } finally {
      setSavingRef(false);
    }
  }

  async function handleConfirmReview(questionId) {
    if (!paperDetail) return;
    try {
      const res = await API.updateHomeworkQuestion(paperDetail.id, questionId, {
        confirm_review: true,
      });
      setPaperDetail(res.paper);
      await loadPapers();
      flash('✓ 已确认本题判定并计入正确率');
    } catch (e) {
      flash(`确认失败：${e.message}`);
    }
  }

  async function handleManualVerdict(questionId, nextVerdict) {
    if (!paperDetail) return;
    try {
      const res = await API.updateHomeworkQuestion(paperDetail.id, questionId, {
        manual_verdict: nextVerdict,
      });
      setPaperDetail(res.paper);
      await loadPapers();
      flash('已更新人工判定并重算正确率');
    } catch (e) {
      flash(`改判失败：${e.message}`);
    }
  }

  async function handleDeletePaper(deleteFiles) {
    if (!paperDetail) return;
    try {
      await API.deleteHomeworkPaper(paperDetail.id, deleteFiles);
      setConfirmDelete(false);
      setPaperDetail(null);
      setActivePaperId(null);
      await loadPapers();
      resetCreateSubject(true);
      setView('create');
      flash('已删除该份作业卷记录');
    } catch (e) {
      flash(`删除失败：${e.message}`);
    }
  }

  async function handleConfirmImportMistake(payload) {
    if (!paperDetail || !cropTargetQ) return;
    const res = await API.importHomeworkQuestionToMistake(paperDetail.id, cropTargetQ.id, payload);
    setPaperDetail(res.paper);
    if (res.already_imported) {
      flash('ℹ️ 该题已在错题库中，无需重复收入');
    } else {
      onMistakeImported?.(paperDetail.subject);
      flash('✅ 已收入错题库！');
    }
  }

  const filteredPapers = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return papers.filter((p) => {
      if (filterSubject && p.subject !== filterSubject) return false;
      if (q && !String(p.title || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [papers, filterSubject, filterQuery]);

  const allPaperQuestions = useMemo(() => paperDetail?.questions || [], [paperDetail]);

  const pageStatsMap = useMemo(
    () => summarizeQuestionsByPage(allPaperQuestions, paperDetail?.pages || []),
    [allPaperQuestions, paperDetail]
  );

  const scopedQuestions = useMemo(() => {
    if (pageScope === 'current_page') {
      return allPaperQuestions.filter((q) => Number(q.page_index) === Number(activePageIdx));
    }
    return allPaperQuestions;
  }, [allPaperQuestions, pageScope, activePageIdx]);

  const scopedNeedsReviewCount = useMemo(
    () =>
      scopedQuestions.filter((q) =>
        Boolean(q.pending_review ?? (q.needs_review && !q.review_confirmed && !q.manual_verdict))
      ).length,
    [scopedQuestions]
  );

  const filteredQuestions = useMemo(() => {
    if (qFilter === 'all') return scopedQuestions;
    if (qFilter === 'wrong_only') {
      return scopedQuestions.filter((q) => q.effective_verdict === 'wrong' || q.effective_verdict === 'partial');
    }
    if (qFilter === 'needs_review') {
      return scopedQuestions.filter((q) =>
        Boolean(q.pending_review ?? (q.needs_review && !q.review_confirmed && !q.manual_verdict))
      );
    }
    return scopedQuestions.filter((q) => q.question_type === qFilter);
  }, [scopedQuestions, qFilter]);

  const commentSections = useMemo(
    () => formatTeacherCommentSections(paperDetail?.teacher_comment || ''),
    [paperDetail]
  );

  const scopedWrongOrPartialCount = useMemo(
    () => scopedQuestions.filter((q) => q.effective_verdict === 'wrong' || q.effective_verdict === 'partial').length,
    [scopedQuestions]
  );

  const totalWrongOrPartialCount = useMemo(
    () => allPaperQuestions.filter((q) => q.effective_verdict === 'wrong' || q.effective_verdict === 'partial').length,
    [allPaperQuestions]
  );

  const currentPageTotal = pageStatsMap.get(Number(activePageIdx))?.total || 0;

  // 在「查看全卷」模式下，翻动左侧卷面页码时自动平滑滚动定位并高亮该页第一题
  useEffect(() => {
    if (view !== 'detail' || pageScope !== 'all_pages') return;
    if (suppressPageScrollRef.current) {
      suppressPageScrollRef.current = false;
      return;
    }
    const firstOnPage = filteredQuestions.find((q) => Number(q.page_index) === Number(activePageIdx));
    if (!firstOnPage) return;
    setActiveQId(firstOnPage.id);
    const el = questionCardRefs.current[firstOnPage.id];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePageIdx, pageScope, view]);

  const orderedPageIndices = useMemo(
    () => (paperDetail?.pages || []).map((p) => Number(p.page_index)),
    [paperDetail]
  );

  function goRelativePage(delta) {
    const pos = orderedPageIndices.indexOf(Number(activePageIdx));
    if (pos < 0) return;
    const nextPos = pos + delta;
    if (nextPos < 0 || nextPos >= orderedPageIndices.length) return;
    setActivePageIdx(orderedPageIndices[nextPos]);
    setPageRotation(0);
  }

  const activePagePos = orderedPageIndices.indexOf(Number(activePageIdx));
  const hasPrevPage = activePagePos > 0;
  const hasNextPage = activePagePos >= 0 && activePagePos < orderedPageIndices.length - 1;

  const activePageObj = useMemo(
    () => (paperDetail?.pages || []).find((p) => p.page_index === activePageIdx) || paperDetail?.pages?.[0] || null,
    [paperDetail, activePageIdx]
  );

  const cropPageObj = useMemo(() => {
    if (!paperDetail || !cropTargetQ) return null;
    return (paperDetail.pages || []).find((p) => p.page_index === cropTargetQ.page_index) || paperDetail.pages?.[0] || null;
  }, [paperDetail, cropTargetQ]);

  return (
    <div className="panel ps-panel">
      <div className="ps-layout">
        {/* 左侧：作业卷历史列表 */}
        <aside className="ps-sidebar">
          <div className="ps-sidebar-head">
            <div className="ps-sidebar-title">
              <ClipboardCheck size={16} /> 批改历史
            </div>
            <div className="ps-sidebar-actions">
              <button
                type="button"
                className={'ps-mini-btn' + (view === 'analytics' ? ' primary' : '')}
                onClick={() => setView('analytics')}
                title="查看历次作业趋势与薄弱知识点"
              >
                <BarChart3 size={12} /> 分析
              </button>
              <button
                type="button"
                className={'ps-mini-btn' + (view === 'create' ? ' primary' : '')}
                onClick={() => {
                  setView('create');
                  setActivePaperId(null);
                  resetCreateSubject(false);
                }}
                title="上传新作业卷进行批改"
              >
                <Plus size={12} /> 改卷
              </button>
            </div>
          </div>

          <div className="ps-sidebar-search">
            <Search size={13} className="ps-search-icon" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="搜索作业卷名称…"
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
            {subjectList.map((s) => (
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

          <div className="ps-set-list">
            {papersLoading && papers.length === 0 ? (
              <div className="ps-center-hint"><Loader2 size={16} className="spin" /> 加载历史中…</div>
            ) : filteredPapers.length === 0 ? (
              <div className="ps-empty-side">
                <BookOpen size={28} />
                <p>暂无作业卷批改记录</p>
                <span>在右侧上传或粘贴作业照片开始批改</span>
              </div>
            ) : (
              filteredPapers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={'ps-set-card' + (view === 'detail' && activePaperId === p.id ? ' active' : '')}
                  onClick={() => loadPaperDetail(p.id)}
                >
                  <div className="ps-set-card-top">
                    <span className="ps-set-card-name">{p.title}</span>
                    <span
                      className={
                        'ps-status-dot ' +
                        (p.status === 'done'
                          ? 'completed'
                          : p.status === 'error'
                            ? 'not-started'
                            : 'in-progress')
                      }
                      title={p.status === 'done' ? '已批改' : p.status === 'error' ? '批改失败' : '批改中'}
                    />
                  </div>
                  <div className="ps-set-card-badges">
                    <span className="ps-subj-badge">{p.subject}</span>
                    <span className="ps-muted">{p.page_count} 页</span>
                    {p.status === 'done' && (
                      <span className="ps-muted">{p.total_questions} 题</span>
                    )}
                    {p.status === 'done' && (p.needs_review_count || 0) > 0 && (
                      <span className="hw-vchip review">{p.needs_review_count} 待复核</span>
                    )}
                    {p.status === 'error' && (
                      <span style={{ color: 'var(--margin)', fontWeight: 700 }}>失败</span>
                    )}
                  </div>
                  {p.status === 'done' ? (
                    <div className="ps-set-progress-row">
                      <div className="ps-progress-bar">
                        <div className="ps-progress-fill" style={{ width: `${p.accuracy_rate}%` }} />
                      </div>
                      <span className="ps-progress-text">{formatHomeworkAccuracyDisplay(p)}</span>
                    </div>
                  ) : (
                    <div className="ps-set-card-date">{String(p.created_at || '').slice(5, 16)}</div>
                  )}
                </button>
              ))
            )}
          </div>
        </aside>

        {/* 右侧主区 */}
        <section className="ps-main">
          {toast && <div className="ps-toast">{toast}</div>}

          {view === 'create' && (
            /* ========== 视图 A：新建上传 / 粘贴整卷批改 ========== */
            <div className="hw-create">
              <div className="hw-create-head">
                <div>
                  <h2>📝 上传作业卷 · 初中老师 AI 精细批改</h2>
                  <p className="ps-muted">
                    整卷多图联合识别（选择、填空、解答题逐行核查步骤与扣分点），按科目自动归档至本地作业卷目录。
                  </p>
                </div>
                <div className={'hw-dir-chip' + (!formSubject ? ' pending' : '')} title={effectiveHomeworkDir}>
                  📁 归档：{effectiveHomeworkDir || '默认本地目录'}/{formSubject || '<请先选择科目>'}/
                  <button type="button" className="hw-link-btn" onClick={onGoConfig} title="修改作业卷目录">
                    <Settings size={12} />
                  </button>
                </div>
              </div>

              <div className="hw-form-grid">
                <div className={'ps-form-row hw-subject-row' + (!formSubject ? ' unselected' : '')}>
                  <label className="ps-form-label">
                    科目
                    {!formSubject && <span className="hw-required-pill">必选 · 请先选择科目</span>}
                  </label>
                  <div className="ps-pill-group">
                    {subjectList.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={'ps-pill' + (formSubject === s ? ' active' : '')}
                        onClick={() => {
                          setFormSubject(s);
                          setFormError((prev) => (prev.includes('科目') ? '' : prev));
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ps-form-row">
                  <label className="ps-form-label">作业卷名称</label>
                  <input
                    type="text"
                    className="ps-text-input"
                    value={formTitle}
                    onChange={(e) => { setFormTitle(e.target.value); setTitleTouched(true); }}
                    placeholder={formSubject ? '例如：八上数学二次函数周练' : '请先在左侧选择科目，将自动生成默认卷名（也可手动输入）'}
                  />
                </div>
              </div>

              <div className="hw-ref-box">
                <button
                  type="button"
                  className="hw-ref-toggle"
                  onClick={() => setFormRefOpen((v) => !v)}
                >
                  <span>📋 参考答案 / 评分细则 / 年级说明（可选，提供后以教师材料为准）</span>
                  <span className="ps-muted">{formRefOpen ? '收起' : formReference ? `已填 ${formReference.length} 字` : '展开填写'}</span>
                </button>
                {formRefOpen && (
                  <>
                    <textarea
                      className="hw-ref-textarea"
                      value={formReference}
                      onChange={(e) => setFormReference(e.target.value)}
                      placeholder="例如：八年级上册；第3题标准答案选C（2分）；解答题15(2)漏写单位不扣分，未检验增根扣一半…"
                    />
                    <div className="hw-ref-foot">
                      <span className={'hw-ref-count' + (formReference.trim().length > MAX_HW_REF_CHARS ? ' over' : '')}>
                        {formReference.trim().length} / {MAX_HW_REF_CHARS} 字（未填写时将标注为「AI 自解」）
                      </span>
                      {formReference && (
                        <button type="button" className="btn-ghost ps-btn-xs" onClick={() => setFormReference('')}>
                          清空
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div
                className={'hw-dropzone' + (dragOver ? ' drag-over' : '')}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  appendFiles(e.dataTransfer?.files);
                }}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={30} />
                <div className="hw-dropzone-title">
                  点击选择多张作业卷照片，拖拽到此处，或直接按 <kbd>Ctrl+V</kbd> 连续粘贴
                </div>
                <div className="ps-muted">支持 PNG / JPG / WebP；超过 4 页自动分批联合批改并汇总</div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    appendFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>

              {draftPages.length > 0 && (
                <div className="hw-draft-section">
                  <div className="hw-draft-head">
                    <span>已添加 <strong>{draftPages.length}</strong> 页（请确认顺序正确，批改时会按页序联合识别）</span>
                    <button
                      type="button"
                      className="btn-ghost ps-btn-xs"
                      onClick={() => setDraftPages([])}
                    >
                      清空全部
                    </button>
                  </div>
                  <div className="hw-draft-grid">
                    {draftPages.map((pg, idx) => (
                      <div key={pg.id} className="hw-draft-card">
                        <span className="hw-draft-badge">第 {idx + 1} 页</span>
                        <div className="hw-draft-thumb">
                          <img
                            src={pg.data_url}
                            alt={pg.file_name}
                            style={{ transform: `rotate(${pg.rotation * 90}deg)` }}
                          />
                        </div>
                        <div className="hw-draft-ops">
                          <button
                            type="button"
                            className="ps-icon-btn"
                            disabled={idx === 0}
                            onClick={() => setDraftPages((prev) => movePageItem(prev, idx, idx - 1))}
                            title="左移（提前一页）"
                          >
                            <ArrowLeft size={13} />
                          </button>
                          <button
                            type="button"
                            className="ps-icon-btn"
                            disabled={idx === draftPages.length - 1}
                            onClick={() => setDraftPages((prev) => movePageItem(prev, idx, idx + 1))}
                            title="右移（延后一页）"
                          >
                            <ArrowRight size={13} />
                          </button>
                          <button
                            type="button"
                            className="ps-icon-btn"
                            onClick={() =>
                              setDraftPages((prev) =>
                                prev.map((x) => (x.id === pg.id ? { ...x, rotation: (x.rotation + 1) % 4 } : x))
                              )
                            }
                            title="顺时针旋转 90°"
                          >
                            <RotateCw size={13} />
                          </button>
                          <button
                            type="button"
                            className="ps-icon-btn danger"
                            onClick={() => setDraftPages((prev) => prev.filter((x) => x.id !== pg.id))}
                            title="移除本页"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {formError && (
                <div className="ps-error-bar">
                  <AlertCircle size={14} /> {formError}
                </div>
              )}

              <div className="hw-create-foot">
                <button
                  type="button"
                  className="btn-primary hw-submit-btn"
                  disabled={!canStartHomeworkGrading({ subject: formSubject, pageCount: draftPages.length, grading })}
                  onClick={handleStartGrading}
                >
                  {grading ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      AI {formSubject}老师正在逐题批改中（约 20~60 秒，请勿关闭）…
                    </>
                  ) : !formSubject ? (
                    <>
                      <AlertCircle size={16} />
                      {draftPages.length > 0
                        ? `请先选择科目后再批改（已添 ${draftPages.length} 页）`
                        : '请先选择科目并添加作业卷'}
                    </>
                  ) : (
                    <>
                      <ClipboardCheck size={16} />
                      开始 AI {formSubject}老师批改（共 {draftPages.length} 页）
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {view === 'detail' && (detailLoading && !paperDetail ? (
            <div className="ps-center-hint"><Loader2 size={22} className="spin" /> 正在加载批改结果…</div>
          ) : paperDetail ? (
            /* ========== 视图 B：原卷多图对照批改详情 ========== */
            <div className="hw-detail">
              <div className="hw-detail-topbar">
                <div>
                  <div className="ps-ov-title-row">
                    <span className="ps-subj-badge lg">{paperDetail.subject}</span>
                    <h2>{paperDetail.title}</h2>
                    <span className="ps-muted">{paperDetail.page_count} 页 · {String(paperDetail.created_at || '').slice(0, 16)}</span>
                  </div>
                  <div className="ps-muted" style={{ marginTop: 4 }}>
                    📁 本地路径：{effectiveHomeworkDir}/{paperDetail.folder_rel_path}
                  </div>
                </div>
                <div className="ps-ov-actions">
                  <button
                    type="button"
                    className="btn-ghost ps-btn-sm"
                    onClick={handleRegrade}
                    disabled={regrading}
                  >
                    {regrading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                    {regrading ? '重改中…' : '重新批改'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost ps-btn-sm ps-danger-btn"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={14} /> 删除
                  </button>
                </div>
              </div>

              {paperDetail.status === 'error' && (
                <div className="ps-missing-banner">
                  <span><AlertCircle size={14} /> 上次批改失败：{paperDetail.error_message || '未知错误'}（原卷图片已安全保存）</span>
                  <button type="button" className="btn-primary ps-btn-xs" onClick={handleRegrade} disabled={regrading}>
                    立即重新批改
                  </button>
                </div>
              )}

              <div className="hw-ref-box">
                <button
                  type="button"
                  className="hw-ref-toggle"
                  onClick={() => setRefOpen((v) => !v)}
                >
                  <span>📋 教师参考答案与评分细则（重批自动复用）</span>
                  <span className="ps-muted">
                    {refOpen ? '收起' : paperDetail.grading_reference ? `已配置 ${paperDetail.grading_reference.length} 字` : '未配置（当前全卷按 AI 自解）'}
                  </span>
                </button>
                {refOpen && (
                  <>
                    <textarea
                      className="hw-ref-textarea"
                      value={refDraft}
                      onChange={(e) => setRefDraft(e.target.value)}
                      placeholder="填写参考答案、分步评分标准或年级/格式规定（最多 8000 字），保存后可重新批改复核…"
                    />
                    <div className="hw-ref-foot">
                      <span className={'hw-ref-count' + (refDraft.trim().length > MAX_HW_REF_CHARS ? ' over' : '')}>
                        {refDraft.trim().length} / {MAX_HW_REF_CHARS} 字
                      </span>
                      <div style={{ display: 'inline-flex', gap: 8 }}>
                        <button
                          type="button"
                          className="btn-ghost ps-btn-xs"
                          disabled={savingRef || refDraft.trim().length > MAX_HW_REF_CHARS}
                          onClick={() => handleSaveReference(false)}
                        >
                          {savingRef ? '保存中…' : '保存参考材料'}
                        </button>
                        <button
                          type="button"
                          className="btn-primary ps-btn-xs"
                          disabled={savingRef || regrading || refDraft.trim().length > MAX_HW_REF_CHARS}
                          onClick={() => handleSaveReference(true)}
                        >
                          保存并重新批改
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="hw-detail-split">
                {/* 左侧：原卷多图对照器 */}
                <div className="hw-pages-col">
                  <div className="hw-pages-strip">
                    {(paperDetail.pages || []).map((pg) => {
                      const pStat = pageStatsMap.get(Number(pg.page_index));
                      const pTotal = pStat?.total || 0;
                      const dotCls = pStat?.wrongCount > 0
                        ? 'wrong'
                        : pStat?.needsReviewCount > 0
                          ? 'review'
                          : pStat?.partialCount > 0
                            ? 'partial'
                            : pTotal > 0
                              ? 'ok'
                              : 'none';
                      return (
                        <button
                          key={pg.page_index}
                          type="button"
                          className={'hw-page-thumb' + (pg.page_index === activePageIdx ? ' active' : '')}
                          onClick={() => { setActivePageIdx(pg.page_index); setPageRotation(0); }}
                          title={
                            pTotal > 0
                              ? `第 ${pg.page_index} 页：共 ${pTotal} 题（错 ${pStat.wrongCount}，半对 ${pStat.partialCount}，待复核 ${pStat.needsReviewCount || 0}）`
                              : `第 ${pg.page_index} 页`
                          }
                        >
                          <img src={API.homeworkImageUrl(pg.file_path)} alt={`第 ${pg.page_index} 页`} />
                          <span className="hw-page-thumb-label">第 {pg.page_index} 页</span>
                          <span className="hw-page-thumb-meta">
                            <span className={`hw-page-dot ${dotCls}`} />
                            {pTotal > 0 ? `${pTotal}题` : '0题'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {activePageObj && (
                    <div className="hw-page-viewer">
                      <div className="hw-page-viewer-tools">
                        <div className="hw-page-nav-group">
                          <button
                            type="button"
                            className="ps-icon-btn"
                            disabled={!hasPrevPage}
                            onClick={() => goRelativePage(-1)}
                            title="上一页"
                          >
                            <ArrowLeft size={13} />
                          </button>
                          <span className="hw-page-nav-label">
                            第 {activePageObj.page_index} / {paperDetail.page_count} 页
                          </span>
                          <button
                            type="button"
                            className="ps-icon-btn"
                            disabled={!hasNextPage}
                            onClick={() => goRelativePage(1)}
                            title="下一页"
                          >
                            <ArrowRight size={13} />
                          </button>
                        </div>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button
                            type="button"
                            className="ps-icon-btn"
                            onClick={() => setPageRotation((r) => (r + 1) % 4)}
                            title="旋转 90°"
                          >
                            <RotateCw size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn-ghost ps-btn-xs"
                            onClick={() =>
                              onOpenPreviewImage?.(
                                API.homeworkImageUrl(activePageObj.file_path),
                                `${paperDetail.title} · 第 ${activePageObj.page_index} 页`,
                                (paperDetail.pages || []).map((p) => API.homeworkImageUrl(p.file_path)),
                                (paperDetail.pages || []).findIndex((p) => p.page_index === activePageObj.page_index)
                              )
                            }
                          >
                            悬浮放大看图
                          </button>
                        </div>
                      </div>
                      <div className="hw-page-img-frame">
                        <img
                          src={API.homeworkImageUrl(activePageObj.file_path)}
                          alt={`第 ${activePageObj.page_index} 页`}
                          style={{ transform: `rotate(${pageRotation * 90}deg)` }}
                          onClick={() =>
                            onOpenPreviewImage?.(
                              API.homeworkImageUrl(activePageObj.file_path),
                              `${paperDetail.title} · 第 ${activePageObj.page_index} 页`,
                              (paperDetail.pages || []).map((p) => API.homeworkImageUrl(p.file_path)),
                              (paperDetail.pages || []).findIndex((p) => p.page_index === activePageObj.page_index)
                            )
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* 右侧：整卷点评 + 逐题批改结果 */}
                <div className="hw-questions-col">
                  {paperDetail.status === 'done' && (
                    <div className="hw-summary-card">
                      <div className="hw-summary-stats">
                        <div className="hw-acc-ring">
                          <strong>{formatHomeworkAccuracyDisplay(paperDetail)}</strong>
                          <span>
                            {(paperDetail.judged_count ?? (paperDetail.total_questions - (paperDetail.needs_review_count || 0))) > 0 || (paperDetail.needs_review_count || 0) === 0
                              ? '正确率'
                              : '需人工复核'}
                          </span>
                        </div>
                        <div className="hw-count-chips">
                          <span className="hw-vchip correct">✅ {paperDetail.correct_count}</span>
                          <span className="hw-vchip partial">⚠️ {paperDetail.partial_count}</span>
                          <span className="hw-vchip wrong">❌ {paperDetail.wrong_count}</span>
                          <span className="hw-vchip blank">⚪ {paperDetail.blank_count}</span>
                          {(paperDetail.needs_review_count || 0) > 0 && (
                            <span className="hw-vchip review">🧐 待复核 {paperDetail.needs_review_count}</span>
                          )}
                        </div>
                        <span className="hw-blank-hint">
                          已判 {paperDetail.judged_count ?? Math.max(0, (paperDetail.total_questions || 0) - (paperDetail.needs_review_count || 0))} 题
                          {(paperDetail.needs_review_count || 0) > 0 ? ` · 待复核 ${paperDetail.needs_review_count} 题（确认前不计入正确率与薄弱点）` : ''}
                          {paperDetail.blank_count > 0 ? ` · 含 ${paperDetail.blank_count} 题未作答` : ''}
                        </span>
                      </div>
                      {commentSections.length > 0 && (
                        <div className="hw-teacher-comment">
                          <div className="hw-comment-title">👨‍🏫 初中{paperDetail.subject}老师点评</div>
                          <div className="hw-comment-sections">
                            {commentSections.map((sec, sIdx) => (
                              <div key={sIdx} className="hw-comment-section">
                                {sec.heading && (
                                  <div className="hw-comment-badge">{sec.heading}</div>
                                )}
                                <div className="hw-comment-paras">
                                  {sec.paragraphs.map((p, pIdx) => (
                                    <p key={pIdx} className="hw-comment-para">
                                      {p.lead && <strong className="hw-comment-lead">{p.lead}</strong>}
                                      <span>{p.text}</span>
                                    </p>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {paperDetail.weak_points?.length > 0 && (
                        <div className="hw-weak-box">
                          <div className="hw-weak-box-title">
                            🎯 重点薄弱考点（共 {paperDetail.weak_points.length} 项）
                          </div>
                          <div className="hw-weak-grid">
                            {paperDetail.weak_points.map((wp, idx) => (
                              <div key={`${wp}-${idx}`} className="hw-weak-pill">
                                <span className="hw-weak-idx">{idx + 1}</span>
                                <span className="hw-weak-text">{wp}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="hw-page-scope-bar">
                    <button
                      type="button"
                      className={'hw-scope-btn' + (pageScope === 'current_page' ? ' active' : '')}
                      onClick={() => setPageScope('current_page')}
                    >
                      📄 仅看当前页（第 {activePageIdx} 页 · {currentPageTotal} 题）
                    </button>
                    <button
                      type="button"
                      className={'hw-scope-btn' + (pageScope === 'all_pages' ? ' active' : '')}
                      onClick={() => setPageScope('all_pages')}
                    >
                      📚 查看全卷（共 {allPaperQuestions.length} 题）
                    </button>
                  </div>

                  <div className="ps-filter-pills">
                    {[
                      { id: 'all', label: `全部 (${scopedQuestions.length})` },
                      { id: 'wrong_only', label: `错题与半对 (${scopedWrongOrPartialCount})` },
                      ...(scopedNeedsReviewCount > 0 || (paperDetail?.needs_review_count || 0) > 0
                        ? [{ id: 'needs_review', label: `待复核 (${scopedNeedsReviewCount})` }]
                        : []),
                      { id: 'choice', label: '选择题' },
                      { id: 'blank', label: '填空题' },
                      { id: 'solution', label: '解答题' },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={'ps-chip' + (qFilter === f.id ? ' active' : '')}
                        onClick={() => setQFilter(f.id)}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="hw-q-list">
                    {filteredQuestions.map((q) => {
                      const isPendingReview = Boolean(
                        q.pending_review ?? (q.needs_review && !q.review_confirmed && !q.manual_verdict)
                      );
                      const fallbackVerdict = q.effective_verdict || q.manual_verdict || q.verdict || 'partial';
                      const vm = VERDICT_META[fallbackVerdict] || VERDICT_META.wrong;
                      const basisMeta = BASIS_META[q.basis] || BASIS_META.ai;
                      const isActive = q.id === activeQId;
                      return (
                        <div
                          key={q.id}
                          ref={(el) => {
                            if (el) questionCardRefs.current[q.id] = el;
                            else delete questionCardRefs.current[q.id];
                          }}
                          className={`hw-q-card ${isPendingReview ? 'review' : vm.cls}${isActive ? ' active' : ''}`}
                          onClick={() => {
                            setActiveQId(q.id);
                            if (Number(activePageIdx) !== Number(q.page_index)) {
                              suppressPageScrollRef.current = true;
                              setActivePageIdx(q.page_index);
                              setPageRotation(0);
                            }
                          }}
                        >
                          <div className="hw-q-head">
                            <span className="hw-q-no">第 {q.question_no} 题</span>
                            <span className="hw-q-type">{QUESTION_TYPE_META[q.question_type] || '解答题'}</span>
                            <span className="ps-muted">第 {q.page_index} 页</span>
                            <span className={`hw-basis-badge ${basisMeta.cls}`}>{basisMeta.label}</span>
                            {isPendingReview ? (
                              <span className="hw-verdict-badge review">
                                🧐 待复核（暂定：{vm.label}）
                              </span>
                            ) : (
                              <span className={`hw-verdict-badge ${vm.cls}`}>
                                {vm.icon} {vm.label}
                                {q.manual_verdict ? '（已改判）' : q.review_confirmed ? '（已确认）' : ''}
                              </span>
                            )}
                            <div className="hw-q-head-right" onClick={(e) => e.stopPropagation()}>
                              {q.imported_file_path ? (
                                <span className="hw-imported-badge">
                                  <Check size={12} /> 已入错题库
                                </span>
                              ) : (
                                (q.effective_verdict !== 'correct') && (
                                  <button
                                    type="button"
                                    className="hw-import-btn"
                                    disabled={isPendingReview}
                                    onClick={() => !isPendingReview && setCropTargetQ(q)}
                                    title={isPendingReview ? '请先确认或改判本题后再收入错题库' : '拖框裁图或整页收入错题库'}
                                  >
                                    <Inbox size={12} /> 收入错题库
                                  </button>
                                )
                              )}
                            </div>
                          </div>

                          {isPendingReview && (
                            <div className="hw-review-banner" onClick={(e) => e.stopPropagation()}>
                              <div>
                                <strong>🧐 本题需人工复核</strong>（暂未计入正确率与薄弱点，可在右下角直接改判或确认）：
                                {Array.isArray(q.review_reasons) && q.review_reasons.length > 0 && (
                                  <ul>
                                    {q.review_reasons.map((r, i) => <li key={i}>{r}</li>)}
                                  </ul>
                                )}
                              </div>
                              <button
                                type="button"
                                className="hw-confirm-btn"
                                onClick={() => handleConfirmReview(q.id)}
                                title={`采纳暂定判定「${vm.label}」并计入统计`}
                              >
                                ✓ 确认此判定
                              </button>
                            </div>
                          )}

                          {q.stem_excerpt && (
                            <div className="hw-q-stem">
                              <AiSummaryMarkdown text={q.stem_excerpt} />
                            </div>
                          )}

                          <div className="hw-ans-compare">
                            <div><strong>学生作答：</strong><span>{q.student_answer || '（未作答）'}</span></div>
                            <div>
                              <strong>标准答案：</strong>
                              <span>{q.standard_answer || '—'}</span>
                              <span className="hw-ans-basis-hint">
                                （{q.basis === 'reference' ? '教师提供' : q.basis === 'mixed' ? '混合依据' : 'AI 推导'}）
                              </span>
                              {q.reference_excerpt && (
                                <div className="hw-ref-excerpt">依据片段：{q.reference_excerpt}</div>
                              )}
                            </div>
                          </div>

                          {Array.isArray(q.step_checks) && q.step_checks.length > 0 && (
                            <div className="hw-steps-box">
                              <div className="hw-sub-label">步骤逐行核查</div>
                              {q.step_checks.map((sc, sIdx) => {
                                const sm = STEP_STATUS_META[sc.status] || STEP_STATUS_META.unknown;
                                return (
                                  <div key={sIdx} className={`hw-step-row ${sm.cls}`}>
                                    <span className="hw-step-icon">{sm.icon}</span>
                                    <div className="hw-step-body">
                                      <span>{sc.step}</span>
                                      {sc.comment && <span className="hw-step-comment">（{sc.comment}）</span>}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {Array.isArray(q.deduction_points) && q.deduction_points.length > 0 && (
                            <div className="hw-deduction-box">
                              <strong>扣分点：</strong>
                              <ul>
                                {q.deduction_points.map((dp, i) => <li key={i}>{dp}</li>)}
                              </ul>
                            </div>
                          )}

                          {q.analysis && (
                            <div className="hw-analysis-box">
                              <strong>错因与点拨：</strong>
                              <AiSummaryMarkdown text={q.analysis} />
                            </div>
                          )}

                          {q.model_solution && (
                            <details className="hw-model-sol" onClick={(e) => e.stopPropagation()}>
                              <summary>展开规范满分步骤示范</summary>
                              <div className="hw-model-sol-body">
                                <AiSummaryMarkdown text={q.model_solution} />
                              </div>
                            </details>
                          )}

                          <div className="hw-q-footer" onClick={(e) => e.stopPropagation()}>
                            <div className="hw-q-tags">
                              {(q.knowledge_points || []).map((kp) => (
                                <span key={kp} className="ps-mini-tag">{kp}</span>
                              ))}
                            </div>
                            <div className="hw-manual-pills" title="人工修正本题判定（实时重算正确率）">
                              <span className="ps-muted">改判：</span>
                              {['correct', 'partial', 'wrong', 'blank'].map((v) => (
                                <button
                                  key={v}
                                  type="button"
                                  className={'hw-mini-verdict' + (q.effective_verdict === v ? ` active ${v}` : '')}
                                  onClick={() => handleManualVerdict(q.id, v)}
                                >
                                  {VERDICT_META[v].icon}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {filteredQuestions.length === 0 && (
                      pageScope === 'current_page' ? (
                        <div className="hw-empty-page-card">
                          <div className="hw-empty-page-title">
                            {qFilter === 'wrong_only'
                              ? `✨ 第 ${activePageIdx} 页暂无错题或半对题！`
                              : `第 ${activePageIdx} 页在当前筛选下没有题目`}
                          </div>
                          <div className="hw-empty-page-actions">
                            {qFilter !== 'all' && currentPageTotal > 0 && (
                              <button
                                type="button"
                                className="ps-chip"
                                onClick={() => setQFilter('all')}
                              >
                                看本页全部（{currentPageTotal} 题）
                              </button>
                            )}
                            {totalWrongOrPartialCount > 0 && (
                              <button
                                type="button"
                                className="ps-chip active"
                                onClick={() => {
                                  setPageScope('all_pages');
                                  setQFilter('wrong_only');
                                }}
                              >
                                看全卷错题与半对（{totalWrongOrPartialCount} 题）
                              </button>
                            )}
                            <button
                              type="button"
                              className="ps-chip"
                              onClick={() => setPageScope('all_pages')}
                            >
                              切换到全卷
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="ps-center-hint">当前筛选下没有题目</div>
                      )
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : null)}

          {view === 'analytics' && (
            /* ========== 视图 C：历史趋势与薄弱知识点分析 ========== */
            <div className="hw-analytics">
              <div className="hw-detail-topbar">
                <h2>📊 作业卷批改历史分析</h2>
                <div className="ps-filter-pills">
                  <button
                    type="button"
                    className={'ps-chip' + (analyticsSubject === '' ? ' active' : '')}
                    onClick={() => setAnalyticsSubject('')}
                  >
                    全部学科
                  </button>
                  {subjectList.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={'ps-chip' + (analyticsSubject === s ? ' active' : '')}
                      onClick={() => setAnalyticsSubject(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              {analyticsLoading && !analytics ? (
                <div className="ps-center-hint"><Loader2 size={20} className="spin" /> 统计中…</div>
              ) : !analytics || analytics.paper_count === 0 ? (
                <div className="ps-empty-main">
                  <BarChart3 size={40} />
                  <h3>还没有已完成的批改记录</h3>
                  <p>批改完作业卷后，这里会自动生成正确率趋势、题型得分对比与高频薄弱知识点排行。</p>
                </div>
              ) : (
                <>
                  <div className="ps-summary-stats">
                    <div className="ps-stat-box">
                      <span className="ps-stat-val">{analytics.paper_count}</span>
                      <span className="ps-stat-label">累计批改卷数</span>
                    </div>
                    <div className="ps-stat-box">
                      <span className="ps-stat-val">{analytics.total_questions}</span>
                      <span className="ps-stat-label">累计批改题数</span>
                    </div>
                    <div className="ps-stat-box">
                      <span className="ps-stat-val">{analytics.avg_accuracy}%</span>
                      <span className="ps-stat-label">
                        综合正确率
                        {typeof analytics.paper_avg_accuracy === 'number' && (
                          <span className="ps-muted">（卷均 {analytics.paper_avg_accuracy}%）</span>
                        )}
                      </span>
                    </div>
                    <div className="ps-stat-box">
                      <span className="ps-stat-val warn">{analytics.weak_points?.length || 0}</span>
                      <span className="ps-stat-label">高频薄弱考点</span>
                    </div>
                  </div>

                  <div className="hw-an-grid">
                    <div className="hw-an-card">
                      <h3>历次作业正确率趋势（点击柱子跳转回看）</h3>
                      <div className="hw-trend-bars">
                        {(analytics.trend || []).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            className="hw-trend-col"
                            onClick={() => loadPaperDetail(t.id)}
                            title={`${t.title}（${t.date}）正确率 ${t.accuracy_rate}%`}
                          >
                            <span className="hw-trend-val">{t.accuracy_rate}%</span>
                            <div className="hw-trend-track">
                              <div className="hw-trend-fill" style={{ height: `${Math.max(4, t.accuracy_rate)}%` }} />
                            </div>
                            <span className="hw-trend-date">{t.date.slice(5)}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="hw-an-card">
                      <h3>题型正确率对比</h3>
                      <div className="hw-type-bars">
                        {['choice', 'blank', 'solution'].map((qt) => {
                          const st = analytics.by_type?.[qt] || { total: 0, accuracy: 0 };
                          return (
                            <div key={qt} className="hw-type-row">
                              <span className="hw-type-name">{QUESTION_TYPE_META[qt]}</span>
                              <div className="ps-progress-bar">
                                <div className="ps-progress-fill" style={{ width: `${st.accuracy}%` }} />
                              </div>
                              <span className="hw-type-stat">
                                {st.accuracy}% <span className="ps-muted">({st.total}题)</span>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="hw-an-card">
                    <h3>高频薄弱知识点 Top 12</h3>
                    {analytics.weak_points?.length === 0 ? (
                      <div className="ps-muted">暂无薄弱知识点统计</div>
                    ) : (
                      <div className="hw-weak-list">
                        {analytics.weak_points.map((wp, idx) => {
                          const maxCnt = analytics.weak_points[0].count || 1;
                          return (
                            <div key={wp.name} className="hw-weak-bar-row">
                              <span className="hw-weak-rank">#{idx + 1}</span>
                              <span className="hw-weak-name">{wp.name}</span>
                              <div className="ps-progress-bar">
                                <div
                                  className="ps-progress-fill warn"
                                  style={{ width: `${Math.round((wp.count / maxCnt) * 100)}%` }}
                                />
                              </div>
                              <span className="ps-muted">{wp.count} 次</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </div>

      {/* 删除确认弹窗 */}
      {confirmDelete && paperDetail && (
        <div className="modal-overlay" onClick={() => setConfirmDelete(false)}>
          <div className="ps-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <h3>确认删除作业卷「{paperDetail.title}」？</h3>
            <p>可选择仅删除批改记录，或连同本地保存的原卷图片文件夹一并删除。</p>
            <div className="ps-confirm-actions">
              <button type="button" className="btn-ghost" onClick={() => setConfirmDelete(false)}>取消</button>
              <button type="button" className="btn-ghost" onClick={() => handleDeletePaper(false)}>
                仅删记录（保留原图）
              </button>
              <button type="button" className="btn-danger" onClick={() => handleDeletePaper(true)}>
                连同原图删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 错题框选裁图收入错题库弹窗 */}
      <HomeworkCropImportModal
        open={Boolean(cropTargetQ && cropPageObj)}
        onClose={() => setCropTargetQ(null)}
        paper={paperDetail}
        question={cropTargetQ}
        pageImageUrl={cropPageObj ? API.homeworkImageUrl(cropPageObj.file_path) : ''}
        onConfirmImport={handleConfirmImportMistake}
      />
    </div>
  );
}
