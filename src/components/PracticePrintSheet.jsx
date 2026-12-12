import React, { useEffect, useState } from 'react';
import { X, Printer } from 'lucide-react';

const BLANK_HEIGHTS = {
  compact: 40,
  normal: 96,
  spacious: 168,
};

function formatTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function PracticePrintSheet({
  open,
  onClose,
  practiceSet,
  studentName = '',
  imageUrl,
  AiSummaryView,
}) {
  const [mode, setMode] = useState('questions'); // 'questions' | 'with_solutions'
  const [showTags, setShowTags] = useState(false);
  const [blankSize, setBlankSize] = useState('normal');

  useEffect(() => {
    if (!open) return undefined;
    document.body.classList.add('mnb-printing-sheet');
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.classList.remove('mnb-printing-sheet');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    setShowTags(mode === 'with_solutions');
  }, [mode]);

  if (!open || !practiceSet) return null;

  const validItems = (practiceSet.items || []).filter((it) => !it.is_missing && it.problem);
  const blankPx = BLANK_HEIGHTS[blankSize] || BLANK_HEIGHTS.normal;

  return (
    <div className="ps-print-overlay" onClick={onClose}>
      <div className="ps-print-shell" onClick={(e) => e.stopPropagation()}>
        <div className="ps-print-toolbar no-print">
          <div className="ps-print-toolbar-left">
            <span className="ps-print-toolbar-title">打印 / 导出 PDF 预览</span>
            <div className="ps-seg-group">
              <button
                type="button"
                className={'ps-seg-btn' + (mode === 'questions' ? ' active' : '')}
                onClick={() => setMode('questions')}
              >
                纯题版（无答案）
              </button>
              <button
                type="button"
                className={'ps-seg-btn' + (mode === 'with_solutions' ? ' active' : '')}
                onClick={() => setMode('with_solutions')}
              >
                含解析版（附 AI 思路）
              </button>
            </div>
            <label className="ps-print-check">
              <input
                type="checkbox"
                checked={showTags}
                onChange={(e) => setShowTags(e.target.checked)}
              />
              显示知识点
            </label>
            {mode === 'questions' && (
              <div className="ps-seg-group compact">
                <button
                  type="button"
                  className={'ps-seg-btn' + (blankSize === 'compact' ? ' active' : '')}
                  onClick={() => setBlankSize('compact')}
                >
                  紧凑留白
                </button>
                <button
                  type="button"
                  className={'ps-seg-btn' + (blankSize === 'normal' ? ' active' : '')}
                  onClick={() => setBlankSize('normal')}
                >
                  适中
                </button>
                <button
                  type="button"
                  className={'ps-seg-btn' + (blankSize === 'spacious' ? ' active' : '')}
                  onClick={() => setBlankSize('spacious')}
                >
                  宽松
                </button>
              </div>
            )}
          </div>
          <div className="ps-print-toolbar-right">
            <button
              type="button"
              className="btn-primary ps-btn-sm"
              onClick={() => window.print()}
            >
              <Printer size={14} /> 立即打印 / 另存 PDF
            </button>
            <button
              type="button"
              className="btn-ghost ps-btn-sm"
              onClick={onClose}
              title="关闭 (Esc)"
            >
              <X size={15} /> 关闭
            </button>
          </div>
        </div>

        <div className="ps-print-scroll">
          <div className="ps-print-sheet">
            <header className="ps-sheet-header">
              <div className="ps-sheet-title-row">
                <span className="ps-sheet-subject">{practiceSet.subject || '综合'}</span>
                <h1 className="ps-sheet-title">{practiceSet.name}</h1>
                <span className="ps-sheet-mode-badge">
                  {mode === 'with_solutions' ? '含解析版' : '纯题训练卷'}
                </span>
              </div>
              {practiceSet.description && (
                <p className="ps-sheet-desc">{practiceSet.description}</p>
              )}
              <div className="ps-sheet-meta">
                <span>姓名：{studentName || '____________'}</span>
                <span>日期：{formatTodayStr()}</span>
                <span>题数：{validItems.length} 题</span>
                <span>得分：______ / {validItems.length}</span>
              </div>
            </header>

            <div className="ps-sheet-items">
              {validItems.length === 0 ? (
                <p className="ps-sheet-empty">当前题集没有可打印的有效题目。</p>
              ) : (
                validItems.map((item, idx) => {
                  const p = item.problem;
                  const diff = typeof p.difficulty === 'number' ? p.difficulty : 3;
                  return (
                    <article key={item.file_path} className="ps-print-item">
                      <div className="ps-print-item-head">
                        <span className="ps-print-item-num">第 {idx + 1} 题</span>
                        <span className="ps-print-item-title">{p.title || '未命名题目'}</span>
                        <span className="ps-print-item-stars" aria-label={`难度 ${diff} 星`}>
                          {'★'.repeat(Math.max(1, Math.min(5, diff)))}
                          {'☆'.repeat(Math.max(0, 5 - Math.max(1, Math.min(5, diff))))}
                        </span>
                      </div>
                      {showTags && Array.isArray(p.tags) && p.tags.length > 0 && (
                        <div className="ps-print-item-tags">
                          {p.tags.map((t) => (
                            <span key={t}>{t}</span>
                          ))}
                        </div>
                      )}
                      <div className="ps-print-img-wrap">
                        <img src={imageUrl(item.file_path)} alt={p.title || `第 ${idx + 1} 题`} />
                      </div>
                      {mode === 'questions' ? (
                        <div
                          className="ps-print-blank"
                          style={{ height: `${blankPx}px` }}
                        >
                          <span>作答区</span>
                        </div>
                      ) : (
                        <div className="ps-print-solution">
                          {p.summary && AiSummaryView ? (
                            <AiSummaryView
                              summary={p.summary}
                              collapsible={false}
                              showHeader={true}
                              resetKey={item.file_path}
                            />
                          ) : (
                            <div className="ps-print-no-sol">暂无 AI 解析</div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
