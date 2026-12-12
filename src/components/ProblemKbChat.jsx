import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Send,
  Square,
  Loader2,
  Sparkles,
  Paperclip,
  MessageSquare,
  Check,
  Pin,
  X,
  RotateCcw,
} from 'lucide-react';
import {
  buildProblemKbPayload,
  buildTagAskPrompt,
  buildProblemAskPrompt,
  buildKbExcerptHtml,
  computeDefaultFloatingKbRect,
  clampFloatingKbRect,
  snapFloatingKbRect,
  computeResizedFloatingKbRect,
  loadSavedKbFloatRect,
  saveKbFloatRect,
} from '../utils/problemKbChat.js';

export function ProblemKbChat({
  problem,
  API,
  AgentAPI,
  readSSEStream,
  KbMsgNode,
  pendingAsk = null,
  onClearPendingAsk,
  onExcerptToSolution,
  onBindingCountChange,
  compact = false,
}) {
  const [boundSessions, setBoundSessions] = useState([]);
  const [globalSessions, setGlobalSessions] = useState([]);
  const [globalLoaded, setGlobalLoaded] = useState(false);
  const [currentId, setCurrentId] = useState('');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [includeContext, setIncludeContext] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [loadingSess, setLoadingSess] = useState(false);
  const [error, setError] = useState('');
  const [excerptedIdx, setExcerptedIdx] = useState(-1);

  const abortRef = useRef(null);
  const scrollRef = useRef(null);
  const lastHandledAskIdRef = useRef(null);
  const problemPath = problem?.file_path || '';

  // 切换题目时中止旧流并加载本题绑定的会话
  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreaming(false);
    setError('');
    setExcerptedIdx(-1);

    if (!problemPath) {
      setBoundSessions([]);
      setCurrentId('');
      setMessages([]);
      onBindingCountChange?.(0);
      return;
    }

    let cancelled = false;
    async function loadBound() {
      setLoadingSess(true);
      try {
        const res = await API.listProblemKbSessions(problemPath);
        const list = Array.isArray(res?.sessions) ? res.sessions : [];
        if (cancelled) return;
        setBoundSessions(list);
        onBindingCountChange?.(list.length);

        if (list.length > 0) {
          const latest = list[0];
          setCurrentId(latest.thread_id);
          try {
            const detail = await AgentAPI.getSession(latest.thread_id);
            if (!cancelled) {
              setMessages(
                (detail.messages || []).map((m) => ({
                  role: m.role === 'human' ? 'user' : 'assistant',
                  content: m.content,
                }))
              );
            }
          } catch {
            if (!cancelled) {
              setMessages([]);
            }
          }
        } else {
          setCurrentId('');
          setMessages([]);
        }
      } catch {
        if (!cancelled) {
          setBoundSessions([]);
          setCurrentId('');
          setMessages([]);
          onBindingCountChange?.(0);
        }
      } finally {
        if (!cancelled) setLoadingSess(false);
      }
    }
    loadBound();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problemPath]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streaming]);

  async function ensureGlobalSessions() {
    if (globalLoaded) return;
    setGlobalLoaded(true);
    try {
      const data = await AgentAPI.listSessions(15, 0);
      setGlobalSessions(data.sessions || []);
    } catch {
      // 忽略全局列表加载失败
    }
  }

  async function openSession(tid) {
    if (streaming) return;
    setError('');
    setExcerptedIdx(-1);
    if (!tid) {
      setCurrentId('');
      setMessages([]);
      return;
    }
    setCurrentId(tid);
    setLoadingSess(true);
    try {
      const data = await AgentAPI.getSession(tid);
      setMessages(
        (data.messages || []).map((m) => ({
          role: m.role === 'human' ? 'user' : 'assistant',
          content: m.content,
        }))
      );
    } catch (e) {
      setMessages([]);
      setError(e.message || '读取会话失败');
    } finally {
      setLoadingSess(false);
    }
  }

  function handleNewSession() {
    if (streaming) return;
    setCurrentId('');
    setMessages([]);
    setError('');
    setExcerptedIdx(-1);
  }

  async function sendQuestion(rawText) {
    const cleanQ = String(rawText || '').trim();
    if (!cleanQ || streaming || !problem) return;
    setError('');

    let sid = currentId;
    if (!sid) {
      try {
        const d = await AgentAPI.createSession();
        sid = d.thread_id;
        setCurrentId(sid);
      } catch (e) {
        setError(e.message || '无法连接知识库服务（请确认 sida-agent 已启动）');
        return;
      }
    }

    const shouldAttachCtx = includeContext && messages.length === 0;
    const payloadText = buildProblemKbPayload({
      question: cleanQ,
      problem,
      includeContext: shouldAttachCtx,
    });

    setInput('');
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: payloadText },
      { role: 'assistant', content: '', thinking: '', _streaming: true },
    ]);
    setStreaming(true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let acc = '';
    let think = '';

    const patchLast = (patch) => {
      setMessages((prev) => {
        if (prev.length === 0) return prev;
        const next = prev.slice();
        next[next.length - 1] = { ...next[next.length - 1], ...patch };
        return next;
      });
    };

    try {
      const resp = await fetch(`/api/agent/chat/sessions/${encodeURIComponent(sid)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: payloadText, stream: true }),
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        const t = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status} ${t.slice(0, 200)}`);
      }
      await readSSEStream(
        resp,
        (evt) => {
          if (evt.type === 'token') {
            acc += evt.text || '';
            patchLast({ content: acc });
          } else if (evt.type === 'reasoning') {
            think += evt.text || '';
            patchLast({ thinking: think });
          } else if (evt.type === 'result') {
            const r = evt.data || {};
            if (r.reply) acc = r.reply;
            patchLast({
              content: acc,
              _streaming: false,
              meta: { subject: r.target_subject, concept: r.target_concept, answer_path: r.answer_path },
            });
          } else if (evt.type === 'error') {
            setError(evt.detail || '流式返回错误');
            patchLast({ _streaming: false });
          }
        },
        ctrl.signal
      );

      // 后台持久化绑定到当前错题
      const shortTitle = cleanQ.slice(0, 42);
      API.bindProblemKbSession(problemPath, sid, shortTitle)
        .then(() => API.listProblemKbSessions(problemPath))
        .then((res) => {
          const list = Array.isArray(res?.sessions) ? res.sessions : [];
          setBoundSessions(list);
          onBindingCountChange?.(list.length);
        })
        .catch(() => {});
    } catch (e) {
      if (e.name !== 'AbortError') {
        setError(e.message || '知识库对话请求失败');
      }
    } finally {
      patchLast({ _streaming: false });
      setStreaming(false);
      abortRef.current = null;
    }
  }

  // 响应来自左栏知识点标签的快问触发
  useEffect(() => {
    if (!pendingAsk || !pendingAsk.id || !pendingAsk.question) return;
    if (lastHandledAskIdRef.current === pendingAsk.id) return;
    if (loadingSess || streaming) return;
    lastHandledAskIdRef.current = pendingAsk.id;
    onClearPendingAsk?.();
    sendQuestion(pendingAsk.question);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAsk, loadingSess, streaming]);

  function stop() {
    if (abortRef.current) abortRef.current.abort();
  }

  function handleExcerpt(msgContent, userQuestion, idx) {
    if (!onExcerptToSolution) return;
    const { html, text } = buildKbExcerptHtml(msgContent, { question: userQuestion });
    if (!html) return;
    onExcerptToSolution(html, text);
    setExcerptedIdx(idx);
    setTimeout(() => {
      setExcerptedIdx((cur) => (cur === idx ? -1 : cur));
    }, 2200);
  }

  const boundIdSet = new Set(boundSessions.map((s) => s.thread_id));
  const extraGlobalSessions = globalSessions.filter((s) => !boundIdSet.has(s.thread_id));
  const tags = Array.isArray(problem?.tags) ? problem.tags : [];

  // 按轮次分组渲染
  const turns = [];
  messages.forEach((m, rawIdx) => {
    if (m.role === 'user') turns.push({ user: m, assistant: null, aIdx: -1 });
    else if (turns.length && !turns[turns.length - 1].assistant) {
      turns[turns.length - 1].assistant = m;
      turns[turns.length - 1].aIdx = rawIdx;
    } else {
      turns.push({ user: null, assistant: m, aIdx: rawIdx });
    }
  });

  return (
    <div className={'pkb-panel' + (compact ? ' compact' : '')}>
      {/* 顶部会话控制栏 */}
      <div className="pkb-topbar">
        <div className="pkb-sess-controls">
          <select
            className="pkb-sess-select"
            value={currentId}
            onFocus={ensureGlobalSessions}
            onChange={(e) => openSession(e.target.value)}
            disabled={streaming}
            aria-label="切换知识库会话"
          >
            <option value="">（新对话）</option>
            {boundSessions.length > 0 && (
              <optgroup label="本题关联会话">
                {boundSessions.map((s) => (
                  <option key={`b-${s.thread_id}`} value={s.thread_id}>
                    {s.title || s.thread_id}
                  </option>
                ))}
              </optgroup>
            )}
            {extraGlobalSessions.length > 0 && (
              <optgroup label="全部知识库会话">
                {extraGlobalSessions.map((s) => (
                  <option key={`g-${s.thread_id}`} value={s.thread_id}>
                    {s.first_question || s.thread_id}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <button
            type="button"
            className="pkb-mini-btn"
            onClick={handleNewSession}
            disabled={streaming}
            title="开启新对话（不影响本题历史记录）"
          >
            <Plus size={13} /> 新对话
          </button>
        </div>

        <button
          type="button"
          className={'pkb-ctx-toggle' + (includeContext ? ' active' : '')}
          onClick={() => setIncludeContext((v) => !v)}
          title={
            includeContext
              ? '开启：新对话首轮会自动附带本题学科、标签与题干摘要给知识库（气泡内折叠展示）'
              : '关闭：仅发送你输入的原始问题，适合纯查教材概念'
          }
        >
          <Paperclip size={12} />
          附带本题背景
        </button>
      </div>

      {/* 快捷知识点芯片栏 */}
      <div className="pkb-quick-bar">
        <button
          type="button"
          className="pkb-quick-chip primary"
          disabled={streaming}
          onClick={() => sendQuestion(buildProblemAskPrompt())}
        >
          <Sparkles size={11} /> 结合本题讲考点
        </button>
        {tags.map((tag) => (
          <button
            key={tag}
            type="button"
            className="pkb-quick-chip"
            disabled={streaming}
            onClick={() => sendQuestion(buildTagAskPrompt(tag, problem?.subject))}
            title={`向知识库查询「${tag}」`}
          >
            {tag}
          </button>
        ))}
      </div>

      {/* 消息滚动区 */}
      <div className="pkb-messages" ref={scrollRef}>
        {loadingSess ? (
          <div className="pkb-empty">
            <Loader2 size={18} className="spin" />
            <span>正在加载本题知识库会话…</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="pkb-empty">
            <MessageSquare size={28} />
            <p>对着本题直接问知识库</p>
            <span>点击上方知识点芯片一键提问，或在下方输入困惑；答案可溯源教材页码与原图</span>
          </div>
        ) : (
          turns.map((turn, ti) => (
            <div key={ti} className="kb-turn">
              {turns.length > 1 && <div className="kb-turn-label">第 {ti + 1} 轮</div>}
              {turn.user && <KbMsgNode m={turn.user} />}
              {turn.assistant && (
                <KbMsgNode
                  m={turn.assistant}
                  extraActions={
                    onExcerptToSolution && !turn.assistant._streaming && turn.assistant.content ? (
                      <button
                        type="button"
                        className={'pkb-excerpt-btn' + (excerptedIdx === turn.aIdx ? ' done' : '')}
                        onClick={() =>
                          handleExcerpt(
                            turn.assistant.content,
                            turn.user?.content ? turn.user.content.split('\n\n---\n')[0] : '',
                            turn.aIdx
                          )
                        }
                        title="去掉教材原图并净化排版后，追加到本题「我的解答」文本框"
                      >
                        {excerptedIdx === turn.aIdx ? (
                          <>
                            <Check size={12} /> 已摘录到我的解答
                          </>
                        ) : (
                          <>
                            <Pin size={12} /> 摘录到我的解答
                          </>
                        )}
                      </button>
                    ) : null
                  }
                />
              )}
            </div>
          ))
        )}
      </div>

      {error && <div className="save-msg error pkb-error">{error}</div>}

      {/* 输入区 */}
      <div className="pkb-composer">
        <textarea
          className="kb-input pkb-input"
          rows={compact ? 2 : 3}
          value={input}
          placeholder="输入疑问，Enter 发送 / Shift+Enter 换行"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.stopPropagation();
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sendQuestion(input);
            }
          }}
        />
        {streaming ? (
          <button type="button" className="pkb-send-btn stop" onClick={stop} title="停止生成">
            <Square size={14} /> 停止
          </button>
        ) : (
          <button
            type="button"
            className="pkb-send-btn"
            onClick={() => sendQuestion(input)}
            disabled={!input.trim()}
          >
            <Send size={14} /> 发送
          </button>
        )}
      </div>
    </div>
  );
}

const FLOAT_RESIZE_DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/**
 * 独立透明可穿透、可自由拖动与 8 方向缩放的悬浮知识库伴学窗。
 * 保持挂载并仅通过 display 显隐，避免开关瞬间中断流式输出或重复拉取会话。
 */
export function FloatingKbChatWindow({
  open,
  onClose,
  problem,
  API,
  AgentAPI,
  readSSEStream,
  KbMsgNode,
  pendingAsk = null,
  onClearPendingAsk,
  onExcerptToSolution,
  onBindingCountChange,
}) {
  const [rect, setRect] = useState(() =>
    loadSavedKbFloatRect(
      typeof window !== 'undefined' ? window.localStorage : null,
      typeof window !== 'undefined' ? window.innerWidth : 1280,
      typeof window !== 'undefined' ? window.innerHeight : 800
    )
  );
  const [dragging, setDragging] = useState(false);
  const rectRef = useRef(rect);
  rectRef.current = rect;

  // 视口变化时自动钳制在安全范围内
  useEffect(() => {
    const onResize = () => {
      setRect((prev) => clampFloatingKbRect(prev, window.innerWidth, window.innerHeight));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 打开时按 Esc 优先仅关闭悬浮知识库窗，不误关底层错题详情弹窗
  useEffect(() => {
    if (!open) return undefined;
    const onKeyCapture = (e) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyCapture, true);
    return () => window.removeEventListener('keydown', onKeyCapture, true);
  }, [open, onClose]);

  function startDrag(e) {
    if (e.button !== 0) return;
    if (e.target.closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const startRect = rectRef.current;
    setDragging(true);

    const onMove = (ev) => {
      const next = clampFloatingKbRect(
        {
          ...startRect,
          x: startRect.x + (ev.clientX - startX),
          y: startRect.y + (ev.clientY - startY),
        },
        window.innerWidth,
        window.innerHeight
      );
      setRect(next);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setDragging(false);
      saveKbFloatRect(window.localStorage, rectRef.current);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function startResize(dir, e) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const startRect = rectRef.current;
    setDragging(true);

    const onMove = (ev) => {
      const next = computeResizedFloatingKbRect(
        startRect,
        dir,
        ev.clientX - startX,
        ev.clientY - startY,
        window.innerWidth,
        window.innerHeight
      );
      setRect(next);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragging(false);
      saveKbFloatRect(window.localStorage, rectRef.current);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function handleSnap(side) {
    const next = snapFloatingKbRect(rectRef.current, side, window.innerWidth, window.innerHeight);
    setRect(next);
    saveKbFloatRect(window.localStorage, next);
  }

  function handleReset() {
    const next = computeDefaultFloatingKbRect(window.innerWidth, window.innerHeight);
    setRect(next);
    saveKbFloatRect(window.localStorage, next);
  }

  if (!problem) return null;

  return (
    <div
      className="pkb-float-layer"
      style={{ display: open ? 'block' : 'none' }}
    >
      <div
        className={'pkb-float-window' + (dragging ? ' moving' : '')}
        role="dialog"
        aria-label="知识库伴学对话窗"
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {FLOAT_RESIZE_DIRS.map((dir) => (
          <div
            key={dir}
            className={`pkb-float-resize-handle ${dir}`}
            onPointerDown={(e) => startResize(dir, e)}
          />
        ))}

        <div
          className="pkb-float-header"
          onMouseDown={startDrag}
          title="按住拖动位置，拖边缘可调整大小；底层 AI 思路可直接对照滚动"
        >
          <div className="pkb-float-title-area">
            <Sparkles size={14} />
            <span className="pkb-float-title">知识库伴学</span>
            {problem.title && (
              <span className="pkb-float-subtitle" title={problem.title}>
                {problem.title}
              </span>
            )}
          </div>
          <div className="pkb-float-controls">
            <button
              type="button"
              className="pkb-float-snap-btn"
              onClick={() => handleSnap('left')}
              title="靠左停靠（完整露着右侧 AI 思路与我的解答）"
            >
              靠左
            </button>
            <button
              type="button"
              className="pkb-float-snap-btn"
              onClick={() => handleSnap('right')}
              title="靠右停靠（完整露着左侧原题图）"
            >
              靠右
            </button>
            <button
              type="button"
              className="pkb-float-snap-btn icon"
              onClick={handleReset}
              title="恢复默认位置与大小"
              aria-label="恢复默认位置与大小"
            >
              <RotateCcw size={12} />
            </button>
            <button
              type="button"
              className="pkb-float-snap-btn icon close"
              onClick={onClose}
              title="收起悬浮窗 (Esc)"
              aria-label="收起悬浮窗"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="pkb-float-body">
          <ProblemKbChat
            problem={problem}
            API={API}
            AgentAPI={AgentAPI}
            readSSEStream={readSSEStream}
            KbMsgNode={KbMsgNode}
            pendingAsk={pendingAsk}
            onClearPendingAsk={onClearPendingAsk}
            onExcerptToSolution={onExcerptToSolution}
            onBindingCountChange={onBindingCountChange}
          />
        </div>
      </div>
    </div>
  );
}
