/**
 * 错题本主题配置与本地持久化工具。
 *
 * 4 套专业调校主题：
 * - paper    : 暖纸手账（默认经典暖米纸 + 墨蓝 + 鼠尾草绿）
 * - mist     : 清岚青瓷（低饱和雾岚青渐变 + 冷白面板 + 冰川青蓝）
 * - sage     : 松雾护眼（低饱和豆沙松绿 + 温润浅白卡片）
 * - midnight : 静夜星墨（深邃蓝灰暗色护眼模式 + 柔白文字 + 冰青高光）
 */

export const THEME_LS_KEY = 'mnb_theme';
export const DEFAULT_THEME_ID = 'paper';

export const THEME_IDS = {
  PAPER: 'paper',
  MIST: 'mist',
  SAGE: 'sage',
  MIDNIGHT: 'midnight',
};

export const THEME_LIST = [
  {
    id: THEME_IDS.PAPER,
    name: '暖纸手账',
    desc: '米白暖纸 · 墨蓝手账经典质感',
    pageBgColor: '#FBF8F0',
    swatches: ['#FBF8F0', '#4C9A8E', '#E3B341'],
  },
  {
    id: THEME_IDS.MIST,
    name: '清岚青瓷',
    desc: '雾岚青蓝渐变 · 清透冷白面板',
    pageBgColor: '#4390AE',
    swatches: ['#4390AE', '#F2F7FA', '#7CC6DE'],
  },
  {
    id: THEME_IDS.SAGE,
    name: '松雾护眼',
    desc: '低饱和豆沙松绿 · 久看不累眼',
    pageBgColor: '#EBF2EC',
    swatches: ['#EBF2EC', '#3D7D65', '#8AB89E'],
  },
  {
    id: THEME_IDS.MIDNIGHT,
    name: '静夜星墨',
    desc: '深邃蓝灰暗色 · 夜间柔和防眩光',
    pageBgColor: '#0B1220',
    swatches: ['#0B1220', '#162033', '#2DD4BF'],
  },
];

const THEME_MAP = new Map(THEME_LIST.map((t) => [t.id, t]));

/**
 * 规范化主题 ID，并将旧版 'aurora' 自动平滑迁移为重构后的 'mist'（清岚青瓷）。
 */
export function normalizeThemeId(raw) {
  if (typeof raw !== 'string') return DEFAULT_THEME_ID;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'aurora') return THEME_IDS.MIST;
  if (THEME_MAP.has(trimmed)) return trimmed;
  return DEFAULT_THEME_ID;
}

export function getThemeMeta(id) {
  return THEME_MAP.get(normalizeThemeId(id)) || THEME_LIST[0];
}

export function loadSavedTheme(storage) {
  if (!storage || typeof storage.getItem !== 'function') return DEFAULT_THEME_ID;
  try {
    return normalizeThemeId(storage.getItem(THEME_LS_KEY));
  } catch {
    return DEFAULT_THEME_ID;
  }
}

export function saveTheme(storage, id) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    storage.setItem(THEME_LS_KEY, normalizeThemeId(id));
  } catch {
    // 忽略隐私模式或存储配额限制
  }
}
