// v1.0.9 特性纯逻辑模块：NAI 4.5 聊天角色权重缩放（含小数直输校验）与日/夜主题配色定义。

const ROLE_WEIGHT_SKIP_RE = /^(?:\d+\+?(?:girls?|boys?|others?)|girl|boy|other|solo|adult|mature female|mature male|male focus|female focus|multiple (?:girls|boys))$/i;

/** 规范化聊天角色权重：允许 0.50 ~ 2.00（支持两位小数），非法值回退 1。 */
export function parseChatRoleScale(raw) {
    if (raw === '' || raw === null || raw === undefined) return 1;
    const n = Number(String(raw).trim());
    if (!Number.isFinite(n)) return 1;
    const clamped = Math.max(0.5, Math.min(2, n));
    return Math.round(clamped * 100) / 100;
}

/** 格式化显示权重（保留 1~2 位小数，如 1.0 / 1.15）。 */
export function formatChatRoleScale(raw) {
    const n = parseChatRoleScale(raw);
    const s = n.toFixed(2).replace(/0$/, '');
    return s;
}

/** 仅在 NAI 4.5 且非酒馆通道时启用角色档案词缩放。 */
export function isNai45CharWeightModel(settings) {
    const model = String(settings?.novelaimode || '');
    const mode = String(settings?.naiMode || 'key');
    return /^nai-diffusion-4-5/.test(model) && mode !== 'tavern';
}

function fmtRoleWeightNumber(n) {
    return Number(n.toFixed(2)).toString();
}

/**
 * 将角色档案词按倍率缩放（跳过人数/性别词，保留已有 N::...:: 权重的乘法合成，自动防尾数贴 ::）。
 * 依赖全局或传入的 tokenize 函数；未传时按逗号拆分做轻量解析。
 */
export function scaleCharacterTags(tags, scale, tokenizeFn = null) {
    const s = parseChatRoleScale(scale);
    const text = String(tags || '').trim();
    if (!text || Math.abs(s - 1) < 0.001) return text;
    const tokens = typeof tokenizeFn === 'function'
        ? tokenizeFn(text)
        : text.split(',').map(part => {
            const raw = part.trim();
            if (!raw) return null;
            const m = /^(-?\d+(?:\.\d+)?)::([\s\S]+?)::$/.exec(raw);
            return m ? { text: m[2].trim(), weight: Number(m[1]) || 1 } : { text: raw, weight: 1 };
        }).filter(Boolean);

    return tokens.map(t => {
        const body = String(t?.text || '').trim();
        if (!body) return '';
        const baseW = Number.isFinite(Number(t?.weight)) ? Number(t.weight) : 1;
        if (ROLE_WEIGHT_SKIP_RE.test(body)) {
            if (Math.abs(baseW - 1) < 0.001) return body;
            const bw = fmtRoleWeightNumber(baseW);
            return `${bw}::${body}${/[0-9.]$/.test(body) ? ' ' : ''}::`;
        }
        const nextW = Math.round(baseW * s * 100) / 100;
        if (Math.abs(nextW - 1) < 0.001) return body;
        const wStr = fmtRoleWeightNumber(nextW);
        return `${wStr}::${body}${/[0-9.]$/.test(body) ? ' ' : ''}::`;
    }).filter(Boolean).join(', ');
}

export const ZHIKU_DAY_THEMES = {
    paper: { id: 'paper', name: '经典纸页', swatchBg: '#f4efe4', swatchAccent: '#3a2a22' },
    claude: { id: 'claude', name: 'Claude 暖纸', swatchBg: '#faf9f5', swatchAccent: '#a84c32' },
};

export const ZHIKU_NIGHT_THEMES = {
    claude: {
        id: 'claude', name: 'Claude 深色',
        mist: '#141413', paper: '#1a1918', paper2: '#262624', user: '#1f1e1d',
        ink: '#faf9f5', soft: '#b0aea5', gold: '#d97757', dash: '#3d3d3a', danger: '#efa099',
        strongBg: '#faf9f5', strongFg: '#141413',
    },
    nature: {
        id: 'nature', name: 'Nature 暗绿',
        mist: '#191f1e', paper: '#232b29', paper2: '#323e39', user: '#2c3632',
        ink: '#edf1e8', soft: '#becbbd', gold: '#b1d2b2', dash: 'rgba(237,241,232,.18)', danger: '#efa099',
        strongBg: '#b1d2b2', strongFg: '#17291c',
    },
    mono: {
        id: 'mono', name: '曜石极简',
        mist: '#141518', paper: '#1d1f24', paper2: '#282b32', user: '#23262c',
        ink: '#f0f1f4', soft: '#a6acb8', gold: '#d4a359', dash: 'rgba(240,241,244,.18)', danger: '#f09a93',
        strongBg: '#f0f1f4', strongFg: '#141518',
    },
};

export function resolveThemeClasses(options = {}, hostIsDark = false) {
    const mode = ['auto', 'day', 'night'].includes(options.nightMode) ? options.nightMode : 'auto';
    const dark = mode === 'night' || (mode === 'auto' && !!hostIsDark);
    const nightTheme = Object.hasOwn(ZHIKU_NIGHT_THEMES, options.nightTheme) ? options.nightTheme : 'claude';
    const dayTheme = Object.hasOwn(ZHIKU_DAY_THEMES, options.dayTheme) ? options.dayTheme : 'paper';
    return { mode, dark, nightTheme, dayTheme };
}
