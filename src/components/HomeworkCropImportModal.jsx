import React, { useEffect, useRef, useState } from 'react';
import { X, Crop, Loader2, Check } from 'lucide-react';
import {
  buildMistakeSummaryFromGradedQuestion,
  normalizeCropBox,
} from '../utils/homeworkGrading.js';

export function HomeworkCropImportModal({
  open,
  onClose,
  paper,
  question,
  pageImageUrl,
  onConfirmImport,
}) {
  const [useCrop, setUseCrop] = useState(true);
  const [cropBox, setCropBox] = useState(null); // normalized { x, y, width, height }
  const [title, setTitle] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [imgStatus, setImgStatus] = useState('loading'); // 'loading' | 'loaded' | 'error'

  const imgRef = useRef(null);
  const stageRef = useRef(null);
  const dragStartRef = useRef(null);
  const dragCleanupRef = useRef(null);

  useEffect(() => {
    if (!open || !paper || !question) return;
    setUseCrop(true);
    setCropBox(null);
    setTitle(`${paper.title} 第${question.question_no || ''}题`);
    setTagsText((question.knowledge_points || []).join('，'));
    setErr('');
    setImgStatus('loading');
  }, [open, paper, question, pageImageUrl]);

  // 弹窗关闭或组件卸载时，确保移除拖拽中挂载的全局 pointer 监听
  useEffect(() => {
    if (!open && dragCleanupRef.current) {
      dragCleanupRef.current();
    }
    return () => {
      if (dragCleanupRef.current) {
        dragCleanupRef.current();
      }
    };
  }, [open]);

  if (!open || !paper || !question) return null;

  const summary = buildMistakeSummaryFromGradedQuestion(question);

  function getLocalPoint(e) {
    const imgEl = imgRef.current;
    if (!imgEl) return null;
    const rect = imgEl.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      w: rect.width,
      h: rect.height,
    };
  }

  function handlePointerDown(e) {
    if (!useCrop || imgStatus !== 'loaded') return;
    const pt = getLocalPoint(e);
    if (!pt) return;
    e.preventDefault();
    if (dragCleanupRef.current) {
      dragCleanupRef.current();
    }
    dragStartRef.current = pt;
    setCropBox(null);

    const onMove = (ev) => {
      const start = dragStartRef.current;
      const cur = getLocalPoint(ev);
      if (!start || !cur) return;
      setCropBox(normalizeCropBox(start, cur, start.w, start.h));
    };
    const cleanup = () => {
      dragStartRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  }

  async function buildCroppedDataUrl() {
    if (!useCrop || !cropBox || !imgRef.current) return '';
    if (imgStatus === 'error') {
      throw new Error('原卷图片加载失败，无法裁剪，请尝试重新打开或使用整页原图');
    }
    const img = imgRef.current;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh) {
      throw new Error('原卷图片尚未加载完成，请稍候再试');
    }
    const sx = Math.round(cropBox.x * nw);
    const sy = Math.round(cropBox.y * nh);
    const sw = Math.max(1, Math.round(cropBox.width * nw));
    const sh = Math.max(1, Math.round(cropBox.height * nh));
    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器不支持 Canvas 裁剪，请选择「使用整页原图」');
    }
    try {
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      return canvas.toDataURL('image/png');
    } catch {
      throw new Error('裁剪导出失败（可能受跨域限制），请改选「使用整页原图」入库');
    }
  }

  async function handleConfirm() {
    setSaving(true);
    setErr('');
    try {
      const cropped_image_data = useCrop && cropBox ? await buildCroppedDataUrl() : '';
      const tags = tagsText
        .split(/[，,;；、]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      await onConfirmImport({
        title: title.trim() || `${paper.title} 第${question.question_no}题`,
        tags,
        content: question.stem_excerpt || '',
        summary,
        cropped_image_data,
      });
      onClose?.();
    } catch (e) {
      setErr(e.message || '收入错题库失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="hw-crop-modal" onClick={(e) => e.stopPropagation()}>
        <div className="hw-crop-head">
          <div className="hw-crop-title">
            <Crop size={16} />
            <span>收入错题库 · 第 {question.question_no} 题</span>
          </div>
          <button type="button" className="modal-close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="hw-crop-body">
          <div className="hw-crop-left">
            <div className="hw-crop-mode-bar">
              <button
                type="button"
                className={'ps-chip' + (useCrop ? ' active' : '')}
                onClick={() => setUseCrop(true)}
              >
                ✂️ 拖框裁剪本题
              </button>
              <button
                type="button"
                className={'ps-chip' + (!useCrop ? ' active' : '')}
                onClick={() => { setUseCrop(false); setCropBox(null); }}
              >
                使用整页原图
              </button>
              {useCrop && cropBox && (
                <button
                  type="button"
                  className="ps-chip"
                  onClick={() => setCropBox(null)}
                >
                  重置选框
                </button>
              )}
            </div>
            <div className="hw-crop-stage" ref={stageRef}>
              <div className="hw-crop-img-wrap" onPointerDown={handlePointerDown}>
                <img
                  ref={imgRef}
                  src={pageImageUrl}
                  alt={`第 ${question.page_index} 页`}
                  draggable={false}
                  crossOrigin="anonymous"
                  onLoad={() => setImgStatus('loaded')}
                  onError={() => {
                    setImgStatus('error');
                    setErr('原卷图片加载失败，请确认文件存在或改选「使用整页原图」');
                  }}
                />
                {useCrop && cropBox && (
                  <div
                    className="hw-crop-rect"
                    style={{
                      left: `${cropBox.x * 100}%`,
                      top: `${cropBox.y * 100}%`,
                      width: `${cropBox.width * 100}%`,
                      height: `${cropBox.height * 100}%`,
                    }}
                  />
                )}
              </div>
            </div>
            <div className="ps-muted" style={{ marginTop: 6 }}>
              {useCrop
                ? (cropBox ? '已框选局部区域；点击确认将自动裁剪高清 PNG 入库' : '在图片上按住鼠标拖动框选本题（未框选则默认使用整页原图）')
                : '将直接使用整页作业卷图片收入错题库'}
            </div>
          </div>

          <div className="hw-crop-right">
            <div className="ps-form-row">
              <label className="ps-form-label">错题标题</label>
              <input
                type="text"
                className="ps-text-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="ps-form-row">
              <label className="ps-form-label">知识点标签（逗号分隔）</label>
              <input
                type="text"
                className="ps-text-input"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="例如：二次函数顶点式，勾股定理"
              />
            </div>
            <div className="ps-form-row">
              <label className="ps-form-label">自动生成的 AI 解析预览</label>
              <pre className="hw-crop-summary-preview">{summary || '（无解析文本，入库后可随时在详情页点 AI 重新分析）'}</pre>
            </div>
          </div>
        </div>

        {err && <div className="ps-error-bar" style={{ margin: '0 16px' }}>{err}</div>}

        <div className="ps-smart-foot">
          <button type="button" className="btn-ghost" onClick={onClose}>取消</button>
          <button
            type="button"
            className="btn-primary"
            onClick={handleConfirm}
            disabled={saving}
          >
            {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
            确认收入「{paper.subject}」错题库
          </button>
        </div>
      </div>
    </div>
  );
}
