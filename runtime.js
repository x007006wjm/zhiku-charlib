// Generated from the full script; edit build-extension.mjs and shared-upload.js.
export function createRuntime() {
let stopped = false;
const timers = new Set();
function setTimeout(fn, delay, ...args) {
    if (stopped) return null;
    const id = window.setTimeout(() => { timers.delete(id); if (!stopped) fn(...args); }, delay);
    timers.add(id); return id;
}
function clearTimeout(id) { window.clearTimeout(id); timers.delete(id); }
// v1.0.9 特性纯逻辑模块：NAI 4.5 聊天角色权重缩放（含小数直输校验）与日/夜主题配色定义。

const ROLE_WEIGHT_SKIP_RE = /^(?:\d+\+?(?:girls?|boys?|others?)|girl|boy|other|solo|adult|mature female|mature male|male focus|female focus|multiple (?:girls|boys))$/i;

/** 规范化聊天角色权重：允许 0.50 ~ 2.00（支持两位小数），非法值回退 1。 */
function parseChatRoleScale(raw) {
    if (raw === '' || raw === null || raw === undefined) return 1;
    const n = Number(String(raw).trim());
    if (!Number.isFinite(n)) return 1;
    const clamped = Math.max(0.5, Math.min(2, n));
    return Math.round(clamped * 100) / 100;
}

/** 格式化显示权重（保留 1~2 位小数，如 1.0 / 1.15）。 */
function formatChatRoleScale(raw) {
    const n = parseChatRoleScale(raw);
    const s = n.toFixed(2).replace(/0$/, '');
    return s;
}

/** 仅在 NAI 4.5 且非酒馆通道时启用角色档案词缩放。 */
function isNai45CharWeightModel(settings) {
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
function scaleCharacterTags(tags, scale, tokenizeFn = null) {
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

const ZHIKU_DAY_THEMES = {
    paper: { id: 'paper', name: '经典纸页', swatchBg: '#f4efe4', swatchAccent: '#3a2a22' },
    claude: { id: 'claude', name: 'Claude 暖纸', swatchBg: '#faf9f5', swatchAccent: '#a84c32' },
};

const ZHIKU_NIGHT_THEMES = {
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

function resolveThemeClasses(options = {}, hostIsDark = false) {
    const mode = ['auto', 'day', 'night'].includes(options.nightMode) ? options.nightMode : 'auto';
    const dark = mode === 'night' || (mode === 'auto' && !!hostIsDark);
    const nightTheme = Object.hasOwn(ZHIKU_NIGHT_THEMES, options.nightTheme) ? options.nightTheme : 'claude';
    const dayTheme = Object.hasOwn(ZHIKU_DAY_THEMES, options.dayTheme) ? options.dayTheme : 'paper';
    return { mode, dark, nightTheme, dayTheme };
}

// 例图随机抽签纯逻辑模块：从 Danbooru（备用 AIBooru / 内置精选池）拉取热门少女角色与构图灵感，
// 交由插件 AI 模型组合成干净的 NovelAI Danbooru 标签；负面词在画师串填入专属负面时直接替换主预设。

const SAMPLE_SHOTS = {
    head: { name: '头像', width: 1024, height: 1024, ratio: '1:1', framingHint: '头像特写（portrait / close-up / face focus，突出面部神态、发丝与近景光影）' },
    bust: { name: '胸像', width: 896, height: 1152, ratio: '3:4', framingHint: '胸像或半身（upper body / cowboy shot，带自然手部动作、服饰细节与景深背景）' },
    full: { name: '立绘', width: 768, height: 1344, ratio: '9:16', framingHint: '全身立绘（full body，写出完整穿搭、鞋袜腿部与生动站姿/坐姿/动态动作）' },
    random: { name: '随机', width: 832, height: 1216, ratio: '随机', framingHint: '完全随机构图、镜头角度（如 from above / from below / from side / dutch angle）与景别' },
};

const SAMPLE_RANDOM_FRAMES = {
    portrait: { width: 832, height: 1216, shot: 'bust', label: '竖图 2:3' },
    bust: { width: 896, height: 1152, shot: 'bust', label: '胸像 3:4' },
    tall: { width: 768, height: 1344, shot: 'full', label: '长竖 9:16' },
    square: { width: 1024, height: 1024, shot: 'head', label: '方图 1:1' },
    landscape: { width: 1216, height: 832, shot: 'random', label: '横图 3:2' },
};

const SAMPLE_BOORU_ENDPOINTS = [
    { name: 'danbooru', base: 'https://danbooru.donmai.us' },
    { name: 'aibooru', base: 'https://aibooru.online' },
];

const SAMPLE_FALLBACK_CHARACTERS = [
    'hatsune miku', 'frieren', 'fern (sousou no frieren)', 'misono mika', 'kosaka wakamo',
    'hoshino (blue archive)', 'shiroko (blue archive)', 'yuuka (blue archive)', 'asuna (blue archive)',
    'arona (blue archive)', 'hina (blue archive)', 'kisaki (blue archive)', 'toki (blue archive)',
    'furina (genshin impact)', 'hu tao (genshin impact)', 'raiden shogun', 'chiori (genshin impact)',
    'columbina (genshin impact)', 'firefly (honkai: star rail)', 'kafka (honkai: star rail)',
    'silver wolf (honkai: star rail)', 'robin (honkai: star rail)', 'ellen joe', 'hoshimi miyabi',
    'rem (re:zero)', 'emilia (re:zero)', 'tokisaki kurumi', 'asuka langley soryu', 'ayanami rei',
    'saber', 'tohsaka rin', "jeanne d'arc (fate)", 'mash kyrielight', 'hakurei reimu',
    'kirisame marisa', 'remilia scarlet', 'flandre scarlet', 'izayoi sakuya', 'koishi komeiji',
    'gotoh hitori', 'kita ikuyo', 'yamada ryo', 'ijichi nijika', 'violet evergarden',
    'makima (chainsaw man)', 'yor forger', 'sakurajima mai', 'kitagawa marin',
    'elaina (majo no tabitabi)', 'amiya (arknights)', 'texas (arknights)', 'skadi (arknights)',
    'hoshimachi suisei', 'houshou marine', 'gawr gura', 'tokoyami towa',
];

const SAMPLE_FALLBACK_MOODS_SFW = [
    'sunlight', 'dappled sunlight', 'golden hour', 'sunset', 'blue hour', 'starry sky', 'window',
    'wind', 'floating hair', 'petals', 'cherry blossoms', 'rain', 'umbrella', 'cafe', 'library',
    'rooftop', 'flower field', 'classroom', 'city lights', 'bokeh', 'depth of field', 'backlighting',
    'lens flare', 'dutch angle', 'from above', 'from below', 'from side', 'looking back',
    'over-the-shoulder', 'foreshortening', 'sitting', 'leaning forward', 'head tilt', 'gentle smile',
    'holding flowers', 'holding cup', 'autumn leaves', 'snowing', 'train interior', 'balcony',
];

const SAMPLE_FALLBACK_MOODS_NSFW = [
    'bedroom', 'bed', 'white sheets', 'lying', 'on back', 'on side', 'sitting', 'from above',
    'from below', 'from behind', 'looking back', 'blush', 'heavy breathing', 'parted lips',
    'half-closed eyes', 'wet', 'sweat', 'steam', 'bathroom', 'hot spring', 'dim lighting',
    'warm lighting', 'moonlight', 'window', 'curtains', 'disheveled hair', 'clothes lift',
    'off shoulder', 'lingerie', 'bikini', 'nightgown', 'undressing', 'depth of field',
];

const SAMPLE_SKIP_POST_TAGS = new Set([
    '1boy', '2boys', '3boys', '4boys', '5boys', '6+boys', 'multiple_boys', 'male_focus',
    '2girls', '3girls', '4girls', '5girls', '6+girls', 'multiple_girls',
    'comic', '4koma', '2koma', '3koma', 'silent_comic', 'translated', 'monochrome',
    'greyscale', 'sketch', 'lineart', 'pixel_art', '3d', 'cosplay', 'photo_(medium)',
]);

const SAMPLE_NOISE_EXACT = new Set([
    'masterpiece', 'best quality', 'amazing quality', 'great quality', 'good quality',
    'normal quality', 'bad quality', 'worst quality', 'low quality', 'very aesthetic',
    'aesthetic', 'absurdres', 'incredibly absurdres', 'huge filesize', 'highres', 'lowres',
    'no text', 'text', 'english text', 'japanese text', 'chinese text', 'korean text',
    'commentary', 'commentary request', 'commentary typo', 'english commentary',
    'partial commentary', 'translated', 'translation request', 'check translation',
    'watermark', 'signature', 'dated', 'artist name', 'character name', 'username',
    'twitter username', 'twitter logo', 'web address', 'patreon username', 'patreon logo',
    'pixiv id', 'pixiv username', 'fanbox username', 'weibo username', 'sample watermark',
    'censored', 'bar censor', 'mosaic censoring', 'convenient censoring', 'pointless censoring',
    'comic', '4koma', '2koma', '3koma', 'speech bubble', 'thought bubble', 'sound effects',
    'monochrome', 'greyscale', 'grayscale', 'tagme', 'revision', 'md5 mismatch',
    'third-party edit', 'ai-generated', 'duplicate', 'bad anatomy', 'bad hands', 'bad feet',
    'newest', 'recent', 'mid', 'early', 'oldest', 'fur dataset',
    'multiple views', 'character sheet', 'reference sheet', 'split screen', 'border', 'white border',
]);

const SAMPLE_EXPLICIT_EXACT = new Set([
    'nsfw', 'explicit', 'rating:explicit', 'rating:questionable', 'nude', 'completely nude',
    'topless', 'bottomless', 'nipples', 'areolae', 'pussy', 'vaginal', 'penis', 'cum', 'sex',
    'hetero', 'yuri', 'fellatio', 'paizuri', 'uncensored', 'spread pussy', 'cameltoe',
    'pubic hair', 'female pubic hair', 'genitals', 'no panties', 'no bra', 'undressing',
    'breast squeeze', 'grabbing own breast', 'exposed breasts', 'out-of-frame cunnilingus',
    'lactation', 'sex toy', 'vibrator', 'bondage', 'shibari', 'ahegao', 'orgasm', 'after sex',
    'areola slip', 'nipple slip', 'pussy juice', 'erection', 'testicles', 'anal', 'butt plug',
]);

const SAMPLE_CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

const stripSampleNotes = text => {
    let r = String(text || '');
    let prev;
    do {
        prev = r;
        r = r.replace(/（[^（）]*）/g, '');
    } while (r !== prev);
    return r;
};

const sampleKey = tag => String(tag || '')
    .trim()
    .replace(/^-?\d+(?:\.\d+)?::/, '')
    .replace(/::$/, '')
    .replace(/[{}\[\]]/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

function shuffleCopy(list, rng = Math.random) {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function normalizeBooruTag(raw) {
    const t = String(raw || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 56) return '';
    const k = t.toLowerCase();
    if (k.startsWith('artist:') || k.startsWith('copyright:') || k.startsWith('character:') || k.startsWith('meta:')) return '';
    if (k.startsWith('year ') || /^20\d\d$|^19\d\d$/.test(k)) return '';
    if (k.endsWith('(cosplay)') || k.includes('commentary') || k.includes('watermark') || k.includes('censor')) return '';
    if (k.startsWith('rating:') || SAMPLE_NOISE_EXACT.has(k)) return '';
    if (SAMPLE_CJK_RE.test(t)) return '';
    return t;
}

function parseSampleTemplateId(templateId) {
    const raw = String(templateId || 'sfw_bust').trim().toLowerCase();
    const nsfw = raw.startsWith('nsfw');
    const m = /(head|bust|full|random)$/.exec(raw);
    const shot = m && SAMPLE_SHOTS[m[1]] ? m[1] : 'bust';
    const meta = SAMPLE_SHOTS[shot];
    return {
        id: `${nsfw ? 'nsfw' : 'sfw'}_${shot}`,
        nsfw,
        shot,
        name: `${nsfw ? 'NSFW' : 'SFW'} ${meta.name}`,
        width: meta.width,
        height: meta.height,
        ratio: meta.ratio,
    };
}

function extractBooruCandidates({ posts = [], tags = [], recentChars = [], rng = Math.random } = {}) {
    const recentSet = new Set((recentChars || []).map(sampleKey).filter(Boolean));
    const charSeen = new Set();
    const freshChars = [];
    const oldChars = [];
    const addChar = raw => {
        const clean = normalizeBooruTag(raw);
        if (!clean) return;
        const k = clean.toLowerCase();
        if (k === 'original' || k.startsWith('unknown ') || charSeen.has(k)) return;
        charSeen.add(k);
        if (recentSet.has(k)) oldChars.push(clean);
        else freshChars.push(clean);
    };

    const moodSeen = new Set();
    const moods = [];
    const addMood = raw => {
        const clean = normalizeBooruTag(raw);
        if (!clean || clean.length > 40) return;
        const k = clean.toLowerCase();
        if (/^(?:\d+(?:girl|boy|other)s?|solo|female focus|male focus)$/.test(k)) return;
        if (moodSeen.has(k)) return;
        moodSeen.add(k);
        moods.push(clean);
    };

    for (const post of Array.isArray(posts) ? posts : []) {
        if (!post || typeof post !== 'object') continue;
        const allGeneral = String(post.tag_string_general || '').split(/\s+/).filter(Boolean);
        if (allGeneral.some(t => SAMPLE_SKIP_POST_TAGS.has(t))) continue;
        const postChars = String(post.tag_string_character || '').split(/\s+/).filter(Boolean);
        if (postChars.length >= 1 && postChars.length <= 2) {
            for (const c of postChars) addChar(c);
            for (const g of shuffleCopy(allGeneral, rng).slice(0, 8)) addMood(g);
        }
    }

    for (const tag of shuffleCopy(Array.isArray(tags) ? tags : [], rng)) {
        if (!tag || typeof tag !== 'object') continue;
        if (tag.is_deprecated) continue;
        if (tag.category !== undefined && Number(tag.category) !== 4) continue;
        if (Number(tag.post_count || 0) < 300) continue;
        addChar(tag.name);
    }

    const combinedChars = [...shuffleCopy(freshChars, rng), ...shuffleCopy(oldChars, rng)].slice(0, 28);
    const combinedMoods = shuffleCopy(moods, rng).slice(0, 32);
    return { characters: combinedChars, moodTags: combinedMoods };
}

function buildFallbackSamplePool({ nsfw = false, recentChars = [], rng = Math.random } = {}) {
    const recentSet = new Set((recentChars || []).map(sampleKey).filter(Boolean));
    const fresh = SAMPLE_FALLBACK_CHARACTERS.filter(c => !recentSet.has(sampleKey(c)));
    const used = SAMPLE_FALLBACK_CHARACTERS.filter(c => recentSet.has(sampleKey(c)));
    const characters = [...shuffleCopy(fresh, rng), ...shuffleCopy(used, rng)].slice(0, 24);
    const moodBase = nsfw ? [...SAMPLE_FALLBACK_MOODS_NSFW, ...SAMPLE_FALLBACK_MOODS_SFW.slice(0, 12)] : SAMPLE_FALLBACK_MOODS_SFW;
    return { source: 'fallback', characters, moodTags: shuffleCopy(moodBase, rng).slice(0, 24) };
}

async function fetchJsonWithTimeout(fetchImpl, url, timeoutMs = 6500) {
    const hasAbort = typeof AbortController === 'function';
    const ctrl = hasAbort ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
        const res = await fetchImpl(url, ctrl ? { signal: ctrl.signal } : undefined);
        if (!res || !res.ok) return null;
        return await res.json();
    } catch {
        return null;
    } finally {
        if (timer !== null) clearTimeout(timer);
    }
}

async function fetchDanbooruPool({ nsfw = false, fetchImpl = globalThis.fetch, recentChars = [], rng = Math.random, timeoutMs = 6500, endpoints = SAMPLE_BOORU_ENDPOINTS } = {}) {
    if (typeof fetchImpl === 'function') {
        const ratingQuery = nsfw ? '1girl rating:e' : '1girl rating:g';
        const page = 1 + Math.floor(rng() * 55);
        for (const ep of endpoints) {
            const postsUrl = `${ep.base}/posts.json?limit=24&random=true&tags=${encodeURIComponent(ratingQuery)}`;
            const tagsUrl = `${ep.base}/tags.json?limit=40&page=${page}&search[category]=4&search[order]=count`;
            const [posts, tags] = await Promise.all([
                fetchJsonWithTimeout(fetchImpl, postsUrl, timeoutMs),
                fetchJsonWithTimeout(fetchImpl, tagsUrl, timeoutMs),
            ]);
            const picked = extractBooruCandidates({ posts: Array.isArray(posts) ? posts : [], tags: Array.isArray(tags) ? tags : [], recentChars, rng });
            if (picked.characters.length >= 5) {
                const moodFallback = nsfw ? SAMPLE_FALLBACK_MOODS_NSFW : SAMPLE_FALLBACK_MOODS_SFW;
                return {
                    source: ep.name,
                    characters: picked.characters,
                    moodTags: picked.moodTags.length >= 8 ? picked.moodTags : shuffleCopy(moodFallback, rng).slice(0, 20),
                };
            }
        }
    }
    return buildFallbackSamplePool({ nsfw, recentChars, rng });
}

function buildSampleLlmPrompt({ nsfw = false, shot = 'bust', pool, recentChars = [] }) {
    const info = SAMPLE_SHOTS[shot] || SAMPLE_SHOTS.bust;
    const avoid = (recentChars || []).slice(-12).join(', ');
    const system = `你是 NovelAI / Danbooru 例图提示词策划助手。请严格输出一个 JSON 对象，不要解释，不要 Markdown 代码块之外的任何文字：
{"character":"<danbooru 少女角色英文标签>","frame":"portrait|bust|tall|square|landscape","tags":"<20 到 34 个英文 Danbooru 标签，用英文逗号加空格分隔>"}

规则：
1. 必须从给定的候选角色列表中随机挑选 1 位女性/少女角色（自动跳过男性、性别不明或非人怪物）；若候选碰巧全是男性，则自行挑选一位知名度高的二次元少女角色。
2. 保留该角色的 Danbooru 标准写法（用空格代替下划线；若带原作括号说明，例如 fern (sousou no frieren)，原样保留以便 NovelAI 准确还原）。
3. tags 必须以 ${nsfw ? 'nsfw, 1girl, solo, <character>' : '1girl, solo, <character>'} 开头，随后自然编排：核心特征（仅需 2-4 个防串色特征，避免与角色冲突）、服装、生动姿势与手部动作、表情眼神、镜头角度与景别、具体背景场景、光线与氛围。
4. 景别要求：${info.framingHint}。拒绝单调白底站桩（不要写 simple background / white background / standing straight），每次尽量营造有故事感、适合检验画风色彩与光影表现的随机构图。
5. 分级要求：${nsfw ? 'NSFW 成人向少女插画，自然融入有张力的姿势、衣着状态或裸露与氛围描写。' : 'SFW 全年龄安全向少女插画，严禁出现裸露、内衣暴露、性暗示或 nsfw 标签。'}
6. 严禁输出任何画师标签（artist:）、质量词（masterpiece / best quality / very aesthetic / absurdres / highres / no text 等）、年份、漫画分格词、水印或中文。
7. frame 字段在景别为「随机」时请按构图挑选最合适的画幅（portrait=2:3 竖图，bust=3:4 胸像，tall=9:16 长竖，square=1:1 方图，landscape=3:2 横图）。`;

    const lines = [
        `目标：${nsfw ? 'NSFW' : 'SFW'} · ${info.name}（${info.ratio}）`,
        `候选角色（请从中选 1 位少女角色）：${(pool?.characters || []).join(', ')}`,
        `可选构图/氛围灵感标签（按需挑选 3-6 个并自由拓展，不要生硬堆砌）：${(pool?.moodTags || []).join(', ')}`,
    ];
    if (avoid) lines.push(`尽量避开最近刚抽过的角色：${avoid}`);
    return { system, user: lines.join('\n') };
}

function parseRawLlmSample(raw, pickJson) {
    const cleaned = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!cleaned) throw new Error('AI 返回了空内容，无法生成例图提示词');
    if (typeof pickJson === 'function') {
        try {
            const j = pickJson(cleaned);
            if (j && typeof j === 'object' && (j.tags || j.prompt || j.positive)) {
                return {
                    character: String(j.character || j.char || '').trim(),
                    frame: String(j.frame || '').trim().toLowerCase(),
                    rawTags: String(j.tags || j.prompt || j.positive || '').trim(),
                };
            }
        } catch {}
    }
    const line = cleaned.replace(/```[a-z]*\s*/gi, '').replace(/```/g, '').replace(/\n+/g, ', ').replace(/，/g, ', ').trim();
    const parts = line.split(',').map(s => s.trim()).filter(Boolean);
    const asciiCount = parts.filter(p => /^[a-z0-9()':!?\-_/.\s]+$/i.test(p)).length;
    if (asciiCount < 4) throw new Error('AI 没按要求返回英文 Danbooru 标签：' + cleaned.slice(0, 100));
    const guessChar = parts.find(p => {
        const k = sampleKey(p);
        return k && !['nsfw', 'sfw', '1girl', 'solo'].includes(k) && !SAMPLE_NOISE_EXACT.has(k);
    }) || '';
    return { character: guessChar, frame: '', rawTags: line };
}

function sanitizeSampleTags({ rawTags, character = '', nsfw = false }) {
    const cleanChar = normalizeBooruTag(String(character || '').split(',')[0]);
    const out = [];
    const seen = new Set();
    const pushTag = (raw, { allowCore = false } = {}) => {
        const trimmed = String(raw || '').replace(/^["'`]+|["'`]+$/g, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
        if (!trimmed || trimmed.length > 64 || SAMPLE_CJK_RE.test(trimmed)) return;
        const k = sampleKey(trimmed);
        if (!k || seen.has(k)) return;
        if (!allowCore && (k === '1girl' || k === 'solo' || k === 'sfw' || k === 'rating:general' || k === 'rating:sensitive')) return;
        if (k.startsWith('artist:') || k.startsWith('copyright:') || k.startsWith('meta:')) return;
        if (k.startsWith('year ') || /^20\d\d$|^19\d\d$/.test(k)) return;
        if (SAMPLE_NOISE_EXACT.has(k) || k.includes('watermark') || k.includes('commentary') || k.includes('censor')) return;
        if (!nsfw && (SAMPLE_EXPLICIT_EXACT.has(k) || k.includes('nude') || k.includes('nipple') || k.includes('pussy') || k.includes('penis'))) return;
        if (!allowCore && ['1boy', '2boys', 'multiple boys', 'male focus', '2girls', 'multiple girls'].includes(k)) return;
        seen.add(k);
        out.push(trimmed);
    };

    if (nsfw) pushTag('nsfw', { allowCore: true });
    pushTag('1girl', { allowCore: true });
    pushTag('solo', { allowCore: true });
    if (cleanChar) pushTag(cleanChar, { allowCore: true });

    const parts = String(rawTags || '').replace(/\n+/g, ',').replace(/，/g, ',').split(',');
    for (const part of parts) pushTag(part);

    if (out.length < 5) throw new Error('清洗后的例图标签太少，请检查插件 AI 接口或重试');
    return { character: cleanChar, positive: out.join(', ') };
}

function resolveSampleDimensions({ shot = 'bust', frameKey = '', rng = Math.random } = {}) {
    if (shot !== 'random' && SAMPLE_SHOTS[shot]) {
        const m = SAMPLE_SHOTS[shot];
        return { shot, width: m.width, height: m.height, label: `${m.name} ${m.ratio}` };
    }
    const key = String(frameKey || '').trim().toLowerCase();
    if (SAMPLE_RANDOM_FRAMES[key]) return { ...SAMPLE_RANDOM_FRAMES[key] };
    const values = Object.values(SAMPLE_RANDOM_FRAMES);
    return { ...values[Math.floor(rng() * values.length)] };
}

/** 画师串页填了专属负面词时直接替换主预设 UCP；留空时沿用主预设 UCP */
function resolveSampleNegative({ ticketNeg = '', presetUcp = '' } = {}) {
    const own = stripSampleNotes(ticketNeg).trim().replace(/^,+|,+$/g, '').trim();
    const usedTicketNeg = own.length > 0;
    const raw = usedTicketNeg ? own : stripSampleNotes(presetUcp).trim().replace(/^,+|,+$/g, '').trim();
    const tags = raw.split(',').map(t => t.trim()).filter(Boolean);
    const hasNsfw = tags.some(t => t.toLowerCase() === 'nsfw');
    const negative = hasNsfw
        ? ['nsfw', ...tags.filter(t => t.toLowerCase() !== 'nsfw')].join(', ')
        : tags.join(', ');
    return { negative, usedTicketNeg };
}

function rememberSampleChar(recentChars, character, limit = 40) {
    if (!Array.isArray(recentChars)) return;
    const k = sampleKey(character);
    if (!k) return;
    for (let i = recentChars.length - 1; i >= 0; i--) {
        if (sampleKey(recentChars[i]) === k) recentChars.splice(i, 1);
    }
    recentChars.push(String(character).trim());
    if (recentChars.length > limit) recentChars.splice(0, recentChars.length - limit);
}

async function rollDanbooruSample({
    templateId = 'sfw_random',
    askLLM,
    pickJson,
    fetchImpl = globalThis.fetch,
    recentChars = [],
    rng = Math.random,
    timeoutMs = 6500,
} = {}) {
    if (typeof askLLM !== 'function') throw new Error('插件 AI 接口不可用，请先在「设置 → 翻译和 AI」里配置');
    const info = parseSampleTemplateId(templateId);
    const pool = await fetchDanbooruPool({ nsfw: info.nsfw, fetchImpl, recentChars, rng, timeoutMs });
    const { system, user } = buildSampleLlmPrompt({ nsfw: info.nsfw, shot: info.shot, pool, recentChars });
    const raw = await askLLM(system, user, { maxTokens: 500, temperature: 0.95 });
    const parsed = parseRawLlmSample(raw, pickJson);
    const { character, positive } = sanitizeSampleTags({ rawTags: parsed.rawTags, character: parsed.character, nsfw: info.nsfw });
    const dims = resolveSampleDimensions({ shot: info.shot, frameKey: parsed.frame, rng });
    rememberSampleChar(recentChars, character);
    return {
        templateId: info.id,
        nsfw: info.nsfw,
        shot: info.shot,
        actualShot: dims.shot,
        frameLabel: dims.label,
        width: dims.width,
        height: dims.height,
        character,
        positive,
        source: pool.source,
    };
}

// 漫画核心版纯逻辑模块：干净正文剥离、漫画台 @page/@panel/@character 协议解析与改编、
// 冲突词清洗、分角色出图请求组装、格位坐标估算与前端叠字气泡生成（同时兼容旧版 JSON 页面数据）。

const COMIC_DEFAULT_NEGATIVE = 'lowres, artistic error, worst quality, bad quality, jpeg artifacts, very displeasing, watermark, signature, logo, bad anatomy, bad hands, mismatched pupils, @_@';

const COMIC_NEG_FORBIDDEN = [
    'text', 'chinese text', 'english text', 'japanese text', 'speech bubble', 'thought bubble', 'narration', 'sound effects',
    'comic', 'comic panel', 'panels', 'multiple views', 'multiple scenes', '4koma', '2koma', 'sequence', 'full page comic', 'cut-in',
    'border', 'white border', 'black border', 'ornate border', 'lace border', 'outside border', 'frame', 'outline', 'margins', 'negative space',
    'screentone', 'halftone', 'monochrome', 'greyscale', 'grayscale',
];

const COMIC_BLOCK_RE = /<image\b[^>]*>([\s\S]*?)<\/image>/gi;
const COMIC_PLAN_RE = /<comic_plan\b[^>]*>([\s\S]*?)<\/comic_plan>/gi;
const COMIC_COUNT_TAG_RE = /^(?:\d+\+?(?:boys?|girls?|others?)|solo|multiple (?:boys|girls))$/i;

const bareComicTag = t => String(t || '').trim().replace(/^-?\d+(?:\.\d+)?::/, '').replace(/::$/, '').replace(/[{}\[\]]/g, '').replace(/_/g, ' ').trim().toLowerCase();
const splitComicTags = s => String(s || '').split(/[,\n]/).map(t => t.trim()).filter(Boolean);
const clamp01 = n => Math.max(0, Math.min(1, n));

/** 去掉画风串里自带的人数词（避免单人画风串干扰多人漫画页） */
function stripComicPositiveCounts(pos) {
    return splitComicTags(pos).filter(t => !COMIC_COUNT_TAG_RE.test(bareComicTag(t))).join(', ');
}

/** 去掉会破坏分格/留白/黑白网点的负面词；插件叠字/无对白时自动屏蔽 NAI 自己画字 */
function buildComicNegative(baseNeg, { monochrome = true, overlayText = true } = {}) {
    const drop = new Set(COMIC_NEG_FORBIDDEN.filter(t => monochrome || !['screentone', 'halftone', 'monochrome', 'greyscale', 'grayscale'].includes(t)));
    const kept = splitComicTags(baseNeg || COMIC_DEFAULT_NEGATIVE).filter(t => !drop.has(bareComicTag(t)));
    const extra = [];
    if (monochrome) extra.push('color', 'colorful', 'full color');
    else extra.push('film grain', 'chromatic aberration', 'halftone', 'screentone');
    if (overlayText) extra.push('text', 'speech bubble', 'thought bubble', 'sound effects', 'english text', 'chinese text', 'japanese text', 'letters');
    const seen = new Set(kept.map(bareComicTag));
    for (const tag of extra) {
        const k = bareComicTag(tag);
        if (!seen.has(k)) { seen.add(k); kept.push(tag); }
    }
    return kept.join(', ');
}

/** 剥离思维链、状态栏 <details>、样式脚本、漫画块、角色块和生图标记，只留干净剧情正文 */
function extractComicStory(mes, { startTag = 'image###', endTag = '###' } = {}) {
    let text = String(mes || '');
    text = text.replace(/<\s*(thinking|think[\w-]*|thoughts?|reasoning|plann?ing|plans?|思考|推理|规划|comic_plan|image|details|style|script|人物|外貌变化)(?:\s[^>]*)?>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi, '');
    text = text.replace(/```[\s\S]*?```/g, '');
    const escRe = s => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (startTag && endTag) {
        try { text = text.replace(new RegExp(`${escRe(startTag)}[\\s\\S]*?${escRe(endTag)}`, 'g'), ''); } catch {}
    }
    text = text.replace(/image###[\s\S]*?###/g, '');
    text = text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '');
    return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 识别正文中是否已自带漫画台协议 <image>@page …</image> 块 */
function extractComicBlocks(text) {
    const src = String(text || '');
    const blocks = [];
    let last = 0;
    for (const m of src.matchAll(COMIC_BLOCK_RE)) {
        const inner = m[1].trim();
        if (!/^\s*@(?:page|position)\b/i.test(inner) && !/^\s*\{[\s\S]*"format"\s*:\s*"nai5-comic"/.test(inner)) {
            last = m.index + m[0].length;
            continue;
        }
        const between = src.slice(last, m.index);
        const plans = [...between.matchAll(COMIC_PLAN_RE)];
        const plan = plans.at(-1);
        blocks.push({ inner, plan: plan ? plan[1].trim() : '' });
        last = m.index + m[0].length;
    }
    return blocks;
}

/** 一段 Text: 前面是画面描述，后面是要画/叠进去的台词原文 */
function splitComicText(value) {
    const text = String(value || '').trim();
    const m = /(?:^|\n)[ \t]*Text[ \t]*[:：]/i.exec(text);
    return m ? { visual: text.slice(0, m.index).trim(), text: text.slice(m.index + m[0].length).trim() } : { visual: text, text: '' };
}

/** 分段协议 @page / @panel / @character / @negative / @non_character / @center → 结构化数据 */
function readComicSections(body) {
    const data = { page: { base: '', non_character: '' }, panels: [], manual: false };
    let panel = null, character = null, target = null, buf = [], hasPage = false;
    const flush = () => { if (target) target.o[target.k] = buf.join('\n').trim(); buf = []; };
    const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
        const m = /^\s*@(page|panel|character|negative|non_character|position|center)\b(?:[ \t]+(.*?))?[ \t]*$/i.exec(lines[i]);
        if (!m) {
            if (target) buf.push(lines[i]);
            else if (lines[i].trim()) return { ok: false, reason: `第 ${i + 1} 行不属于任何段落` };
            continue;
        }
        flush();
        target = null;
        const kind = m[1].toLowerCase(), value = String(m[2] || '').trim();
        if (kind === 'position') data.manual = value === 'manual';
        else if (kind === 'page') {
            if (hasPage) return { ok: false, reason: '一页只能有一个 @page' };
            hasPage = true;
            target = { o: data.page, k: 'base' };
        } else if (kind === 'panel') {
            if (!hasPage) return { ok: false, reason: '@panel 要写在 @page 后面' };
            panel = { id: value || `P${data.panels.length + 1}`, description: '', non_character: '', characters: [] };
            data.panels.push(panel);
            character = null;
            target = { o: panel, k: 'description' };
        } else if (kind === 'character') {
            if (!panel) return { ok: false, reason: '@character 要写在某个 @panel 里' };
            character = { id: value || `C${panel.characters.length + 1}`, positive: '', negative: '' };
            panel.characters.push(character);
            target = { o: character, k: 'positive' };
        } else if (kind === 'negative') {
            if (!character) return { ok: false, reason: '@negative 要跟在某个 @character 后面' };
            target = { o: character, k: 'negative' };
        } else if (kind === 'non_character') {
            character = null;
            target = { o: panel || data.page, k: 'non_character' };
        } else if (kind === 'center') {
            const [x, y] = value.split(/[,，]/).map(Number);
            if (character && Number.isFinite(x) && Number.isFinite(y)) character.center = { x: clamp01(x), y: clamp01(y) };
        }
    }
    flush();
    if (!hasPage) return { ok: false, reason: '缺少 @page' };
    return { ok: true, data };
}

/** 按每格开头的 top/bottom/middle/left/right 与 wide/large/narrow/small 估算每格坐标（0–1），支持不对称大小格气泡精准落位 */
function panelBoxesFromSections(data) {
    const panels = data?.panels || [], n = panels.length;
    if (!n) return [];
    const words = p => String(p.description || '').toLowerCase().trim().match(/^(?:top|upper|bottom|lower|middle|center|centre|left|right|wide|large|big|narrow|small|thin)\b[^,\n]*/)?.[0] || '';
    const rowOf = t => /\b(top|upper)\b/.test(t) ? 0 : /\b(bottom|lower)\b/.test(t) ? 2 : /\b(middle|center|centre)\b/.test(t) ? 1 : null;
    const colOf = t => /\bleft\b/.test(t) ? 0 : /\bright\b/.test(t) ? 2 : null;
    const weightOf = t => /\b(wide|large|big)\b/.test(t) ? 1.6 : /\b(narrow|small|thin)\b/.test(t) ? 0.9 : 1;
    const info = panels.map(p => { const t = words(p); return { row: rowOf(t), col: colOf(t), w: weightOf(t) }; });
    let rows = [];
    if (info.every(x => x.row !== null)) {
        const keys = [...new Set(info.map(x => x.row))].sort((a, b) => a - b);
        rows = keys.map(k => info.map((x, i) => x.row === k ? i : -1).filter(i => i >= 0));
    } else if (info.every(x => x.col === null) && n === 4 && /2\s*[x×]\s*2|grid|four[- ]panel/i.test(String(data.page?.base || ''))) {
        rows = [[0, 1], [2, 3]];
    } else {
        for (let i = 0; i < n; i++) {
            const row = rows[rows.length - 1], last = row && info[row[row.length - 1]];
            if (!row || info[i].col === null || !last || last.col === null || info[i].col <= last.col) rows.push([i]);
            else row.push(i);
        }
    }
    const boxes = [];
    rows.forEach((row, r) => {
        row.sort((a, b) => (info[a].col ?? 1) - (info[b].col ?? 1) || a - b);
        const totalW = row.reduce((acc, idx) => acc + info[idx].w, 0) || row.length;
        let xCursor = 0;
        row.forEach(i => {
            const w = info[i].w / totalW;
            boxes[i] = { x: xCursor, y: r / rows.length, w, h: 1 / rows.length };
            xCursor += w;
        });
    });
    return boxes;
}

const cleanCapLines = arr => (arr || [])
    .flatMap(t => String(t || '').replace(/(^|\n)[ \t]*Text[ \t]*[:：][ \t]*/gi, '$1').split(/\n+/))
    .map(s => s.trim())
    .filter(Boolean);

/** 解析单页漫画台分段文本（或 nai5-comic JSON） */
function parseComicSectionPage(inner, { title = '', plan = '', id = '' } = {}) {
    let data;
    const body = String(inner || '').trim();
    if (/^\s*\{/.test(body)) {
        try {
            const j = JSON.parse(body);
            data = {
                page: j.page || {},
                panels: Array.isArray(j.panels) ? j.panels.map((p, idx) => ({
                    id: p.id || `P${idx + 1}`,
                    description: p.description || p.visual || '',
                    non_character: p.non_character || '',
                    characters: (p.characters || []).map((c, ci) => ({
                        id: c.character_id || c.id || `C${ci + 1}`,
                        positive: c.positive || '',
                        negative: c.negative || '',
                        center: c.center,
                    })),
                })) : [],
                manual: j.position_mode === 'manual',
            };
        } catch {
            return { ok: false, reason: '漫画页 JSON 不完整' };
        }
    } else {
        const r = readComicSections(body);
        if (!r.ok) return r;
        data = r.data;
    }

    const pieces = [splitComicText(data.page.base), splitComicText(data.page.non_character)];
    const chars = [];
    const panels = [];
    for (let i = 0; i < data.panels.length; i++) {
        const p = data.panels[i];
        const dSplit = splitComicText(p.description);
        const nSplit = splitComicText(p.non_character);
        pieces.push(dSplit, nSplit);
        const pLines = [dSplit.text, nSplit.text];
        for (const c of p.characters || []) {
            const cSplit = splitComicText(c.positive);
            const negSplit = splitComicText(c.negative);
            if (cSplit.text) pLines.push(cSplit.text);
            if (negSplit.text) pLines.push(negSplit.text);
            const positive = cSplit.visual || String(c.positive || '').trim();
            if (!positive) continue;
            chars.push({
                panel: p.id || `P${i + 1}`,
                id: c.id || `C${chars.length + 1}`,
                positive,
                negative: negSplit.visual,
                ...(data.manual && c.center ? { center: c.center } : {}),
            });
        }
        panels.push({
            id: p.id || `P${i + 1}`,
            visual: [dSplit.visual, nSplit.visual].filter(Boolean).join(', '),
            lines: cleanCapLines(pLines),
        });
    }
    const visual = pieces.map(p => p.visual.replace(/[,，]\s*$/, '')).filter(Boolean).join(', ');
    if (!visual) return { ok: false, reason: '这页没有画面描述' };
    const texts = pieces.map(p => p.text).filter(Boolean);
    const base = visual + (texts.length ? '\nText: ' + texts.join('\n\n') : '');
    const spread = /見開き|double-page spread|2-page spread|wide spread/i.test(base);
    const pageLines = cleanCapLines([splitComicText(data.page.base).text, splitComicText(data.page.non_character).text]);
    const boxes = panelBoxesFromSections(data);
    return {
        ok: true,
        id: id || 'pg_1',
        title: title || plan.split(/[。\n]/)[0]?.slice(0, 24) || '漫画页',
        raw: body,
        plan: String(plan || '').trim(),
        prompt: visual,
        base,
        visual,
        chars,
        manual: !!data.manual,
        spread,
        panels: panels.length ? panels : [{ id: 'P1', visual, lines: pageLines }],
        pageLines: panels.length ? pageLines : [],
        boxes,
    };
}

/** 构造给副 AI 的漫画改编提示词（融合专业商业日漫不对称分格、镜头交流、情绪渐变背景与 NAI V4.5/V5 双驱动写法） */
function buildComicAdaptRequest(story, { pages = 'auto', panels = '3-4', cast = '', before = '', monochrome = true, extra = '' } = {}) {
    const pageNum = Number(pages);
    const pageRule = Number.isFinite(pageNum) && pageNum > 0
        ? ` ${pageNum} 页（把整段剧情从头到尾平均分配到 ${pageNum} 页，不要漏情节）`
        : '若干页（按剧情长短自己定：短的 1–2 页，长的 3–5 页，每个关键转折都要有画面）';
    const panelRule = panels ? `每页 ${panels} 格` : '每页 3–4 格';
    const colorWord = monochrome ? '黑白网点日漫' : '彩色日漫';
    const bgStyleRule = monochrome
        ? '切新场景第一格画清环境建筑；进入对话与心理特写格时多用简洁网点、速度线或留白衬托表情。'
        : '切新场景第一格画清环境建筑；进入密集对话与情绪特写格时主动简化背景，采用符合当下心境的单色或双色柔和渐变背景（如暖橙心动、浅灰紧张、深蓝暗室），让画面焦点完全落在人物神态与视线交流上。';

    const system = '你是资深商业日漫分镜导演，负责把小说 / 角色扮演正文严格忠实地改编成电影感日式漫画页，给 NovelAI V4.5/V5 出图用。\n'
        + '硬性要求：\n'
        + '1. 严守剧情忠实度：必须严格按 <story> 里实际发生的人物、地点、动作、情绪和关键台词来画，绝不编造无关角色、无关场景或跑题情节。\n'
        + '2. 输出格式：每一页先写一组 <comic_plan>（本页剧情、不对称分格设计、每格镜头与对白），紧跟一组 <image>…</image>。只输出这些块，不要任何额外解释。\n'
        + '3. <image> 必须使用漫画台分段文本协议：\n'
        + '   - @page：写整页概览，包含分级（rating:general 或 rating:sensitive）、实际出场总人数词（如 1girl, 1boy）、comic page, asymmetric panels, varied panel sizes, white gutters, black panel borders、画格数量与具体不对称布局、整体色调光影。\n'
        + '   - @panel P1、P2…：首行必须以英文位置与大小词开头，主动使用不对称大小格制造阅读节奏（禁止每页都呆板平均竖排三横格！可交替使用：上宽建立格 + 中排左宽右窄反打格 + 下宽转折格；或上排左窄细节格 + 右宽互动格 + 下排超大情绪特写格 + 右窄侧脸过渡格）。位置词示例：top wide panel / top left narrow panel / top right wide panel / middle left wide panel / middle right narrow panel / bottom wide panel / bottom left large panel / bottom right narrow panel。\n'
        + '   - 镜头与背景节奏：每一页内必须拉开景别变化（全景/中景/过肩镜头/微表情特写/手部或物品细节特写，如握门把手、拉衣摆、绞手指、物件悬念）；' + bgStyleRule + '\n'
        + '   - @character C1、C2…：写在对应 @panel 下，首词用不带数字的 girl / boy / other，严格照抄 <characters> 里的完整英文外貌与衣着标签（或保留 $角色名$），随后写精细微表情与动作标签；除非剧情明确要求直视读者，否则对话与互动格务必加上 -1::looking at viewer:: 并写清真实视线方向（如 looking at another / profile / sidelong glance / looking down / from behind）避免僵硬盯镜头；最后用一句简短英文自然语言句点明该格的具体动作和双人交互关系（NAI V4.5/V5 对「Tag + 短英文动作句」理解最准）。可选 @negative 写该人物要避开的词。\n'
        + '   - Text: 对白、心声、拟声、旁白写在对应段落末尾单独一行「Text: 」后面，用正文语言，每格最多 2 句精炼台词（说话用「…」，心里话用（…），拟声如「咚！」，旁白不加引号）。\n'
        + '4. 标签全部用英文 NovelAI / Danbooru 标签，逗号分隔；不要写画师名（artist:）和质量词（masterpiece 等），画风会另外叠加。\n\n'
        + '格式示例：\n'
        + '<comic_plan>第 1 页：三格不对称布局。P1 左上窄格特写她拉住他衣袖的手；P2 右上宽格两人在夕阳走廊停步侧脸对视；P3 下半大格柔橙渐变背景特写她泛红的脸颊与犹豫眼神。</comic_plan>\n'
        + '<image>\n'
        + '@page\n'
        + 'rating:general, 1girl, 1boy, comic page, 3 panels, asymmetric panels, varied panel sizes, white gutters, black panel borders, top row split left narrow and right wide, bottom large panel, warm sunset lighting\n'
        + '@panel P1\n'
        + 'top left narrow panel, extreme close-up, hand tugging grey blazer sleeve, school corridor background, warm sunlight\n'
        + '@panel P2\n'
        + 'top right wide panel, medium shot, from side, two students standing in sunset corridor, long shadows, soft depth of field\n'
        + '@character C1\n'
        + 'girl, long blonde hair, blue eyes, school uniform, -1::looking at viewer::, looking at another, reaching out, hesitant expression. She reaches forward and gently catches the cuff of his jacket to stop him.\n'
        + 'Text: 「等一下……！」\n'
        + '@character C2\n'
        + 'boy, short dark hair, grey blazer, -1::looking at viewer::, looking back, slightly surprised, profile. He stops mid-step and turns his head back toward her.\n'
        + '@panel P3\n'
        + 'bottom wide panel, upper body, close-up, simple warm orange gradient background, soft bokeh, emotional focus\n'
        + '@character C1\n'
        + 'girl, long blonde hair, blue eyes, school uniform, blush, parted lips, sidelong glance, shy smile, -1::looking at viewer::. She looks up slightly with flushed cheeks and softly invites him after class.\n'
        + 'Text: 「放学后……能顺路来一下我房间吗？」\n'
        + '</image>';

    const user = (cast ? `<characters>\n${cast}\n</characters>\n\n` : '')
        + (before ? `<previous readonly="true">\n${before}\n</previous>\n\n` : '')
        + `<story>\n${story}\n</story>\n\n`
        + `请把 <story> 改编成${pageRule}的${colorWord}，${panelRule}。只画 <story> 里实际发生的情节，用大小错落的不对称分格与丰富景别讲好这段戏，人物外貌严格遵循 <characters> 设定。`
        + (String(extra || '').trim() ? `\n额外要求：${String(extra).trim()}` : '');

    return { system, user };
}

/** 严格校验副 AI 漫画回复：检查标签成对、无截断、逐页可通过解析，防止残缺回复覆盖旧页 */
function validateComicReply(rawText, { single = false } = {}) {
    let t = String(rawText ?? '')
        .replace(/<(think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
        .replace(/(?:&lt;|＜|<)\s*([/／]?)\s*(image|comic_plan)\s*(?:&gt;|＞|>)/gi, (_, slash, name) => '<' + (slash ? '/' : '') + name.toLowerCase() + '>')
        .replace(/<br\s*\/?>/gi, '\n')
        .trim();
    const fail = (n, why) => { throw new Error(`漫画格式错误，第 ${n} 页${why}。已保留原有漫画，请重试。`); };
    if (!/<\/?image\b/i.test(t)) {
        const bare = t.replace(/^\s*(?:`{3,}|~{3,})[\w-]*\s*$/gm, '').trim();
        if (/^[@＠](?:page|position)\b/i.test(bare) && !/<\/?[a-z]/i.test(bare)) {
            const parts = bare.split(/\n(?=\s*[@＠]page\b)/i);
            if (/^[@＠]position\b/i.test(parts[0]) && parts.length > 1) parts.splice(0, 2, parts[0] + '\n' + parts[1]);
            t = parts.map(p => '<image>\n' + p + '\n</image>').join('\n');
        } else if (/^\{/.test(bare) && /"format"\s*:\s*"nai5-comic"/.test(bare)) {
            t = '<image>' + bare + '</image>';
        } else {
            return { validated: false, text: t };
        }
    }
    let open = false, count = 0, plan = false, waiting = false;
    for (const m of t.matchAll(/<(\/?)(image|comic_plan)\b[^>]*>/gi)) {
        const closing = !!m[1];
        if (m[2].toLowerCase() === 'comic_plan') {
            if (open || waiting || closing !== plan) fail(count + 1, '的规划标签不配对');
            plan = !closing;
            waiting = closing;
        } else {
            if (plan || closing !== open) fail(count + 1, open ? '缺少 </image>' : '缺少 <image>');
            open = !closing;
            waiting = false;
            if (closing) count++;
        }
    }
    if (open || plan || waiting) fail(count + 1, '的分镜未写完（疑似被截断）');
    if (count === 0) fail(1, '没有有效的 <image> 块');
    if (single && count > 1) fail(1, '重写返回了多页');
    let index = 0;
    const normalized = t.replace(COMIC_BLOCK_RE, (_, body) => {
        index++;
        let inner = String(body || '').trim();
        if (!inner.startsWith('{')) {
            inner = inner
                .replace(/^[@＠]page[ \t]+([^\n]+)$/gim, '@page\n$1')
                .replace(/^[@＠](panel|character)[ \t]+([\w-]+)[ \t]*[:：][ \t]*(.+)$/gim, '@$1 $2\n$3')
                .replace(/^＠/gm, '@');
            const tail = inner.slice(inner.lastIndexOf('\n@') + 1);
            if (/^@(?:panel|character)\b[^\n]*\n?\s*$/i.test(tail)) fail(index, '末尾只有标题没有画面内容');
        }
        const parsed = parseComicSectionPage(inner);
        if (!parsed.ok) fail(index, '：' + parsed.reason);
        return '<image>\n' + inner + '\n</image>';
    });
    return { validated: true, text: normalized };
}

/** 解析副 AI 输出：先做严格格式校验（残缺/截断直接抛错不覆盖旧页），兼容旧 JSON 回退 */
function parseComicAdaptOutput(rawText) {
    const check = validateComicReply(rawText);
    const t = check.text;
    if (check.validated) {
        const blocks = extractComicBlocks(t);
        const out = [];
        for (const b of blocks) {
            const parsed = parseComicSectionPage(b.inner, { plan: b.plan, id: `pg_${out.length + 1}` });
            if (parsed.ok) out.push(parsed);
        }
        if (out.length) return out;
    }
    // 兜底：兼容未输出 <image> 而是吐出 JSON 的小模型（且把 panels[].visual 全部拼入，绝不丢格）
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) {
        try {
            const jsonPages = normalizeComicPages(JSON.parse(t.slice(a, b + 1)));
            if (jsonPages.length) return jsonPages;
        } catch {}
    }
    throw new Error('AI 没有按漫画分段格式输出（缺少 <image>@page …</image>），已保留原有漫画，请重试或换一个更听话的 AI 模型');
}

/** 单句对白类型判定：说话 / 心里话 / 拟声 / 旁白 */
function comicLineKind(line) {
    const t = String(line || '').trim();
    if (!t) return null;
    if (/^[「『“"][\s\S]*[」』”"]$/.test(t)) return { kind: 'speech', text: t.replace(/^[「『“"]|[」』”"]$/g, '').trim() };
    if (/^[（(][\s\S]*[）)]$/.test(t)) return { kind: 'thought', text: t.replace(/^[（(]|[）)]$/g, '').trim() };
    const bare = t.replace(/[!！?？~～…ー\s]/g, '');
    if (bare && bare.length <= 6 && (/^[゠-ヿ぀-ゟ]+$/.test(bare) || /^[A-Z]+$/.test(bare) || (/[!！]+$/.test(t) && bare.length <= 4 && !/[，。,.]/.test(t)))) {
        return { kind: 'sfx', text: t };
    }
    return { kind: 'narr', text: t };
}

/** 根据格数估算每格区域（日漫从右上往左下阅读顺序，作无位置词时的兜底） */
function panelBoxesFor(count) {
    const n = Math.max(1, Math.min(8, Number(count) || 1));
    if (n === 1) return [{ x: 0.02, y: 0.02, w: 0.96, h: 0.96 }];
    if (n === 2) return [{ x: 0.02, y: 0.02, w: 0.96, h: 0.47 }, { x: 0.02, y: 0.51, w: 0.96, h: 0.47 }];
    if (n === 3) return [
        { x: 0.02, y: 0.02, w: 0.96, h: 0.31 },
        { x: 0.02, y: 0.35, w: 0.96, h: 0.31 },
        { x: 0.02, y: 0.68, w: 0.96, h: 0.30 },
    ];
    if (n === 4) return [
        { x: 0.51, y: 0.02, w: 0.47, h: 0.47 },
        { x: 0.02, y: 0.02, w: 0.47, h: 0.47 },
        { x: 0.51, y: 0.51, w: 0.47, h: 0.47 },
        { x: 0.02, y: 0.51, w: 0.47, h: 0.47 },
    ];
    const rows = Math.ceil(n / 2);
    const h = 0.94 / rows;
    const boxes = [];
    for (let i = 0; i < n; i++) {
        const r = Math.floor(i / 2);
        const col = i % 2;
        const isLastSingle = i === n - 1 && n % 2 === 1;
        boxes.push({
            x: isLastSingle ? 0.02 : (col === 0 ? 0.51 : 0.02),
            y: 0.02 + r * (h + 0.015),
            w: isLastSingle ? 0.96 : 0.47,
            h,
        });
    }
    return boxes;
}

/** 兼容旧版 JSON 分镜规范化（保留并拼合每格 visual，不再丢弃逐格内容） */
function normalizeComicPages(raw) {
    const arr = Array.isArray(raw) ? raw : (Array.isArray(raw?.pages) ? raw.pages : []);
    const pages = [];
    for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const prompt = String(item.prompt || item.visual || item.tags || '').trim();
        const rawPanels = Array.isArray(item.panels) ? item.panels : [];
        const panels = rawPanels.map((p, idx) => {
            if (typeof p === 'string') return { id: `P${idx + 1}`, visual: p.trim(), lines: [] };
            const visual = String(p?.visual || p?.prompt || p?.desc || '').trim();
            const rawLines = Array.isArray(p?.lines) ? p.lines : (Array.isArray(p?.dialogue) ? p.dialogue : (p?.text ? [p.text] : []));
            const lines = rawLines.flatMap(x => String(x || '').split(/\n+/)).map(s => s.trim()).filter(Boolean);
            return { id: String(p?.id || `P${idx + 1}`), visual, lines };
        }).filter(p => p.visual || p.lines.length);
        const panelVisuals = panels.map(p => p.visual).filter(Boolean).join(', ');
        const combinedPrompt = [prompt, panelVisuals].filter(Boolean).join(', ');
        if (!combinedPrompt) continue;
        const pageLines = (Array.isArray(item.lines) ? item.lines : (item.narration ? [item.narration] : []))
            .flatMap(x => String(x || '').split(/\n+/)).map(s => s.trim()).filter(Boolean);
        pages.push({
            id: String(item.id || `pg_${pages.length + 1}`),
            title: String(item.title || `第 ${pages.length + 1} 页`).trim(),
            prompt: combinedPrompt,
            visual: combinedPrompt,
            chars: [],
            panels: panels.length ? panels : [{ id: 'P1', visual: combinedPrompt, lines: pageLines }],
            pageLines: panels.length ? pageLines : [],
        });
    }
    return pages;
}

/** 组装单页漫画生图正面词（兼容旧测试签名） */
function buildComicPagePrompt(page, { stylePrompt = '', monochrome = true, expand = v => v } = {}) {
    const cleanStyle = stripComicPositiveCounts(stylePrompt);
    const parsed = page?.raw ? parseComicSectionPage(page.raw) : null;
    const rawVisual = parsed?.ok ? parsed.visual : String(page?.visual || page?.prompt || '');
    const body = expand(rawVisual);
    const hasComicWord = /\b(?:comic|manga|panels?|2koma|4koma)\b/i.test(body);
    const panelCount = Math.max(1, page?.panels?.length || 1);
    const gridTag = hasComicWord ? '' : (panelCount === 1 ? 'comic' : panelCount === 2 ? 'comic, 2koma, 2 panels' : panelCount === 4 ? 'comic, 4koma, 4 panels, 2x2 grid' : `comic, ${panelCount} panels, multiple views`);
    const bwTag = monochrome ? 'monochrome, greyscale, manga, screentone' : '';
    return [cleanStyle, bwTag, gridTag, body].map(x => String(x || '').trim()).filter(Boolean).join(', ');
}

/** 组装完整的 NovelAI 漫画出图请求（绕开主预设 UCP 冲突，支持分角色 chars，V3/酒馆平滑降级） */
function buildComicGenRequest(page, {
    stylePrompt = '',
    styleNeg = '',
    extraNeg = '',
    aqt = '',
    monochrome = true,
    overlayText = true,
    width = 832,
    height = 1216,
    canSplit = true,
    expand = v => v,
} = {}) {
    const parsed = page?.raw ? parseComicSectionPage(page.raw) : null;
    const effective = parsed?.ok ? parsed : page;
    let w = Number(width) || 832, h = Number(height) || 1216;
    if (effective?.spread && w < h) [w, h] = [h, w];

    const basePos = buildComicPagePrompt(effective, { stylePrompt, monochrome, expand });
    const rawChars = Array.isArray(effective?.chars) ? effective.chars : [];
    const expandedChars = rawChars.map(c => ({
        prompt: String(expand(c.positive || c.prompt || '') || '').trim(),
        uc: String(c.negative || c.uc || '').trim(),
        ...(c.center ? { center: c.center } : {}),
    })).filter(c => c.prompt);

    const mergeUnique = (...parts) => {
        const out = [], seen = new Set();
        for (const p of parts) {
            for (const tok of splitComicTags(p)) {
                const k = bareComicTag(tok);
                if (!k || seen.has(k)) continue;
                seen.add(k);
                out.push(tok);
            }
        }
        return out.join(', ');
    };

    const chars = canSplit ? expandedChars : [];
    const positive = canSplit
        ? mergeUnique(basePos, aqt)
        : mergeUnique(basePos, ...expandedChars.map(c => c.prompt), aqt);
    const baseNeg = [COMIC_DEFAULT_NEGATIVE, styleNeg, extraNeg].filter(Boolean).join(', ');
    const negative = buildComicNegative(baseNeg, { monochrome, overlayText });
    return { positive, negative, chars, width: w, height: h, noVibe: true, replaceUcp: true };
}

/** 生成前端叠字气泡 HTML：按每格 Flex 容器严格约束在当前格内，默认横排贴格底留出人物面部，零重叠/零越界 */
function renderComicBubblesHtml(page, { esc = s => String(s), fontSize = 'clamp(8px,2.7cqw,12px)', vertical = false, show = true } = {}) {
    if (!show || !page) return '';
    const panels = Array.isArray(page.panels) ? page.panels : [];
    const parsedBoxes = Array.isArray(page.boxes) && page.boxes.length === panels.length ? page.boxes : null;
    const boxes = parsedBoxes || panelBoxesFor(panels.length || 1);
    const fs = String(fontSize || 'clamp(8px,2.7cqw,12px)');
    const base = `font-size:${fs} !important;line-height:1.35 !important;font-family:'Noto Serif SC','Songti SC',serif !important;margin:0 !important;letter-spacing:0 !important;text-indent:0 !important`;
    const pct = v => (v * 100).toFixed(2) + '%';
    const out = [];
    const pageLines = (page.pageLines || []).map(x => String(x || '').trim()).filter(Boolean);
    if (pageLines.length) {
        out.push(`<div class="pc-cb2 narr page" style="position:absolute;left:50%;top:6px;transform:translateX(-50%);max-width:86%;${base}">${pageLines.map(esc).join('<br>')}</div>`);
    }
    panels.forEach((panel, i) => {
        const lines = (panel.lines || []).map(comicLineKind).filter(Boolean);
        if (!lines.length) return;
        const b = boxes[i] || { x: 0, y: i / Math.max(1, panels.length), w: 1, h: 1 / Math.max(1, panels.length) };
        const topItems = [];
        const botItems = [];
        const talk = lines.filter(l => l.kind === 'speech' || l.kind === 'thought');
        let talkIdx = 0;
        for (const l of lines) {
            const tx = esc(l.text).replace(/\n+/g, '<br>');
            if (l.kind === 'narr') {
                topItems.push(`<div class="pc-cb2 narr" style="${base}">${tx}</div>`);
            } else if (l.kind === 'sfx') {
                topItems.push(`<div class="pc-cb2 sfx" style="${base};font-size:calc(${fs} * 1.45) !important">${tx}</div>`);
            } else {
                const align = talk.length <= 1 ? 'center' : (talkIdx % 2 === 0 ? 'flex-start' : 'flex-end');
                botItems.push(`<div class="pc-cb2 ${l.kind}${vertical ? ' v' : ''}" style="align-self:${align};${base}">${tx}</div>`);
                talkIdx++;
            }
        }
        out.push(
            `<div class="pc-cpanel-box" style="left:${pct(b.x)};top:${pct(b.y)};width:${pct(b.w)};height:${pct(b.h)}">`
            + (topItems.length ? `<div class="pc-cp-top">${topItems.join('')}</div>` : '<div></div>')
            + (botItems.length ? `<div class="pc-cp-bot">${botItems.join('')}</div>` : '')
            + `</div>`
        );
    });
    return out.length ? `<div class="pc-comic-caps">${out.join('')}</div>` : '';
}

// 角色库 & 衣柜深化纯逻辑函数（同人角色外貌合成、角色生图景别过滤、正文 40 楼提取、内容拦截识别与分段合并）

const GENDER_TOKEN_RE = /^(?:1girl|1boy|girl|boy|male focus|female focus|solo|adult|mature female|mature male)$/i;
const PORTRAIT_CUT_RE = /\b(?:full body|standing|sitting|kneeling|lying|on back|on stomach|walking|running|legs|thighs|feet|barefoot|shoes?|boots?|sneakers?|sandals?|heels?|socks?|thighhighs?|stockings?|pantyhose|skirt|pants|shorts|jeans|trousers|underwear|panties)\b/i;
const UPPER_CUT_RE = /\b(?:full body|feet|barefoot|shoes?|boots?|sneakers?|sandals?|heels?|socks?|thighhighs?|stockings?|pantyhose|anklets?|legwear)\b/i;
const BLOCKED_ERR_RE = /PROHIBITED_CONTENT|SAFETY|HARM_CATEGORY|content[_\s-]?filter|policy[_\s-]?violation|blocked|refus|unsafe|inappropriate|敏感|违规|内容限制|审核拦截/i;

/**
 * 同人角色外貌合成：
 * - canonOn 为真且填了 canonTag 时：
 *   - 未勾 canonKeepLook：只发性别词 + canonTag（让 NAI 照原作画）
 *   - 勾选 canonKeepLook：canonTag + 固定外貌去重合并（冷门同人更稳）
 * - 否则原样返回 appearanceText
 */
function canonLookTags(character, appearanceText) {
    const app = String(appearanceText ?? '').trim();
    const canonTag = String(character?.canonTag ?? '').trim();
    if (!character?.canonOn || !canonTag) return app;
    const split = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
    const appTokens = split(app);
    const genderTokens = appTokens.filter(t => GENDER_TOKEN_RE.test(t));
    const canonTokens = split(canonTag);
    const combined = character.canonKeepLook
        ? [...genderTokens, ...canonTokens, ...appTokens]
        : [...genderTokens, ...canonTokens];
    const seen = new Set();
    const out = [];
    for (const tok of combined) {
        const k = tok.toLowerCase().replace(/\s+/g, ' ');
        if (!k || seen.has(k)) continue;
        seen.add(k);
        out.push(tok);
    }
    return out.join(', ');
}

/** 角色生图：按头像 / 半身 / 全身过滤冲突词并返回推荐尺寸与景别标签 */
function charTestFraming(shot = 'upper') {
    const mode = ['portrait', 'upper', 'full'].includes(shot) ? shot : 'upper';
    if (mode === 'portrait') return { mode, width: 832, height: 832, shotTags: 'portrait, close-up, head shot, looking at viewer', cutRe: PORTRAIT_CUT_RE };
    if (mode === 'full') return { mode, width: 768, height: 1344, shotTags: 'full body, standing, looking at viewer', cutRe: null };
    return { mode: 'upper', width: 832, height: 1024, shotTags: 'upper body, cowboy shot, looking at viewer', cutRe: UPPER_CUT_RE };
}

function filterCharTestTags(tagString, shot = 'upper') {
    const { cutRe } = charTestFraming(shot);
    const tokens = String(tagString || '').split(',').map(x => x.trim()).filter(Boolean);
    if (!cutRe) return tokens.join(', ');
    return tokens.filter(t => /^artist\s*:/i.test(t) || !cutRe.test(t)).join(', ');
}

/** 从最近 N 楼聊天记录提取干净正文，供「从聊天正文读出人物」使用 */
function buildChatCastExcerpt(chatMessages, limit = 40, maxChars = 48000) {
    const list = (Array.isArray(chatMessages) ? chatMessages : [])
        .filter(m => m && !m.is_system && String(m.mes || '').trim())
        .slice(-limit);
    const cleaned = list.map((m, idx) => {
        let text = String(m.mes || '');
        text = text.replace(/<\s*(think[\w-]*|thoughts?|reasoning|plann?ing|plans?|思考|推理)(?:\s[^>]*)?>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi, '');
        text = text.replace(/```[\s\S]*?```/g, '');
        text = text.replace(/image###[\s\S]*?###/g, '');
        text = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (!text) return '';
        return `【${m.name || (m.is_user ? 'User' : 'Char')} · #${idx + 1}】\n${text}`;
    }).filter(Boolean);
    const joined = cleaned.join('\n\n');
    return joined.length > maxChars ? joined.slice(-maxChars) : joined;
}

function isContentBlockError(err) {
    const msg = String(err?.providerMessage || err?.message || err || '');
    return BLOCKED_ERR_RE.test(msg);
}

/** 分段读取人物结果按名字/别名去重合并 */
function mergeExtractedPeople(peopleList) {
    const merged = [];
    const pairKey = x => (typeof x === 'string' ? x : x?.en || '').trim().toLowerCase();
    for (const p of Array.isArray(peopleList) ? peopleList : []) {
        if (!p || typeof p !== 'object') continue;
        const name = String(p.name || '').trim();
        if (!name) continue;
        const aliases = (Array.isArray(p.aliases) ? p.aliases : []).map(x => String(x || '').trim()).filter(Boolean);
        const hit = merged.find(m => m.name === name || m.aliases.includes(name) || aliases.includes(m.name));
        if (!hit) {
            merged.push({
                name,
                aliases: [...new Set(aliases.filter(a => a !== name))],
                appearance: Array.isArray(p.appearance) ? [...p.appearance] : [],
                outfit: Array.isArray(p.outfit) ? [...p.outfit] : [],
                nsfw: Array.isArray(p.nsfw) ? [...p.nsfw] : [],
                canon: String(p.canon || '').trim(),
            });
            continue;
        }
        for (const a of [name, ...aliases]) {
            if (a && a !== hit.name && !hit.aliases.includes(a)) hit.aliases.push(a);
        }
        for (const k of ['appearance', 'outfit', 'nsfw']) {
            const seen = new Set(hit[k].map(pairKey));
            for (const x of Array.isArray(p[k]) ? p[k] : []) {
                const pk = pairKey(x);
                if (pk && !seen.has(pk)) { hit[k].push(x); seen.add(pk); }
            }
        }
        if (!hit.canon && p.canon) hit.canon = String(p.canon).trim();
    }
    return merged;
}

// 独立 IndexedDB 历史生图记录（默认最多 2000 条，完全不占画师库主存档）

function createHistoryStore({ idb = globalThis.indexedDB, maxItems = 2000 } = {}) {
    const DB_NAME = 'zhiku_history';
    const STORE = 'entries';
    let dbp = null;
    let list = [];
    let loaded = false;
    let loading = null;
    let idbOk = !!idb;
    let queue = Promise.resolve();

    const open = () => (dbp ||= new Promise((resolve, reject) => {
        if (!idb) { reject(new Error('IndexedDB unavailable')); return; }
        const req = idb.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(STORE)) {
                req.result.createObjectStore(STORE, { keyPath: 'id' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    }).catch(e => { dbp = null; throw e; }));

    const tx = async (mode, fn) => {
        const db = await open();
        return new Promise((resolve, reject) => {
            const t = db.transaction(STORE, mode);
            let req;
            t.oncomplete = () => resolve(req?.result);
            t.onerror = t.onabort = () => reject(t.error || new Error('History tx aborted'));
            try { req = fn(t.objectStore(STORE)); } catch (e) { t.abort(); reject(e); }
        });
    };

    const serial = fn => {
        const next = queue.then(fn);
        queue = next.catch(() => {});
        return next;
    };

    const dedupeSort = rows => {
        const seen = new Set();
        return rows
            .filter(x => x && x.id && x.image)
            .sort((a, b) => (b.at || 0) - (a.at || 0))
            .filter(x => { if (seen.has(x.id)) return false; seen.add(x.id); return true; });
    };

    function load() {
        return (loading ||= (async () => {
            if (!idbOk) { loaded = true; return list; }
            try {
                const stored = (await tx('readonly', st => st.getAll())) || [];
                list = dedupeSort(stored);
            } catch (e) {
                idbOk = false;
                console.warn('[智库] 历史生图 IndexedDB 打开失败，退回内存记录', e);
            }
            loaded = true;
            return list;
        })());
    }

    function add(entry) {
        return serial(async () => {
            await load();
            if (!entry || !entry.image) return;
            const item = {
                id: entry.id || ('h_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7)),
                at: Number(entry.at) || Date.now(),
                image: String(entry.image),
                prompt: String(entry.prompt || ''),
                negative: String(entry.negative || ''),
                size: String(entry.size || ''),
                seed: entry.seed ?? '',
                source: String(entry.source || 'studio'),
            };
            const merged = dedupeSort([item, ...list]);
            const kept = merged.slice(0, maxItems);
            const dropped = merged.slice(maxItems).map(x => x.id);
            if (idbOk) {
                try {
                    await tx('readwrite', st => {
                        st.put(item);
                        for (const id of dropped) st.delete(id);
                    });
                } catch (e) {
                    idbOk = false;
                    console.warn('[智库] 历史生图写入失败', e);
                }
            }
            list = kept;
        });
    }

    function remove(id) {
        return serial(async () => {
            await load();
            list = list.filter(x => x.id !== id);
            if (idbOk) {
                try { await tx('readwrite', st => st.delete(id)); } catch {}
            }
        });
    }

    function clear() {
        return serial(async () => {
            await load();
            list = [];
            if (idbOk) {
                try { await tx('readwrite', st => st.clear()); } catch {}
            }
        });
    }

    return {
        load,
        loaded: () => loaded,
        all: () => list,
        count: () => list.length,
        add,
        remove,
        clear,
    };
}

// 画师库多端合并与墓碑/复活时间管理（防删过又加回来的死循环）

const LIBRARY_MAPS = [
    'artists', 'groups', 'collections', 'characters', 'outfits',
    'vibeGroups', 'charRefGroups', 'blacklist', 'bindings', 'chatCast',
];

function recordLibraryDeletes(data, before, now = Date.now()) {
    if (!data || typeof data !== 'object') return;
    data.options ||= {};
    const ts = Number(data.options.savedAt) || now;
    const deleted = (data.options.libraryDeleted ||= {});
    const revived = (data.options.libraryRevived ||= {});
    for (const key of LIBRARY_MAPS) {
        const cur = data[key] || {};
        const prev = before?.[key] || {};
        for (const id of Object.keys(prev)) {
            if (!Object.hasOwn(cur, id)) {
                (deleted[key] ||= {})[id] = ts;
            }
        }
        for (const id of Object.keys(cur)) {
            if (deleted[key]?.[id]) {
                delete deleted[key][id];
                (revived[key] ||= {})[id] = ts;
            }
        }
    }
}

function mergeLibraryAdditions(data, other) {
    if (!data || !other || typeof other !== 'object') return 0;
    data.options ||= {};
    const deleted = (data.options.libraryDeleted ||= {});
    const revived = (data.options.libraryRevived ||= {});
    let added = 0;

    for (const key of LIBRARY_MAPS) {
        const target = (data[key] ||= {});
        const revMap = (revived[key] ||= {});
        const delMap = (deleted[key] ||= {});

        // 1) 合并两边复活时间（取较大值）
        for (const [id, at] of Object.entries(other.options?.libraryRevived?.[key] || {})) {
            const t = Number(at);
            if (Number.isFinite(t) && t > 0) revMap[id] = Math.max(Number(revMap[id]) || 0, t);
        }
        // 2) 合并两边删除墓碑（取较大值），但若复活时间 >= 删除时间则墓碑作废
        for (const [id, at] of Object.entries(other.options?.libraryDeleted?.[key] || {})) {
            const t = Number(at);
            if (Number.isFinite(t) && t > 0) delMap[id] = Math.max(Number(delMap[id]) || 0, t);
        }
        for (const id of Object.keys(delMap)) {
            if ((Number(revMap[id]) || 0) >= (Number(delMap[id]) || 0)) {
                delete delMap[id];
            }
        }
        // 3) 清理有效墓碑对应条目
        for (const id of Object.keys(delMap)) {
            delete target[id];
        }
        // 4) 合入对方新增且未被有效墓碑删除的条目
        for (const [id, item] of Object.entries(other[key] || {})) {
            if (['__proto__', 'prototype', 'constructor'].includes(id)) continue;
            if (delMap[id] || Object.hasOwn(target, id)) continue;
            target[id] = structuredClone(item);
            added++;
        }
    }

    // 合入的新画师组不能引用已被显式删除的画师
    for (const group of Object.values(data.groups || {})) {
        if (Array.isArray(group.members)) {
            group.members = group.members.filter(m => data.artists[m.artistId]);
        }
    }
    return added;
}

function libraryEntryCount(d) {
    if (!d || typeof d !== 'object') return 0;
    return LIBRARY_MAPS.reduce((sum, k) => sum + Object.keys(d[k] || {}).length, 0);
}

// 画师串 / 单个画师独立出图参数（模型、采样器、噪声计划、步数、CFG、Rescale）
// 空项沿用全局设置；用这串出图时临时套用，不改全局设置。

const TICKET_PARAM_KEYS = ['steps', 'cfg', 'rescale', 'sampler', 'schedule'];

function hasTicketParams(it) {
    if (!it || typeof it !== 'object') return false;
    return String(it.model ?? '').trim() !== '' || TICKET_PARAM_KEYS.some(k => String(it[k] ?? '').trim() !== '');
}

function applyItemParams(baseSettings, it) {
    if (!hasTicketParams(it)) return baseSettings;
    const out = { ...baseSettings };
    const num = (v, lo, hi) => {
        if (String(v ?? '').trim() === '') return null;
        const n = Number(v);
        return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
    };
    const model = String(it.model ?? '').trim();
    if (model && /^nai-diffusion-/.test(model)) out.novelaimode = model;
    const steps = num(it.steps, 1, 50);
    const cfg = num(it.cfg, 0, 30);
    const rescale = num(it.rescale, 0, 1);
    if (steps != null) out.novelai_steps = Math.round(steps);
    if (cfg != null) out.nai3Scale = cfg;
    if (rescale != null) out.cfg_rescale = rescale;
    if (typeof it.sampler === 'string' && /^(?:k_\w+|ddim_v3)$/.test(it.sampler)) out.novelai_sampler = it.sampler;
    if (typeof it.schedule === 'string' && /^\w+$/.test(it.schedule)) out.Schedule = it.schedule;
    return out;
}

/**
 * 根据当前发送的正面提示词，匹配命中的画师串 / 单个画师（设了独立出图参数的）：
 * - 正面里必须包含该串的全部标签；命中多串时取标签数最多的那串（画师组优先于单个画师）。
 * - 单个画师仅在它自己就是 d.active，或者正面里只有它 1 位画师时生效（避免组内单个画师覆盖整组参数）。
 */
function findTicketParamsFor(d, positive, M) {
    if (!d || !M) return null;
    const norm = t => String(t).trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s+::/g, '::');
    const tagsOf = str => String(str || '').split(/[,\n]/).map(norm).filter(Boolean);
    const pos = tagsOf(positive);
    const have = new Set(pos);
    const artistsInPos = pos.filter(t => /^(?:-?\d+(?:\.\d+)?::)?\W*artist:/.test(t)).length;
    const cands = [];
    if (d.active) {
        const t = M.resolveTicket(d, d.active);
        if (hasTicketParams(t?.item)) cands.push([d.active, t.item]);
    }
    for (const g of Object.values(d.groups || {})) {
        if (hasTicketParams(g)) cands.push([{ type: 'group', id: g.id }, g]);
    }
    for (const a of Object.values(d.artists || {})) {
        if (hasTicketParams(a)) cands.push([{ type: 'artist', id: a.id }, a]);
    }
    let best = null, bestN = 0;
    for (const [ref, it] of cands) {
        if (ref.type === 'artist' && !(d.active?.type === 'artist' && d.active.id === ref.id) && artistsInPos > 1) continue;
        const tags = tagsOf(M.ticketString(d, ref));
        if (tags.length > bestN && tags.every(t => have.has(t))) {
            best = it;
            bestN = tags.length;
        }
    }
    return best;
}

// NovelAI 流式返回 / 多图 ZIP 最终图挑选与防预览噪点校验

function pngPixelArea(u8) {
    try {
        if (!(u8 instanceof Uint8Array) || u8.length < 24) return 0;
        if (u8[0] !== 0x89 || u8[1] !== 0x50 || u8[2] !== 0x4e || u8[3] !== 0x47) return 0;
        const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        return dv.getUint32(16) * dv.getUint32(20);
    } catch {
        return 0;
    }
}

/** 从可能包含多张拼接 PNG（流式预览 + 最终图）的字节流中切出所有 PNG 帧 */
function extractPngFrames(u8) {
    if (!(u8 instanceof Uint8Array) || u8.length < 24) return [];
    const frames = [];
    let i = 0;
    while (i + 8 <= u8.length) {
        if (u8[i] === 0x89 && u8[i + 1] === 0x50 && u8[i + 2] === 0x4e && u8[i + 3] === 0x47 &&
            u8[i + 4] === 0x0d && u8[i + 5] === 0x0a && u8[i + 6] === 0x1a && u8[i + 7] === 0x0a) {
            // 扫描 IEND 块结束位置（49 45 4E 44 AE 42 60 82）
            let end = -1;
            let p = i + 8;
            while (p + 12 <= u8.length) {
                const dv = new DataView(u8.buffer, u8.byteOffset + p, 8);
                const len = dv.getUint32(0);
                const isIend = u8[p + 4] === 0x49 && u8[p + 5] === 0x45 && u8[p + 6] === 0x4e && u8[p + 7] === 0x44;
                const next = p + 12 + len;
                if (next > u8.length) break;
                p = next;
                if (isIend) { end = p; break; }
            }
            if (end > i) {
                frames.push(u8.subarray(i, end));
                i = end;
                continue;
            }
            frames.push(u8.subarray(i));
            break;
        }
        i++;
    }
    return frames;
}

/**
 * 从候选图列表中按 PNG 像素面积挑出最终图（同最大面积取最后一张）。
 * 若已知目标尺寸 want={w,h} 且最大图面积小于目标面积的 25%，说明只收到中间预览图，抛出可重试错误。
 */
function pickFinalImageFrame(list, want = null) {
    if (!Array.isArray(list) || !list.length) throw new Error('响应里没有图片');
    const sizes = list.map(f => (f instanceof Uint8Array ? pngPixelArea(f) : 0));
    let best = list.length - 1;
    if (sizes.some(Boolean)) {
        const max = Math.max(...sizes);
        best = sizes.lastIndexOf(max);
    }
    const wantArea = want && Number(want.w) > 0 && Number(want.h) > 0 ? Number(want.w) * Number(want.h) : 0;
    if (wantArea && sizes[best] > 1 && sizes[best] < wantArea * 0.25) {
        throw Object.assign(
            new Error('只收到生成中的预览图，最终图没传回来（多半是连接中途断了或站点超时）。重试一下；老是这样就把尺寸或步数调小，或换个连接方式'),
            { retryable: true }
        );
    }
    return list[best];
}

// 剩余额度（Anlas / 中转站点数）URL 推导与响应解析。
// 支持 NovelAI 官方 /user/subscription、酒馆 /api/novelai/status，以及常见第三方中转站余额字段。

/** 从第三方站点地址推导 /user/subscription 查询地址。 */
function quotaUrlForSite(siteUrl) {
    const raw = String(siteUrl || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    // 去掉常见的生图路径后缀，得到站点根路径
    const base = raw
        .replace(/\/ai\/generate-image(?:-stream)?$/i, '')
        .replace(/\/generate-image$/i, '')
        .replace(/\/user\/subscription$/i, '');
    return base + '/user/subscription';
}

function finiteNumber(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v.trim());
        if (Number.isFinite(n)) return n;
    }
    return null;
}

/** 解析 V5 随时间恢复的滚动额度（usage.percent / purchasedPercent / isNegative）。 */
function parseV5Usage(json) {
    const u = json?.usage || json?.subscription?.usage || json?.data?.usage;
    if (!u || typeof u !== 'object') return null;
    const pct = finiteNumber(u.percent);
    if (pct === null) return null;
    const signed = u.isNegative && pct > 0 ? -pct : pct;
    const extra = finiteNumber(u.purchasedPercent) ?? 0;
    const pctText = Number.isInteger(signed) ? String(signed) : signed.toFixed(1).replace(/\.0$/, '');
    const extraText = extra > 0 ? `+${Math.round(extra)}%` : '';
    const label = `V5 ${pctText}%${extraText}`;
    const nextSec = finiteNumber(u.timeUntilNextPercent);
    let note = '';
    if (nextSec !== null && nextSec > 0) {
        const mins = Math.ceil(nextSec / 60);
        note = mins >= 60 ? `约 ${Math.floor(mins / 60)}h${mins % 60 ? (mins % 60) + 'm' : ''} 后 +1%` : `约 ${mins} 分钟后 +1%`;
    }
    return { percent: signed, purchasedPercent: extra, isNegative: Boolean(u.isNegative), label, note };
}

/** 从接口 JSON 中解析剩余额度（点数 + V5 随时间恢复额度），返回 { amount, usage, label, detail } 或 null。 */
function parseQuotaResponse(json) {
    if (!json || typeof json !== 'object') return null;
    let amount = null;
    let pointsLabel = '';
    const t = json.trainingStepsLeft || json.subscription?.trainingStepsLeft || json.data?.trainingStepsLeft;
    if (t && typeof t === 'object') {
        const fixed = finiteNumber(t.fixedTrainingStepsLeft) ?? 0;
        const purchased = finiteNumber(t.purchasedTrainingSteps) ?? 0;
        amount = fixed + purchased;
        pointsLabel = `剩 ${Math.round(amount).toLocaleString()} 点`;
    } else {
        const candidates = [
            json.anlas, json.balance, json.quota, json.remaining, json.credits, json.points,
            json.data?.anlas, json.data?.balance, json.data?.quota, json.data?.remaining, json.data?.credits, json.data?.points,
            json.user?.balance, json.user?.quota, json.user?.credits,
        ];
        for (const c of candidates) {
            const n = finiteNumber(c);
            if (n !== null) {
                amount = n;
                const text = Number.isInteger(n) ? n.toLocaleString() : n.toFixed(2).replace(/\.?0+$/, '');
                pointsLabel = `剩 ${text} 点`;
                break;
            }
        }
    }
    const usage = parseV5Usage(json);
    const parts = [pointsLabel, usage?.label].filter(Boolean);
    if (!parts.length) return null;
    return { amount, usage, label: parts.join(' · '), detail: usage?.note || '' };
}

// NovelAI Precise Reference (V4.5 & V5) 参数构造与类型映射。
// V5 (2026-11-24) 正式支持精确参考，新增「服装参考（outfit）」与「优先同服装」，
// 废除忠实度滑条（secondary_strength 固定为 0），强度上限提升至 5.0。

const PRECISE_REF_TYPES_V45 = [
    ['character', '只参考长相'],
    ['both', '长相和画风'],
    ['style', '只参考画风'],
];

const PRECISE_REF_TYPES_V5 = [
    ['character', '只参考长相'],
    ['both', '长相和画风'],
    ['outfit', '服装参考（V5）'],
    ['style', '只参考画风'],
];

const DIRECTOR_BUCKETS_V45 = [
    [1024, 1536],
    [1472, 1472],
    [1536, 1024],
];

// V5 PR 使用官方约 1MP 分桶尺寸（不能沿用 V4.5 的 1024×1536 / 1472×1472 / 1536×1024）
const DIRECTOR_BUCKETS_V5 = [
    [832, 1216],
    [1024, 1024],
    [1216, 832],
];

function pickDirectorBucket(width, height, isV5 = false) {
    const buckets = isV5 ? DIRECTOR_BUCKETS_V5 : DIRECTOR_BUCKETS_V45;
    const w = Number(width), h = Number(height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return buckets[1];
    const ratio = w / h;
    return buckets.reduce((a, b) => (Math.abs(b[0] / b[1] - ratio) < Math.abs(a[0] / a[1] - ratio) ? b : a));
}

function isPreciseRefModel(model) {
    const m = String(model || '');
    return m.includes('4-5') || m.includes('nai-diffusion-5');
}

function directorBaseCaption(type, isV5 = false) {
    switch (type) {
        case 'both':
        case 'character&style':
        case 'both_outfit':
        case 'character&style&outfit':
            return 'character&style';
        case 'style':
            return 'style';
        case 'outfit':
            return isV5 ? 'outfit' : 'character';
        case 'character':
        case 'character_outfit':
        case 'character&outfit':
        default:
            return 'character';
    }
}

function clampDirectorStrength(value, isV5 = false) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0.6;
    const max = isV5 ? 5 : 1;
    return Math.round(Math.min(max, Math.max(0, n)) * 1000) / 1000;
}

function buildDirectorParams(director, isV5 = false) {
    const list = Array.isArray(director) ? director : [];
    const strengths = list.map(r => clampDirectorStrength(r.strength, isV5));
    return {
        director_reference_images_cached: list.map(r => ({ cache_secret_key: r.key, data: r.data })),
        director_reference_descriptions: list.map(r => ({
            caption: { base_caption: directorBaseCaption(r.type, isV5), char_captions: [] },
            legacy_uc: false,
        })),
        director_reference_information_extracted: list.map(() => 1),
        director_reference_strength_values: strengths,
        // V5 废除了忠实度（Fidelity），统一填 0；V4.5 保持原有 1 - strength 计算
        director_reference_secondary_strength_values: isV5
            ? list.map(() => 0)
            : strengths.map(v => Math.round((1 - v) * 1000) / 1000),
    };
}

// NovelAI 数值权重语法防护：
// 当权重块 `w::内容::` 的内容以数字（或 . : -）结尾时（如 `0.5::artist:bm94199::`、`1.2::year 2024::`），
// 若 `::` 前没有空格，NovelAI 解析器会把末尾数字与 `::` 误判为嵌套权重导致权重爆炸。
// 本模块保证这类标签在拼接、格式化和最终发送前一律保留/补齐 `::` 前的保护空格。

const WEIGHT_TAIL_RE = /(-?\d+(?:\.\d+)?::(?:(?!::)[\s\S])*?[\d.:\-])(::)/g;

/** 给文本中所有以数字/符号结尾的 `w::...::` 权重块补齐 `::` 前的保护空格（已有空格则不重复加）。 */
function guardWeightSpacing(text) {
    const src = String(text ?? '');
    if (!src.includes('::')) return src;
    return src.replace(WEIGHT_TAIL_RE, '$1 $2');
}

/** 格式化单个权重标签：权重为 1 返回原文，否则按需在 `::` 前保留保护空格。 */
function formatWeightTag(weightStr, text) {
    const body = String(text ?? '');
    const pad = /[\d.:\-]$/.test(body) ? ' ' : '';
    return `${weightStr}::${body}${pad}::`;
}

// 自定义负面固定词多预设管理：纯函数，构建时内联进 runtime.js。
const UCP_PRESET_PREFIX = 'preset:';

function normalizeUcpPresets(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const id = String(item.id || '').trim();
        const name = String(item.name || '').trim();
        if (!id || !name || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, name: name.slice(0, 32), text: String(item.text ?? '') });
    }
    return out;
}

function ucpPresetIdOf(value) {
    const raw = String(value ?? '');
    return raw.startsWith(UCP_PRESET_PREFIX) ? raw.slice(UCP_PRESET_PREFIX.length) : '';
}

function findUcpPreset(presets, ucpValue) {
    const id = ucpPresetIdOf(ucpValue);
    if (!id) return null;
    return normalizeUcpPresets(presets).find(p => p.id === id) || null;
}

function resolveUcpText(settings, fallbackUcp = '') {
    const val = String(settings?.UCP_novelai ?? '');
    if (val === 'custom') return String(settings?.UCP_custom || '').trim();
    const hit = findUcpPreset(settings?.UCP_presets, val);
    if (hit) return String(hit.text || '').trim();
    return String(fallbackUcp || '');
}

function createUcpPreset(presets, { name, text, id } = {}) {
    const list = normalizeUcpPresets(presets);
    const cleanName = String(name ?? '').trim().slice(0, 32) || `预设 ${list.length + 1}`;
    const cleanId = String(id || '').trim() || `ucp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const preset = { id: cleanId, name: cleanName, text: String(text ?? '') };
    return { presets: [...list, preset], preset, value: UCP_PRESET_PREFIX + cleanId };
}

function updateUcpPresetText(presets, id, text) {
    const target = String(id || '').trim();
    return normalizeUcpPresets(presets).map(p => (p.id === target ? { ...p, text: String(text ?? '') } : p));
}

function renameUcpPreset(presets, id, name) {
    const target = String(id || '').trim();
    const cleanName = String(name ?? '').trim().slice(0, 32);
    if (!cleanName) return normalizeUcpPresets(presets);
    return normalizeUcpPresets(presets).map(p => (p.id === target ? { ...p, name: cleanName } : p));
}

function deleteUcpPreset(presets, id) {
    const target = String(id || '').trim();
    return normalizeUcpPresets(presets).filter(p => p.id !== target);
}

// 智库 · 原生扩展版 v1.0.11（二改自从前佬的智绘姬）
// 不需要智绘姬，填 NovelAI key 就能用。
// NovelAI 请求格式参考了智绘姬（作者：从前跟你一样，https://github.com/damoshen123/st-chatu8，AFPL v9）。
const P = (() => { try { if (window.parent && window.parent !== window && window.parent.document) return window.parent; } catch (e) { /* 跨域 */ } return window; })();
const DOC = P.document;
const pcMount = el => (DOC.documentElement || DOC.body).appendChild(el);
const toastr = P.toastr || window.toastr;
const SillyTavern = P.SillyTavern || window.SillyTavern;
globalThis.__pcFetch = (...a) => P.fetch(...a);
const __ctx = () => SillyTavern.getContext();
const __shim = {
    getRequestHeaders: (...a) => __ctx().getRequestHeaders(...a),
    saveSettingsDebounced: (...a) => __ctx().saveSettingsDebounced(...a),
    get eventSource() { return __ctx().eventSource; },
    get event_types() { return __ctx().eventTypes; },
    get extension_settings() { return __ctx().extensionSettings; },
};

globalThis.__PC_VERSION = '1.0.11';

// ───── model.js ─────
const __mod_model = (() => {
/**
 * 票册数据模型：画师、画师组、合集、例图模板、当前用票。
 * 纯数据和字符串处理，不碰界面。
 */

const DATA_VERSION = 1;

/** 例图构图：头像 1:1、胸像 3:4、立绘 9:16（竖着放，人才够大） */
const SHOTS = {
    head: { name: '头像', width: 1024, height: 1024, ratio: '1:1' },
    bust: { name: '胸像', width: 896, height: 1152, ratio: '3:4' },
    full: { name: '立绘', width: 768, height: 1344, ratio: '9:16' },
    random: { name: '随机', width: 832, height: 1216, ratio: '随机' },
};
const BASE = '1boy, solo, male focus, adult';
const NEG = '1girl, female, multiple boys, child, text, watermark, signature';
const BG = 'simple background, white background';
const DEFAULT_TEMPLATES = {
    sfw_head: { id: 'sfw_head', name: 'SFW 头像', nsfw: false, shot: 'head', positive: `${BASE}, portrait, close-up, face focus, looking at viewer, ${BG}`, negative: NEG },
    sfw_bust: { id: 'sfw_bust', name: 'SFW 胸像', nsfw: false, shot: 'bust', positive: `${BASE}, upper body, looking at viewer, ${BG}`, negative: NEG },
    sfw_full: { id: 'sfw_full', name: 'SFW 立绘', nsfw: false, shot: 'full', positive: `${BASE}, full body, standing, looking at viewer, ${BG}`, negative: `${NEG}, cropped` },
    nsfw_head: { id: 'nsfw_head', name: 'NSFW 头像', nsfw: true, shot: 'head', positive: `nsfw, ${BASE}, portrait, close-up, face focus, blush, sweat, parted lips, half-closed eyes, looking at viewer, ${BG}`, negative: NEG },
    nsfw_bust: { id: 'nsfw_bust', name: 'NSFW 胸像', nsfw: true, shot: 'bust', positive: `nsfw, ${BASE}, upper body, shirtless, pectorals, nipples, sweat, looking at viewer, ${BG}`, negative: NEG },
    nsfw_full: { id: 'nsfw_full', name: 'NSFW 立绘', nsfw: true, shot: 'full', positive: `nsfw, ${BASE}, full body, standing, completely nude, penis, looking at viewer, ${BG}`, negative: `${NEG}, cropped` },
};
for (const t of Object.values(DEFAULT_TEMPLATES)) { t.width = SHOTS[t.shot].width; t.height = SHOTS[t.shot].height; }
const OLD_DEFAULT_POS = ['1boy, solo, male focus, upper body, looking at viewer, simple background', 'nsfw, 1boy, solo, male focus, shirtless, upper body, looking at viewer, simple background'];

/** 一张例图是哪种构图（旧的 SFW/NSFW 例图算胸像） */
function shotOf(data, img) {
    if (img?.shot && SHOTS[img.shot]) return img.shot;
    const m = /_(head|bust|full|random)$/.exec(img?.template || '');
    if (m && SHOTS[m[1]]) return m[1];
    const t = data?.templates?.[img?.template];
    if (t?.shot && SHOTS[t.shot]) return t.shot;
    return 'bust';
}


function emptyData() {
    return {
        version: DATA_VERSION,
        artists: {},      // id -> { id, tag, note, images: [Img], createdAt }
        groups: {},       // id -> { id, name, note, members: [{artistId, weight}], extra, images: [Img], collections: [id], fav, createdAt, usedAt }
        collections: {},  // id -> { id, name, createdAt }
        templates: structuredClone(DEFAULT_TEMPLATES),
        active: null,     // { type: 'group'|'artist', id }
        oneShot: false,
        previousActive: null,
        bindingActive: false,
        beforeBinding: null,
        rotate: 'off',    // off | seq | random
        rotatePool: 'recent', // recent | fav | collection:<id>
        bindings: {},     // characterKey -> { type, id }
        recent: [],       // [{ type, id }]
        options: {
            stripArtistFromFixed: true, // 用票时去掉固定提示词里原有的 artist: 词
            showStub: true,             // 界面上的小票根
            showChip: false,            // 输入框上方显示当前画师串
            lobbyShowNsfw: false,
            markerCharExpand: true,   // 标记里展开 $角色名$（角色固定外貌）
            charAutoBlocks: true,     // 从回复的 <人物>/<外貌变化> 自动建档
            charBlockToast: true,     // 建档/改档时每楼一条小提示
            markerResultExpand: true, // 生成完自动展开结果图
            markerStream: true,       // 流式预生成：标记一成型就先出图
        },
        lobby: { server: 'https://soundbox.192-255-236-219.sslip.io:8443/zhiku', nickname: '', invite: '' },
        characters: {},   // key -> 角色（见 chars.js）
        chatCast: {},     // 聊天 id -> { 角色 key: 开/关 }
        vibeGroups: {},   // id -> { id, name, vibes: [{ id, path, thumb, strength, info, encoded:{model: base64} }] }
        vibeActive: null,
        charRefGroups: {}, // id -> { id, name, refs: [{ id, path, type: character|both|style, strength }] }
        charRefActive: null,
        blockedTags: [],
        outfits: {},      // 衣柜里还没给谁穿的衣服：id -> { id, name, tags:[{en,zh}], image }
        blacklist: {},    // 画师 key -> { tag, note, at }  拉黑的画师
        studio: null,
    };
}

function normalizeData(raw) {
    const d = emptyData();
    if (!raw || typeof raw !== 'object') return d;
    for (const k of Object.keys(d)) if (raw[k] !== undefined) d[k] = raw[k];
    d.options = { ...emptyData().options, ...(raw.options || {}) };
    d.lobby = { ...emptyData().lobby, ...(raw.lobby || {}) };
    const rawT = { ...(raw.templates || {}) };
    // 旧版的 SFW / NSFW 两个模板没改过就去掉（换成 头像/胸像/立绘），改过的留着
    for (const k of ['sfw', 'nsfw']) if (rawT[k] && OLD_DEFAULT_POS.includes(rawT[k].positive)) delete rawT[k];
    for (const t of Object.values(rawT)) t.shot ||= 'bust';
    d.templates = { ...structuredClone(DEFAULT_TEMPLATES), ...rawT };
    for (const a of Object.values(d.artists)) { a.images ||= []; a.note ||= ''; a.collections ||= []; a.tag = normalizeArtistTag(a.tag); }
    for (const character of Object.values(d.characters || {})) ensureAliases(character);
    // 同一位画师存了两份的，合并成一份
    const seenA = {};
    for (const a of Object.values(d.artists)) {
        const k = artistKey(a.tag);
        const keep = seenA[k];
        if (!keep) { seenA[k] = a; continue; }
        keep.images.push(...a.images);
        keep.note ||= a.note;
        keep.collections = [...new Set([...keep.collections, ...a.collections])];
        for (const g of Object.values(d.groups)) for (const m of g.members || []) if (m.artistId === a.id) m.artistId = keep.id;
        if (d.active?.type === 'artist' && d.active.id === a.id) d.active.id = keep.id;
        delete d.artists[a.id];
    }
    for (const g of Object.values(d.groups)) { g.images ||= []; g.members ||= []; g.collections ||= []; g.note ||= ''; g.extra ||= ''; g.neg ||= ''; }
    // 以前生图页的「预设」并进画师库（预设和画师串是一回事）
    if (raw.presets && typeof raw.presets === 'object') {
        for (const [name, p] of Object.entries(raw.presets)) {
            if (!String(p?.pos || '').trim()) continue;
            const r = createFromString(d, { name, text: p.pos, neg: p.neg, note: '从预设搬过来' });
            if (r?.type === 'group') d.groups[r.id].name = name;
        }
    }
    // 以前误把 absurdres 之类当成了画师（还加了 artist:）：组里的放回普通词；单独的没例图就删，有例图的留着让人自己删
    const fake = a => a && NOT_ARTIST.test(a.tag.replace(/^artist:/i, '').trim());
    for (const g of Object.values(d.groups)) {
        const bad = g.members.filter(m => fake(d.artists[m.artistId]));
        if (!bad.length) continue;
        g.members = g.members.filter(m => !bad.includes(m));
        g.extra = [g.extra, ...bad.map(m => d.artists[m.artistId].tag.replace(/^artist:/i, '').trim())].filter(Boolean).join(', ');
    }
    for (const a of Object.values(d.artists)) {
        if (!fake(a)) continue;
        if (d.active?.type === 'artist' && d.active.id === a.id) d.active = null;
        if (!a.images.length) delete d.artists[a.id];
    }
    d.recent = Array.isArray(d.recent) ? d.recent : [];
    return d;
}

const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ───────────── 画师串解析 ─────────────

/** 画师名统一写法，用来判断是不是同一位画师 */
function artistKey(tag) {
    return String(tag || '').toLowerCase().replace(/^(\s*artist\s*:\s*)+/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 把裸画师名补成 artist:xxx */
function normalizeArtistTag(text) {
    let t = String(text || '').trim().replace(/^(artist\s*:\s*)+/i, 'artist:');
    if (!t) return '';
    if (!/^artist\s*:/i.test(t)) t = 'artist:' + t;
    return t.replace(/^artist\s*:\s*/i, 'artist:');
}

const round2 = n => Math.round(n * 100) / 100;
function fmtWeight(w) { return String(round2(w)); }

/** 按顶层逗号拆分（括号里的逗号不拆） */
function splitTop(text) {
    const out = [];
    let depth = 0, cur = '';
    for (const ch of text) {
        if (ch === '{' || ch === '[' || ch === '(') depth++;
        if (ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
        if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map(s => s.trim()).filter(Boolean);
}

/** 把一个词外层的 {} [] 换算成权重（NAI：一层 {} ×1.05，一层 [] ÷1.05） */
function unwrapBrackets(tok) {
    let w = 1, t = tok.trim();
    for (;;) {
        if (t.startsWith('{') && t.endsWith('}')) { w *= 1.05; t = t.slice(1, -1).trim(); continue; }
        if (t.startsWith('[') && t.endsWith(']')) { w /= 1.05; t = t.slice(1, -1).trim(); continue; }
        break;
    }
    return { text: t, weight: w };
}

/**
 * 把一段提示词拆成词，每个词带权重和是否是画师。
 * 支持 1.2::a, b:: 写法、{} [] 写法。
 */
function tokenize(text) {
    const tokens = [];
    const src = String(text || '');
    const re = /(-?\d+(?:\.\d+)?)::([\s\S]*?)::/g;
    let last = 0, m;
    const pushPlain = (chunk, outer = 1) => {
        for (const raw of splitTop(chunk)) {
            const { text: t, weight } = unwrapBrackets(raw);
            if (!t) continue;
            tokens.push({ text: t, weight: round2(weight * outer), isArtist: /^artist\s*:/i.test(t), raw: outer === 1 ? raw : null });
        }
    };
    let gid = 0;
    while ((m = re.exec(src))) {
        pushPlain(src.slice(last, m.index));
        const before = tokens.length;
        pushPlain(m[2], Number(m[1]));
        const grp = { id: ++gid, raw: m[0], n: tokens.length - before };
        for (let i = before; i < tokens.length; i++) Object.defineProperty(tokens[i], 'grp', { value: grp, enumerable: false });
        last = re.lastIndex;
    }
    pushPlain(src.slice(last));
    return tokens;
}

function tokenToText(t) {
    if (t.raw) return t.raw;
    return Math.abs(t.weight - 1) < 0.001 ? t.text : formatWeightTag(fmtWeight(t.weight), t.text);
}

/** 画师串 → { members: [{tag, weight}], extra } */
function parseArtistString(text) {
    const toks = tokenize(text);
    const members = [], extra = [];
    for (const t of toks) {
        if (t.isArtist) members.push({ tag: normalizeArtistTag(t.text), weight: t.weight });
        else extra.push(tokenToText(t));
    }
    return { members, extra: extra.join(', ') };
}

/** 去掉提示词里所有 artist: 词，其他词原样保留 */
function stripArtists(text) {
    return tokenize(text).filter(t => !t.isArtist).map(tokenToText).join(', ');
}

/** 粘贴画师名时顺手带进来的质量词、年份等，不当成画师 */
const NOT_ARTIST = /^(masterpiece|best[ _]quality|amazing[ _]quality|great[ _]quality|good[ _]quality|normal[ _]quality|bad[ _]quality|worst[ _]quality|high[ _]quality|low[ _]quality|ultra[ -_]?detailed|highres|absurdres|very[ _]aesthetic|aesthetic|year \d{4}|\d{4}|no text|rating:.*|1boy|1girl|solo|nsfw|sfw)$/i;

/** 把一串画师名（换行或逗号隔开）拆成一个个画师 */
function parseArtistList(text) {
    const out = [];
    const seen = new Set();
    for (const line of String(text || '').split(/\n+/)) {
        for (const t of tokenize(line)) {
            if (!t.isArtist && NOT_ARTIST.test(t.text.trim())) continue;
            const tag = normalizeArtistTag(t.text);
            const k = artistKey(tag);
            if (!tag || seen.has(k)) continue;
            seen.add(k);
            out.push({ tag, weight: t.weight });
        }
    }
    return out;
}

/**
 * 批量用：一行一串。
 * 这一行里有 artist: 开头的词 → 整行就是一个画师串（别的词原样跟着）；
 * 没有 artist: → 当成一串画师名，一个个拆开。
 */
function parseBatchLines(text) {
    const out = [], seen = new Set();
    for (const line of String(text || '').split(/\n+/).map(x => x.trim()).filter(Boolean)) {
        if (tokenize(line).some(t => t.isArtist)) {
            const p = parseArtistString(line);
            if (p.members.length === 1 && !p.extra && Math.abs(p.members[0].weight - 1) < 0.001) {
                const k = artistKey(p.members[0].tag);
                if (!seen.has(k)) { seen.add(k); out.push({ tag: p.members[0].tag, weight: 1 }); }
            } else if (!seen.has(line)) { seen.add(line); out.push({ text: line, members: p.members }); }
        } else {
            for (const m of parseArtistList(line)) {
                const k = artistKey(m.tag);
                if (!seen.has(k)) { seen.add(k); out.push(m); }
            }
        }
    }
    return out;
}

// ───────────── 增删查 ─────────────

function findArtistByTag(data, tag) {
    const k = artistKey(normalizeArtistTag(tag));
    return Object.values(data.artists).find(a => artistKey(a.tag) === k) || null;
}

function ensureArtist(data, tag) {
    const t = normalizeArtistTag(tag);
    if (!t) return null;
    let a = findArtistByTag(data, t);
    if (!a) {
        a = { id: uid('a_'), tag: t, note: '', images: [], createdAt: Date.now() };
        data.artists[a.id] = a;
    }
    return a;
}

/** 由一段画师串建立：只有一位画师 → 单个画师；两位以上 → 画师组 */
function createFromString(data, { name, text, note = '', collections = [], neg = '' }) {
    const { members, extra } = parseArtistString(text);
    if (!members.length && !extra) return null;
    neg = String(neg || '').trim();
    if (members.length === 1 && !extra && !neg && Math.abs(members[0].weight - 1) < 0.001) {
        const a = ensureArtist(data, members[0].tag);
        if (note && !a.note) a.note = note;
        return { type: 'artist', id: a.id };
    }
    const g = {
        id: uid('g_'), name: name || members.map(m => m.tag.replace(/^artist:/, '')).slice(0, 2).join(' + ') || extra.split(',').slice(0, 2).join(',').trim(),
        note, extra, neg, collections, fav: false, images: [], createdAt: Date.now(), usedAt: 0,
        members: members.map(m => ({ artistId: ensureArtist(data, m.tag).id, weight: m.weight })),
    };
    if (String(text || '').trim()) g.raw = String(text).trim();
    data.groups[g.id] = g;
    return { type: 'group', id: g.id };
}

function groupsContaining(data, artistId) {
    return Object.values(data.groups).filter(g => g.members.some(m => m.artistId === artistId));
}

function deleteArtist(data, id) {
    delete data.artists[id];
    for (const g of Object.values(data.groups)) g.members = g.members.filter(m => m.artistId !== id);
    cleanupRefs(data);
}
function deleteGroup(data, id) {
    delete data.groups[id];
    cleanupRefs(data);
}
function cleanupRefs(data) {
    const exists = r => r && (r.type === 'group' ? data.groups[r.id] : data.artists[r.id]);
    if (!exists(data.active)) data.active = null;
    if (!exists(data.previousActive)) data.previousActive = null;
    data.recent = data.recent.filter(exists);
    for (const k of Object.keys(data.bindings)) if (!exists(data.bindings[k])) delete data.bindings[k];
}

// ───────────── 票 → 提示词 ─────────────

function resolveTicket(data, ref) {
    if (!ref) return null;
    if (ref.type === 'group') return data.groups[ref.id] ? { ...ref, item: data.groups[ref.id] } : null;
    return data.artists[ref.id] ? { ...ref, item: data.artists[ref.id] } : null;
}

function ticketName(data, ref) {
    const t = resolveTicket(data, ref);
    if (!t) return '';
    return t.type === 'group' ? t.item.name : t.item.tag.replace(/^artist:/, '');
}

/** 画师组的内容指纹：画师 + 权重 + 其他词。原样保存的那串和现在的画师、权重对得上，才原样输出 */
function groupSig(members, extra) {
    return members.map(m => artistKey(m.tag) + '@' + round2(Number(m.weight ?? 1))).join('|') + '#' + String(extra || '').replace(/\s+/g, ' ').trim();
}
const rawSigCache = new Map();
function rawStillValid(data, g) {
    if (!g.raw) return false;
    let sig = rawSigCache.get(g.raw);
    if (sig === undefined) { const p = parseArtistString(g.raw); sig = groupSig(p.members, p.extra); rawSigCache.set(g.raw, sig); }
    return sig === groupSig(g.members.map(m => ({ tag: data.artists[m.artistId]?.tag || '', weight: m.weight })), g.extra);
}
function ticketString(data, ref) {
    const t = resolveTicket(data, ref);
    if (!t) return '';
    if (t.type === 'artist') return t.item.tag;
    // 用户写的那串原样发：{artist:a}、1.2::a, b::、顺序、小数位都不动
    if (rawStillValid(data, t.item)) return t.item.raw;
    const parts = t.item.members
        .map(m => ({ a: data.artists[m.artistId], w: Number(m.weight) || 1 }))
        .filter(x => x.a)
        .map(({ a, w }) => Math.abs(w - 1) < 0.001 ? a.tag : formatWeightTag(fmtWeight(w), a.tag));
    if (t.item.extra) parts.push(t.item.extra);
    return parts.join(', ');
}

/** 画师串带的负面（只有画师组有） */
function ticketNeg(data, ref) {
    const t = resolveTicket(data, ref);
    return t && t.type === 'group' ? String(t.item.neg || '') : '';
}

function ticketCover(data, ref) {
    const t = resolveTicket(data, ref);
    if (!t) return null;
    const pick = imgs => imgs.find(i => !i.nsfw && shotOf(data, i) === 'head') || imgs.find(i => !i.nsfw) || imgs[0];
    const own = pick(t.item.images);
    if (own) return own;
    if (t.type === 'group') {
        for (const m of t.item.members) {
            const a = data.artists[m.artistId];
            const img = a && pick(a.images);
            if (img) return img;
        }
    }
    return null;
}

function touchRecent(data, ref) {
    data.recent = [ref, ...data.recent.filter(r => !(r.type === ref.type && r.id === ref.id))].slice(0, 20);
    if (ref.type === 'group' && data.groups[ref.id]) data.groups[ref.id].usedAt = Date.now();
}

function sameRef(a, b) { return !!a && !!b && a.type === b.type && a.id === b.id; }

/** 轮换：从票池里挑下一张 */
function rotationPool(data) {
    const p = data.rotatePool || 'recent';
    if (p === 'fav') return Object.values(data.groups).filter(g => g.fav).map(g => ({ type: 'group', id: g.id }));
    if (p.startsWith('collection:')) {
        const cid = p.slice(11);
        return Object.values(data.groups).filter(g => g.collections.includes(cid)).map(g => ({ type: 'group', id: g.id }));
    }
    // 最近用过的票按名字排个固定顺序，免得轮换时在两张票之间来回跳
    return data.recent.slice(0, 8).slice().sort((a, b) => ticketName(data, a).localeCompare(ticketName(data, b)));
}
function nextInRotation(data) {
    const pool = rotationPool(data).filter(r => resolveTicket(data, r));
    if (pool.length < 2) return null;
    if (data.rotate === 'random') {
        const others = pool.filter(r => !sameRef(r, data.active));
        return others[Math.floor(Math.random() * others.length)];
    }
    const i = pool.findIndex(r => sameRef(r, data.active));
    return pool[(i + 1) % pool.length];
}

// ───────────── 生图页：在正面提示词里换画师 ─────────────

const tokKey = t => t.text.toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * 把正面提示词里的画师换成新的画师串，其他词原样保留。
 * oldExtra：上一个画师组自带的附加词（如 year 2025），换掉时一起去掉。
 * 新画师串放在最前面，重复的词只留一个。
 */
function replaceArtists(text, newStr, oldExtra = '') {
    const drop = new Set(tokenize(oldExtra).map(tokKey));
    const keep = tokenize(text).filter(t => !t.isArtist && !drop.has(tokKey(t)));
    // 新画师串原样放最前面，不拆开重写
    const seen = new Set(tokenize(newStr).map(tokKey));
    const out = String(newStr || '').trim() ? [String(newStr).trim()] : [];
    for (const t of keep) {
        const k = tokKey(t);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(tokenToText(t));
    }
    return out.join(', ');
}

/** 一段提示词里的画师，对应画师库里的哪一张（画师组要求画师和权重都一样） */
function findTicketForString(data, text) {
    const { members } = parseArtistString(text);
    if (!members.length) return null;
    const sig = arr => arr.map(m => artistKey(m.tag) + '@' + round2(m.weight)).sort().join('|');
    const want = sig(members);
    for (const g of Object.values(data.groups)) {
        const ms = g.members.map(m => ({ tag: data.artists[m.artistId]?.tag || '', weight: Number(m.weight) || 1 }));
        if (sig(ms) === want) return { type: 'group', id: g.id };
    }
    if (members.length === 1) {
        const a = findArtistByTag(data, members[0].tag);
        if (a) return { type: 'artist', id: a.id };
    }
    return null;
}

/** 把几段提示词接在一起，重复的词只留第一次出现的 */
function mergeTags(...texts) {
    const seen = new Set();
    const out = [];
    const toks = tokenize(texts.filter(Boolean).join(', '));
    for (let i = 0; i < toks.length; i++) {
        const t = toks[i];
        if (t.grp && t.grp.n > 1) {
            const members = toks.slice(i, i + t.grp.n).filter(x => x.grp === t.grp);
            const keys = members.map(tokKey);
            if (members.length === t.grp.n && keys.every(k => !seen.has(k))) {
                keys.forEach(k => seen.add(k));
                out.push(guardWeightSpacing(t.grp.raw.trim()));
                i += members.length - 1;
                continue;
            }
        }
        const k = tokKey(t);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(tokenToText(t));
    }
    return out.join(', ');
}

// ───────────── 画师黑名单 ─────────────

function banInfo(data, tag) {
    return data.blacklist?.[artistKey(normalizeArtistTag(tag))] || null;
}
function setBan(data, tag, note) {
    const t = normalizeArtistTag(tag);
    data.blacklist ||= {};
    data.blacklist[artistKey(t)] = { tag: t, note: note || '', at: Date.now() };
}
function unBan(data, tag) {
    delete data.blacklist?.[artistKey(normalizeArtistTag(tag))];
}
/** 一段提示词里出现了哪些拉黑的画师 */
function bannedIn(data, text) {
    return tokenize(text).filter(t => t.isArtist).map(t => banInfo(data, t.text)).filter(Boolean);
}
/** 画师组里有没有拉黑的画师 */
function groupBanned(data, g) {
    return (g.members || []).map(m => data.artists[m.artistId]).filter(a => a && banInfo(data, a.tag));
}

return { DATA_VERSION, SHOTS, DEFAULT_TEMPLATES, shotOf, emptyData, normalizeData, uid, artistKey, normalizeArtistTag, fmtWeight, tokenize, parseArtistString, stripArtists, parseArtistList, parseBatchLines, findArtistByTag, ensureArtist, createFromString, groupsContaining, deleteArtist, deleteGroup, resolveTicket, ticketName, ticketString, ticketNeg, ticketCover, touchRecent, sameRef, rotationPool, nextInRotation, replaceArtists, findTicketForString, mergeTags, banInfo, setBan, unBan, bannedIn, groupBanned };
})();

// ───── store.js ─────
const __mod_store = (() => {
/**
 * 票册数据的读写：数据存成酒馆服务器上的一个 json 文件，例图存进酒馆的 user/images/piaoce/。
 * 换设备、换浏览器都在。
 */
const getRequestHeaders = __shim.getRequestHeaders;
const { emptyData, normalizeData } = __mod_model;
const DATA_FILE = 'piaoce_data.json';
const IMG_FOLDER = 'piaoce';
const LOCAL_BACKUP = 'piaoce_data_backup';

let data = emptyData();
let loadedFromServer = false;
let saveTimer = null;
let saving = Promise.resolve();
const listeners = new Set();

const getData = () => data;
const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach(fn => { try { fn(data); } catch (e) { console.error('[票册]', e); } });

function headers() {
    return getRequestHeaders();
}

function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

const IDB_BACKUP_DB = 'zhiku_library_backup';
const IDB_BACKUP_STORE = 'kv';
const IDB_BACKUP_KEY = 'piaoce_data';
const MAX_INLINE_BACKUP_BYTES = 1500000;
let lastSavedSnapshot = null;
const storageDiag = { activeSource: 'none', fileOk: false, idbOk: false, extOk: false, lsOk: false, bytes: 0, times: {} };

function idbOpenBackup() {
    const idb = P.indexedDB || globalThis.indexedDB;
    if (!idb) return Promise.reject(new Error('IndexedDB unavailable'));
    return new Promise((resolve, reject) => {
        const req = idb.open(IDB_BACKUP_DB, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(IDB_BACKUP_STORE)) req.result.createObjectStore(IDB_BACKUP_STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
async function idbReadBackup() {
    try {
        const db = await idbOpenBackup();
        const val = await new Promise((resolve, reject) => {
            const t = db.transaction(IDB_BACKUP_STORE, 'readonly');
            const req = t.objectStore(IDB_BACKUP_STORE).get(IDB_BACKUP_KEY);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
        storageDiag.idbOk = true;
        return typeof val === 'string' ? JSON.parse(val) : (val && typeof val === 'object' ? val : null);
    } catch {
        storageDiag.idbOk = false;
        return null;
    }
}
async function idbWriteBackup(json) {
    try {
        const db = await idbOpenBackup();
        await new Promise((resolve, reject) => {
            const t = db.transaction(IDB_BACKUP_STORE, 'readwrite');
            t.objectStore(IDB_BACKUP_STORE).put(json, IDB_BACKUP_KEY);
            t.oncomplete = () => resolve();
            t.onerror = t.onabort = () => reject(t.error);
        });
        storageDiag.idbOk = true;
    } catch {
        storageDiag.idbOk = false;
    }
}
function readExtBackup() {
    try {
        const raw = P.SillyTavern?.getContext?.()?.extensionSettings?.zhiku_lib_backup;
        storageDiag.extOk = true;
        return typeof raw === 'string' ? JSON.parse(raw) : (raw && typeof raw === 'object' ? raw : null);
    } catch { return null; }
}
function writeExtBackup(json) {
    try {
        if (json.length > MAX_INLINE_BACKUP_BYTES) return;
        const c = P.SillyTavern?.getContext?.();
        if (!c?.extensionSettings) return;
        c.extensionSettings.zhiku_lib_backup = json;
        c.saveSettingsDebounced?.();
        storageDiag.extOk = true;
    } catch {}
}
function readLsBackup() {
    try {
        const raw = localStorage.getItem(LOCAL_BACKUP);
        storageDiag.lsOk = true;
        return raw ? JSON.parse(raw) : null;
    } catch { return null; }
}
async function readServerFile() {
    const res = await fetch(`/user/files/${DATA_FILE}?t=${Date.now()}`, { cache: 'no-store' });
    if (res.status === 404) return { ok: true, missing: true, data: null };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { ok: true, missing: false, data: normalizeData(await res.json()) };
}

async function loadData() {
    let server = null, serverOk = false;
    try {
        const r = await readServerFile();
        serverOk = r.ok;
        server = r.data;
    } catch (e) {
        console.warn('[票册] 从酒馆读取数据失败，尝试使用本地多份备份', e);
    }
    const idbRaw = await idbReadBackup();
    const extRaw = readExtBackup();
    const lsRaw = readLsBackup();
    const cands = [
        ['file', server],
        ['idb', idbRaw ? normalizeData(idbRaw) : null],
        ['ext', extRaw ? normalizeData(extRaw) : null],
        ['ls', lsRaw ? normalizeData(lsRaw) : null],
    ].filter(([, d]) => d);
    storageDiag.fileOk = serverOk;
    storageDiag.times = Object.fromEntries(cands.map(([k, d]) => [k, Number(d.options?.savedAt) || 0]));
    cands.sort((a, b) => ((Number(b[1].options?.savedAt) || 0) - (Number(a[1].options?.savedAt) || 0)) || (libraryEntryCount(b[1]) - libraryEntryCount(a[1])));
    const best = cands[0] || null;
    data = best ? best[1] : normalizeData(null);
    storageDiag.activeSource = best ? best[0] : 'empty';
    // 合并其他来源的新增条目，防多端覆盖
    for (const [k, other] of cands.slice(1)) {
        try { mergeLibraryAdditions(data, other); } catch {}
    }
    if (server && best?.[0] !== 'file') {
        try { mergeLibraryAdditions(data, server); } catch {}
    }
    loadedFromServer = serverOk;
    lastSavedSnapshot = structuredClone(data);
    storageDiag.bytes = JSON.stringify(data).length;
    if (!serverOk && best) {
        toastr.warning('画师库数据文件暂时没读到，已从本地备份恢复；连上酒馆后会自动同步回去。', '智库');
    } else if (serverOk && best && best[0] !== 'file') {
        // 本地备份比服务器文件新：马上补写回服务器
        commit({ immediate: true, silent: true });
    }
    emit();
    return data;
}

async function writeNow() {
    data.options ||= {};
    data.options.savedAt = Date.now();
    if (lastSavedSnapshot) recordLibraryDeletes(data, lastSavedSnapshot, data.options.savedAt);
    let target = data;
    if (loadedFromServer) {
        try {
            const remote = await readServerFile();
            if (remote.data) {
                const merged = mergeLibraryAdditions(data, remote.data);
                if (merged > 0) emit();
            }
        } catch { /* 读取远端失败不阻断本次保存 */ }
    }
    const json = JSON.stringify(target);
    storageDiag.bytes = json.length;
    await idbWriteBackup(json);
    writeExtBackup(json);
    if (json.length <= MAX_INLINE_BACKUP_BYTES) {
        try { localStorage.setItem(LOCAL_BACKUP, json); storageDiag.lsOk = true; } catch { storageDiag.lsOk = false; }
    }
    lastSavedSnapshot = structuredClone(target);
    if (!loadedFromServer) return; // 没读到服务器的数据时不覆盖，免得把服务器上的旧数据清掉
    const res = await fetch('/api/files/upload', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ name: DATA_FILE, data: utf8ToBase64(json) }),
    });
    if (!res.ok) throw new Error(`保存失败 HTTP ${res.status}`);
    storageDiag.fileOk = true;
    storageDiag.times.file = data.options.savedAt;
}

function diagnoseStorage() {
    const fmt = t => t ? new Date(t).toLocaleString() : '无';
    const kb = Math.round((storageDiag.bytes || 0) / 1024);
    const names = { file: '酒馆数据文件', idb: '浏览器 IndexedDB', ext: '酒馆扩展设置', ls: '浏览器 localStorage', empty: '全新空白' };
    return [
        `当前使用：${names[storageDiag.activeSource] || storageDiag.activeSource}`,
        `存档大小：约 ${kb} KB（画师 ${Object.keys(data.artists || {}).length} · 画师组 ${Object.keys(data.groups || {}).length} · 角色 ${Object.keys(data.characters || {}).length}）`,
        `1. 酒馆文件（user/files/${DATA_FILE}）：${storageDiag.fileOk ? '可读写' : '不可用'} · ${fmt(storageDiag.times.file)}`,
        `2. 浏览器 IndexedDB：${storageDiag.idbOk ? '正常' : '不可用'} · ${fmt(storageDiag.times.idb)}`,
        `3. 酒馆扩展设置备份：${storageDiag.extOk ? '正常' : '未启用/超大跳过'} · ${fmt(storageDiag.times.ext)}`,
        `4. 浏览器 localStorage：${storageDiag.lsOk ? '正常' : '未启用/超大跳过'} · ${fmt(storageDiag.times.ls)}`,
        storageDiag.fileOk ? '结论：四重备份正常，数据安全。' : '结论：酒馆数据文件当前读不到，改动暂存在浏览器备份中。',
    ].join('\n');
}

/** 改完数据调用：立刻通知界面，稍后写到服务器 */
function commit({ immediate = false, silent = false } = {}) {
    if (!silent) emit();
    clearTimeout(saveTimer);
    const run = () => {
        saveTimer = null;
        saving = saving.then(writeNow).catch(e => {
            console.error('[票册] 保存失败', e);
            toastr.error('票册保存到酒馆失败：' + e.message, '画师票册');
        });
        return saving;
    };
    if (immediate) return run();
    saveTimer = setTimeout(run, 600);
    return saving;
}

function replaceData(next) {
    data = normalizeData(next);
    loadedFromServer = true;
    return commit({ immediate: true });
}

// ───────────── 例图 ─────────────

/** dataURL → 存到酒馆，返回 { path, url } */
async function uploadImage(dataUrl, baseName) {
    const m = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/s.exec(dataUrl);
    if (!m) throw new Error('图片格式不对');
    const format = m[1] === 'jpg' ? 'jpeg' : m[1];
    const res = await fetch('/api/images/upload', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ image: m[2], format, ch_name: IMG_FOLDER, filename: baseName }),
    });
    if (!res.ok) throw new Error(`例图上传失败 HTTP ${res.status}`);
    const { path } = await res.json();
    return { path, url: '/' + String(path).replace(/^\/+/, '') };
}

async function deleteImageFile(path) {
    try {
        await fetch('/api/images/delete', { method: 'POST', headers: headers(), body: JSON.stringify({ path }) });
    } catch (e) { console.warn('[票册] 删除图片失败', e); }
}

function imgUrl(img) {
    if (!img) return '';
    return img.url || ('/' + String(img.path || '').replace(/^\/+/, ''));
}

/** 文件/Blob → dataURL */
function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(file);
    });
}

/** 远程图片（大堂）→ dataURL */
async function urlToDataUrl(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`下载图片失败 HTTP ${res.status}`);
    return fileToDataUrl(await res.blob());
}

/** 缩小图片，给大堂上传用，省流量 */
async function shrinkDataUrl(dataUrl, maxSide = 1024, quality = 0.88) {
    const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = dataUrl;
    });
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    if (scale === 1 && dataUrl.length < 1.5e6) return dataUrl;
    const c = DOC.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
}

return { getData, onChange, loadData, commit, replaceData, uploadImage, deleteImageFile, imgUrl, fileToDataUrl, urlToDataUrl, shrinkDataUrl, diagnoseStorage, flush: () => saveTimer !== null ? commit({ immediate: true, silent: true }) : saving };
})();

// ───── lobby.js ─────
const __mod_lobby = (() => {
/** 大堂（你的 VPS）接口 */
const { getData } = __mod_store;
function userId() {
    let id = localStorage.getItem('piaoce_uid');
    if (!id) {
        id = (crypto.randomUUID?.() || (Date.now().toString(36) + Math.random().toString(36).slice(2))).replace(/[^\w-]/g, '');
        localStorage.setItem('piaoce_uid', id);
    }
    return id;
}

function serverBase() {
    return String(getData().lobby.server || 'https://soundbox.192-255-236-219.sslip.io:8443/zhiku').trim().replace(/\/+$/, '');
}

async function call(path, { method = 'GET', body } = {}) {
    const base = serverBase();
    if (!base) throw new Error('还没填大堂服务器地址（票册设置里填）');
    const res = await fetch(base + path, {
        method,
        headers: {
            'Content-Type': 'application/json',
            'X-Piaoce-Uid': userId(),
            ...(getData().lobby.invite ? { 'X-Invite': getData().lobby.invite } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch { /* 空响应 */ }
    if (!res.ok) throw Object.assign(new Error(json?.error || `HTTP ${res.status}`), { status: res.status });
    return json;
}

const lobbyImgUrl = u => (u && u.startsWith('/') ? serverBase() + u : u);

const health = () => call('/health');
const listPosts = ({ sort = 'new', tag = '', kind = '', q = '', nsfw = false, mine = false, offset = 0, limit = 20 } = {}) =>
    call(`/lobby/posts?${new URLSearchParams({ sort, tag, kind, q, nsfw: nsfw ? '1' : '0', mine: mine ? '1' : '0', offset, limit })}`);
const listTags = () => call('/lobby/tags');
const createPost = body => call('/lobby/posts', { method: 'POST', body: { nickname: getData().lobby.nickname, ...body } });
const likePost = id => call(`/lobby/posts/${id}/like`, { method: 'POST' });
const copyPost = id => call(`/lobby/posts/${id}/copy`, { method: 'POST' });
const reportPost = id => call(`/lobby/posts/${id}/report`, { method: 'POST' });
const updatePost = (id, body) => call(`/lobby/posts/${id}`, { method: 'PATCH', body: { nickname: getData().lobby.nickname, ...body } });
const deletePost = id => call(`/lobby/posts/${id}`, { method: 'DELETE' });

return { serverBase, lobbyImgUrl, health, listPosts, listTags, createPost, updatePost, likePost, copyPost, reportPost, deletePost };
})();

// ───── nai.js ─────
const __mod_nai = (() => {
/**
 * 直接向 NovelAI 发生图请求（不再需要智绘姬）。
 * 请求格式参考了智绘姬（作者：从前跟你一样，https://github.com/damoshen123/st-chatu8，AFPL v9）的 NovelAI 部分。
 *
 * 三种连接方式：
 *  - key：填自己的 NovelAI key，浏览器直接连 image.novelai.net
 *  - tavern：用酒馆「API 连接」里已经填好的 NovelAI key，走酒馆后端
 *  - site：第三方站点（地址 + key）
 */
const getRequestHeaders = __shim.getRequestHeaders;
const saveSettingsDebounced = __shim.saveSettingsDebounced;
const extension_settings = new Proxy({}, { get: (_, k) => { const v = __shim.extension_settings[k]; return typeof v === 'function' ? v.bind(__shim.extension_settings) : v; }, set: (_, k, v) => { __shim.extension_settings[k] = v; return true; } });
const KEY = 'piaoce_nai';
/** 脚本版跑在 iframe 里，用酒馆页面的 fetch */
const http = (...a) => (globalThis.__pcFetch || fetch)(...a);

const MODELS = [
    ['nai-diffusion-4-5-full', 'NAI Diffusion 4.5 Full'],
    ['nai-diffusion-4-5-curated', 'NAI Diffusion 4.5 Curated'],
    ['nai-diffusion-4-full', 'NAI Diffusion 4 Full'],
    ['nai-diffusion-4-curated-preview', 'NAI Diffusion 4 Curated'],
    ['nai-diffusion-3', 'NAI Diffusion Anime 3'],
    ['nai-diffusion-5-full', 'NAI Diffusion 5 Full'],
    ['nai-diffusion-5-full-medium', 'NAI Diffusion 5 Full (Medium)'],
    ['nai-diffusion-5-curated', 'NAI Diffusion 5 Curated'],
];
const SAMPLERS = [
    ['k_euler_ancestral', 'Euler Ancestral（默认）'],
    ['k_euler', 'Euler'],
    ['k_dpmpp_2s_ancestral', 'DPM++ 2S Ancestral'],
    ['k_dpmpp_2m_sde', 'DPM++ 2M SDE'],
    ['k_dpmpp_2m', 'DPM++ 2M'],
    ['k_dpmpp_sde', 'DPM++ SDE'],
];
const SCHEDULES = [['karras', 'karras（默认）'], ['exponential', 'exponential'], ['polyexponential', 'polyexponential'], ['native', 'native']];

const DEFAULTS = {
    naiMode: 'key', naiKey: '', naiSite: '', naiSiteKey: '',
    novelaimode: 'nai-diffusion-4-5-full',
    novelai_width: '832', novelai_height: '1216', novelai_steps: '28', nai3Scale: '5', novelai_seed: '0',
    novelai_sampler: 'k_euler_ancestral', Schedule: 'karras', cfg_rescale: '0', nai3Variety: 'false',
    AQT_novelai: 'on', UCP_novelai: 'Heavy', addFurryDataset: 'false',
};

/** 生图设置（存在酒馆的 settings.json 里）。字段名沿用智绘姬的，方便搬设置 */
function settings() {
    const all = extension_settings;
    if (!all[KEY]) all[KEY] = {};
    const s = all[KEY];
    for (const [k, v] of Object.entries(DEFAULTS)) if (s[k] === undefined || s[k] === null) s[k] = v;
    return s;
}
const save = () => saveSettingsDebounced();

function isReady() {
    const s = settings();
    if (s.naiMode === 'tavern') return true;
    if (s.naiMode === 'site') return !!s.naiSite.trim();
    return !!s.naiKey.trim();
}

/** 把负面预设的名字换成当前模型认得的写法（V5 用小写） */
function ucpValue(s) {
    const v = String(s.UCP_novelai ?? '');
    const isV5 = String(s.novelaimode).includes('nai-diffusion-5');
    const map5 = { Heavy: 'heavy', Light: 'light', 'Human Focus': 'humanFocus', 'Furry Focus': 'furryFocus', '': 'none' };
    const map4 = { heavy: 'Heavy', light: 'Light', humanFocus: 'Human Focus', furryFocus: 'Furry Focus', none: '' };
    return isV5 ? (map5[v] ?? v) : (map4[v] ?? v);
}

// ───────────── 请求体 ─────────────

const randomSeed = () => Math.floor(Math.random() * 1e10);

function skipSigma(w, h, model) {
    const magic = model.includes('nai-diffusion-4-5') ? 58 : 19;
    return Math.pow((w * h) / 1011712, 0.5) * magic;
}

/**
 * 组出 NovelAI 的请求参数。
 * chars：[{ prompt, uc, center:{x,y} }]（分角色，可不填）
 * refs：{ images:[base64], strengths:[], infos:[] }（氛围，可不填）
 */
function pcWithTicketParams(baseSettings, positive) {
    try {
        const it = findTicketParamsFor(__mod_store.getData(), positive, __mod_model);
        return it ? applyItemParams(baseSettings, it) : baseSettings;
    } catch { return baseSettings; }
}
function buildParameters({ positive, negative, width, height, seed, chars = [], refs = null, director = null, replaceUcp = false }) {
    const rawPos = positive;
    positive = guardWeightSpacing(positive);
    negative = guardWeightSpacing(negative);
    chars = (chars || []).map(c => ({ ...c, prompt: guardWeightSpacing(c.prompt), uc: guardWeightSpacing(c.uc || '') }));
    const s = pcWithTicketParams(settings(), rawPos);
    const model = s.novelaimode;
    const isV3 = model === 'nai-diffusion-3';
    const isV5 = model.includes('nai-diffusion-5');
    const w = Number(width || s.novelai_width) || 832;
    const h = Number(height || s.novelai_height) || 1216;
    const sd = Number(seed ?? s.novelai_seed);
    const p = {
        params_version: isV5 ? 4 : 3,
        width: w, height: h,
        scale: Number(s.nai3Scale) || 5,
        sampler: s.novelai_sampler || 'k_euler_ancestral',
        steps: Number(s.novelai_steps) || 28,
        n_samples: 1,
        ucPreset: 3,
        qualityToggle: false,
        dynamic_thresholding: false,
        controlnet_strength: 1,
        legacy: false,
        legacy_uc: false,
        add_original_image: true,
        cfg_rescale: Number(s.cfg_rescale) || 0,
        noise_schedule: s.Schedule || 'karras',
        skip_cfg_above_sigma: String(s.nai3Variety) === 'true' ? skipSigma(w, h, model) : null,
        legacy_v3_extend: false,
        seed: sd > 0 ? sd : randomSeed(),
        negative_prompt: negative,
        reference_image_multiple: [],
        reference_information_extracted_multiple: [],
        reference_strength_multiple: [],
        reference_image_multiple_cached: [],
    };
    if (isV3) {
        p.sm = false; p.sm_dyn = false;
    } else {
        const useCoords = chars.some(c => c.center);
        p.use_coords = useCoords;
        p.characterPrompts = chars.map(c => ({ enabled: true, prompt: c.prompt, uc: c.uc || '', center: c.center || { x: 0.5, y: 0.5 } }));
        p.v4_prompt = { caption: { base_caption: positive, char_captions: chars.map(c => ({ char_caption: c.prompt, centers: [c.center || { x: 0.5, y: 0.5 }] })) }, use_coords: useCoords, use_order: true };
        p.v4_negative_prompt = { caption: { base_caption: negative, char_captions: chars.map(c => ({ char_caption: c.uc || '', centers: [c.center || { x: 0.5, y: 0.5 }] })) }, legacy_uc: false };
        delete p.reference_image_multiple;
        delete p.reference_information_extracted_multiple;
    }
    if (isV5) {
        const k = ucpValue(s).toLowerCase();
        p.tag_hint_uc_preset = replaceUcp ? 0 : ({ heavy: 1, furryfocus: 2, light: 3, humanfocus: 4 }[k] ?? 0);
        p.tag_hint_qt = s.AQT_novelai ? 1 : 0;
        delete p.skip_cfg_above_sigma;
        delete p.noise_schedule;
        if (p.sampler === 'ddim_v3') p.sampler = 'k_euler_ancestral';
        if (!p.reference_strength_multiple?.length) delete p.reference_strength_multiple;
        if (!p.reference_image_multiple_cached?.length) delete p.reference_image_multiple_cached;
    }
    if (p.sampler === 'k_euler_ancestral') { p.deliberate_euler_ancestral_bug = false; p.prefer_brownian = true; }
    if (director?.length && isPreciseRefModel(model)) {
        // 精确参考（NAI 4.5 与 NAI 5 可用；V5 支持服装参考与 0~5 强度且无忠实度滑条）
        Object.assign(p, buildDirectorParams(director, isV5));
        refs = null;
    }
    if (refs?.images?.length) {
        if (isV3) {
            p.reference_image_multiple = refs.images;
            p.reference_information_extracted_multiple = refs.infos || refs.images.map(() => 1);
            p.reference_strength_multiple = refs.strengths;
        } else {
            p.reference_image_multiple_cached = refs.images;
            p.reference_strength_multiple = refs.strengths;
            p.normalize_reference_strength_multiple = !!refs.normalize;
        }
    }
    return p;
}

// ───────────── 发送 ─────────────

function siteUrl(path) {
    const s = settings();
    if (s.naiMode === 'site') {
        const base = s.naiSite.trim().replace(/\/+$/, '');
        if (!base) throw new Error('选了第三方站点，但没填地址');
        return base.endsWith(path) ? base : base + path;
    }
    return 'https://image.novelai.net' + path;
}
function authKey() {
    const s = settings();
    const k = (s.naiMode === 'site' ? s.naiSiteKey : s.naiKey).trim();
    if (!k && s.naiMode !== 'site') throw new Error('还没填 NovelAI key，到「设置」最上面填');
    return k;
}

/**
 * 生成一张图，返回 data:image/png;base64,...
 * 同时返回实际发送的内容 sent，给界面展示
 */
function createNaiGate({sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>Date.now(),notice=()=>{},gap=1500}={}) {
 let queue=Promise.resolve(),next=0,stopped=false;
 return {stop(){stopped=true;},run(fn){const job=queue.then(async()=>{
  for(let attempt=0;;attempt++){
   if(stopped)throw new Error('生图已停止');
   const delay=next-now();if(delay>0)await sleep(delay);
   if(stopped)throw new Error('生图已停止');
   try{return await fn();}
   catch(e){if(e.status!==429||attempt>=2)throw e;
    const seconds=Number(e.retryAfter),date=Date.parse(e.retryAfter);
    const retry=Number.isFinite(seconds)&&seconds>0?seconds*1000:Number.isFinite(date)?Math.max(0,date-now()):0;
    next=now()+Math.max(retry,5000*2**attempt);notice('请求受到限流，等待 '+Math.ceil((next-now())/1000)+' 秒后重试');
   }finally{next=Math.max(next,now()+gap);}
  }
 });queue=job.catch(()=>{});return job;}};
}

const __naiGate=createNaiGate({notice:message=>toastr.info(message,'智库 · 生图排队')});
function generate(opts){return __naiGate.run(()=>generateRequest(opts));}
async function generateRequest(opts) {
    const s = pcWithTicketParams(settings(), opts?.positive);
    const model = s.novelaimode;
    const params = buildParameters(opts);
    const sent = {
        prompt: opts.positive, negative: opts.negative,
        size: `${params.width}×${params.height}`,
        chars: (opts.chars || []).map(c => c.prompt),
        seed: params.seed,
    };
    if (s.naiMode === 'tavern') {
        const body = {
            prompt: guardWeightSpacing(opts.positive), model, sampler: params.sampler, scheduler: params.noise_schedule, steps: params.steps, scale: params.scale,
            width: params.width, height: params.height, negative_prompt: guardWeightSpacing(opts.negative), decrisper: false,
            variety_boost: !!params.skip_cfg_above_sigma, sm: false, sm_dyn: false, seed: params.seed,
        };
        if (model.includes('nai-diffusion-5')) { body.tag_hint_uc_preset = params.tag_hint_uc_preset; body.tag_hint_qt = params.tag_hint_qt; delete body.scheduler; }
        const r = await http('/api/novelai/generate-image', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(body) });
        const text = await r.text();
        if (!r.ok) throw Object.assign(new Error(explain(r.status, text, true)),{status:r.status,retryAfter:r.headers?.get('Retry-After'),retryable:r.status===500});
        let b64 = text.trim();
        try { const j = JSON.parse(b64); b64 = j.images?.[0] || j.image || j.data || b64; } catch { /* 原样就是 base64 */ }
        return { image: toDataUrl(b64), sent };
    }
    const key = authKey();
    const r = await http(siteUrl('/ai/generate-image'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: '*/*', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        body: JSON.stringify({ input: guardWeightSpacing(opts.positive), model, action: 'generate', parameters: params, use_new_shared_trial: true }),
    });
    const buf = new Uint8Array(await r.arrayBuffer());
    if (!r.ok) throw Object.assign(new Error(explain(r.status, new TextDecoder().decode(buf))),{status:r.status,retryAfter:r.headers?.get('Retry-After')});
    return { image: await imageFromResponse(buf, { w: params.width, h: params.height }), sent };
}

function toDataUrl(b64) {
    b64 = String(b64 || '').trim();
    if (!b64) throw new Error('NovelAI 没有返回图片');
    return b64.startsWith('data:') ? b64 : 'data:image/png;base64,' + b64;
}

/** 把常见的错误码翻成人话 */
function explain(status, text, viaTavern = false) {
    let msg = text;
    try { const j = JSON.parse(text); msg = j.message || j.error || text; } catch { /* 不是 JSON */ }
    msg = String(msg || '').slice(0, 200);
    if (status === 401) return viaTavern ? '酒馆里的 NovelAI key 不对或没填（酒馆的「API 连接」→ NovelAI）' : 'NovelAI key 不对，到「设置」里重新填';
    if (status === 402) return 'NovelAI 点数不够，或者订阅不支持这个尺寸/步数';
    if (status === 429) return 'NovelAI 说太快了，同一个账号一次只能生成一张，等上一张出来再试';
    if (status === 400) return '参数不对：' + msg;
    if (status >= 500) return 'NovelAI 服务器出错了，过一会再试（' + status + '）' + (viaTavern ? '。用酒馆里的 key 时，请求太快也会显示成这个' : '');
    return `生成失败（${status}）：${msg}`;
}

// ───────────── 解压返回的 zip ─────────────

async function imageFromResponse(u8, want = null) {
    const isZip = u8[0] === 0x50 && u8[1] === 0x4b;
    const isPng = u8[0] === 0x89 && u8[1] === 0x50;
    if (isPng) {
        const frames = extractPngFrames(u8);
        const picked = pickFinalImageFrame(frames.length ? frames : [u8], want);
        return 'data:image/png;base64,' + toB64(picked);
    }
    if (!isZip) {
        const frames = extractPngFrames(u8);
        if (frames.length) {
            const picked = pickFinalImageFrame(frames, want);
            return 'data:image/png;base64,' + toB64(picked);
        }
        const t = new TextDecoder().decode(u8.slice(0, 2000)).trim();
        if (t.startsWith('{')) {
            const j = JSON.parse(t);
            if (Array.isArray(j.images) && j.images.length) return toDataUrl(j.images[j.images.length - 1]);
            if (j.image) return toDataUrl(j.image);
            throw new Error(j.message || j.error || t.slice(0, 150));
        }
        if (t.startsWith('iVBOR')) return toDataUrl(t);
        if (/^<|<html/i.test(t)) throw new Error('站点返回的是网页，不是图片。检查一下地址对不对');
        throw new Error('返回的不是图片：' + t.slice(0, 120));
    }
    const files = await unzipAllImages(u8);
    const picked = pickFinalImageFrame(files, want);
    return 'data:image/png;base64,' + toB64(picked);
}

function toB64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
}

/** 只认 zip 里的第一张图（NovelAI 返回的就是一个 image_0.png） */
async function unzipAllImages(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('图片压缩包坏了');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const outList = [];
    for (let n = 0; n < count; n++) {
        if (dv.getUint32(p, true) !== 0x02014b50) break;
        const method = dv.getUint16(p + 10, true);
        const csize = dv.getUint32(p + 20, true);
        const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
        const local = dv.getUint32(p + 42, true);
        const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen)).toLowerCase();
        p += 46 + nameLen + extraLen + commentLen;
        if (!/\.(png|jpe?g|webp)$/.test(name)) continue;
        const lName = dv.getUint16(local + 26, true), lExtra = dv.getUint16(local + 28, true);
        const start = local + 30 + lName + lExtra;
        const data = u8.subarray(start, start + csize);
        if (method === 0) outList.push(data);
        else if (method === 8) {
            const ds = new DecompressionStream('deflate-raw');
            const out = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
            outList.push(new Uint8Array(out));
        } else {
            throw new Error('不认识的压缩方式 ' + method);
        }
    }
    if (!outList.length) throw new Error('压缩包里没有图片');
    return outList;
}
async function unzipFirstImage(u8) {
    return pickFinalImageFrame(await unzipAllImages(u8));
}

// ───────────── 测试 key、查点数 ─────────────

/** 返回 { ok, text } */
async function testConnection() {
    const s = settings();
    try {
        if (s.naiMode === 'tavern') {
            const r = await http('/api/novelai/status', { method: 'POST', headers: getRequestHeaders(), body: '{}' });
            if (!r.ok) return { ok: false, text: '酒馆里没填 NovelAI key，或者 key 不对（酒馆的「API 连接」→ NovelAI）' };
            const j = await r.json().catch(() => ({}));
            return { ok: true, text: '能用' + anlasText(j) };
        }
        if (s.naiMode === 'site') {
            if (!s.naiSite.trim()) return { ok: false, text: '没填站点地址' };
            return { ok: true, text: '第三方站点没法提前检查，直接去生图页试一张' };
        }
        const key = authKey();
        const r = await http('https://api.novelai.net/user/subscription', { headers: { Authorization: 'Bearer ' + key } });
        if (r.status === 401) return { ok: false, text: 'key 不对' };
        if (!r.ok) return { ok: false, text: `NovelAI 返回 ${r.status}` };
        return { ok: true, text: '能用' + anlasText(await r.json()) };
    } catch (e) {
        // 「Failed to fetch」：查余额的 api.novelai.net 被网络或浏览器拦了。生图走 image.novelai.net，不一定受影响
        if (s.naiMode === 'key' && e instanceof TypeError) return { ok: true, warn: true, text: '查不到余额：这台设备连不上 api.novelai.net（网络或浏览器拦了）。生图走的是另一个地址，去生图页试一张，能出图就是能用' };
        return { ok: false, text: '连不上：' + (e?.message || e) };
    }
}
async function fetchQuota() {
    const s = settings();
    try {
        if (s.naiMode === 'tavern') {
            const r = await http('/api/novelai/status', { method: 'POST', headers: getRequestHeaders(), body: '{}' });
            if (!r.ok) return { ok: false, note: `查询失败 (${r.status})` };
            const parsed = parseQuotaResponse(await r.json().catch(() => null));
            return parsed ? { ok: true, ...parsed } : { ok: false, note: '未返回点数' };
        }
        if (s.naiMode === 'site') {
            const url = quotaUrlForSite(s.naiSite);
            if (!url) return { ok: false, note: '未填站点地址' };
            const key = String(s.naiSiteKey || '').trim();
            const r = await http(url, { headers: key ? { Authorization: 'Bearer ' + key } : {} });
            if (!r.ok) return { ok: false, note: `站点不支持查余额 (${r.status})` };
            const parsed = parseQuotaResponse(await r.json().catch(() => null));
            return parsed ? { ok: true, ...parsed } : { ok: false, note: '站点未返回可识别余额' };
        }
        const key = String(s.naiKey || '').trim();
        if (!key) return { ok: false, note: '未填 NovelAI key' };
        let r;
        try {
            r = await http('https://image.novelai.net/user/subscription', { headers: { Authorization: 'Bearer ' + key } });
            if (!r.ok && r.status !== 401) r = await http('https://api.novelai.net/user/subscription', { headers: { Authorization: 'Bearer ' + key } });
        } catch {
            r = await http('https://api.novelai.net/user/subscription', { headers: { Authorization: 'Bearer ' + key } });
        }
        if (r.status === 401) return { ok: false, note: 'key 不对' };
        if (!r.ok) return { ok: false, note: `查询失败 (${r.status})` };
        const parsed = parseQuotaResponse(await r.json().catch(() => null));
        return parsed ? { ok: true, ...parsed } : { ok: false, note: '未返回点数' };
    } catch (e) {
        return { ok: false, note: '无法连接余额接口' };
    }
}
function anlasText(j) {
    const t = j?.trainingStepsLeft || j?.subscription?.trainingStepsLeft;
    if (!t) return '';
    const n = (t.fixedTrainingStepsLeft || 0) + (t.purchasedTrainingSteps || 0);
    return ` · 剩 ${n.toLocaleString()} 点`;
}

// ───────────── 从智绘姬搬设置 ─────────────

/** 智绘姬装着的话，把它的 NovelAI key 和生图参数搬过来。返回搬了几项 */
function importFromZhihuiji() {
    const z = extension_settings['st-chatu8'];
    if (!z) return 0;
    const s = settings();
    let n = 0;
    const key = String(z.novelaiApi || '').trim();
    if (key && key !== '000000' && !s.naiKey) { s.naiKey = key; n++; }
    if (z.novelaisite && z.novelaisite !== '官网' && z.novelaiOtherSite && !s.naiSite) { s.naiSite = z.novelaiOtherSite; s.naiSiteKey = key; s.naiMode = 'site'; n++; }
    for (const k of ['novelaimode', 'novelai_width', 'novelai_height', 'novelai_steps', 'nai3Scale', 'novelai_sampler', 'Schedule', 'cfg_rescale', 'UCP_novelai']) {
        if (z[k] !== undefined && z[k] !== '') { s[k] = String(z[k]); n++; }
    }
    if (z.AQT_novelai !== undefined) s.AQT_novelai = z.AQT_novelai ? 'on' : '';
    save();
    return n;
}

// ───────────── 氛围（Vibe） ─────────────

/** 每个模型的氛围要单独编码 */
function encKey(model = settings().novelaimode) {
    if (model.includes('4-5-curated')) return 'v4-5curated';
    if (model.includes('4-5-full')) return 'v4-5full';
    if (model.includes('4-curated')) return 'v4curated';
    if (model.includes('4-full')) return 'v4full';
    if (model.includes('diffusion-5')) return model.includes('curated') ? 'v5curated' : 'v5full';
    return '';
}
function vibeSupported() {
    const s = settings();
    return s.naiMode !== 'tavern' && s.novelaimode !== 'nai-diffusion-3';
}

/** 把一张图编码成当前模型能用的氛围（NovelAI 会扣一点点数）。imageB64 不带 data: 前缀 */
function encodeVibe(...args){return __naiGate.run(()=>encodeVibeRequest(...args));}
/** 氛围图统一转成 PNG（长边不超过 1024）再编码：手机图片常是 JPEG / WebP，NovelAI 编码时可能直接 500 */
async function vibePng(b64) {
    try {
        const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = 'data:image/png;base64,' + b64; });
        const sc = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = DOC.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * sc)); c.height = Math.max(1, Math.round(img.naturalHeight * sc));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/png').split(',')[1];
    } catch { return b64; }
}
async function encodeVibeRequest(imageB64, infoExtracted = 1, model = settings().novelaimode) {
    const key = authKey();
    const image = await vibePng(imageB64);
    const send = () => http(siteUrl('/ai/encode-vibe'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        body: JSON.stringify({ image, information_extracted: infoExtracted, model }),
    });
    let r = await send();
    if (r.status >= 500) { await new Promise(ok => setTimeout(ok, 2000)); r = await send(); }
    const buf = new Uint8Array(await r.arrayBuffer());
    if (!r.ok) throw Object.assign(new Error(explain(r.status, new TextDecoder().decode(buf)) + (settings().naiMode === 'site' ? '。第三方站点可能不支持氛围' : '')),{status:r.status,retryAfter:r.headers?.get('Retry-After')});
    if (buf.length < 100) throw new Error('编码结果不对，可能 key 或站点有问题');
    return toB64(buf);
}

/** 读 NovelAI 官网导出的 .naiv4vibe 文件 */
function parseVibeFile(json) {
    const encodings = {};
    for (const [k, v] of Object.entries(json.encodings || {})) {
        const first = Object.values(v || {})[0];
        const e = first?.encoding;
        if (e) encodings[k] = typeof e === 'string' ? e : e.data || '';
    }
    if (!Object.keys(encodings).length && !json.image) throw new Error('这个文件里没有氛围数据');
    return {
        name: json.name || '',
        image: json.thumbnail || json.image || '',
        strength: Number(json.importInfo?.strength ?? 0.6),
        info: Number(json.importInfo?.information_extracted ?? 1),
        encodings,
    };
}

function charRefSupported() {
    const s = settings();
    return s.naiMode !== 'tavern' && isPreciseRefModel(s.novelaimode);
}

// ───────────── 局部重绘 ─────────────

function inpaintModel(model = settings().novelaimode) {
    if (model === 'nai-diffusion-3') return 'nai-diffusion-3-inpainting';
    if (model.includes('nai-diffusion-5')) return 'nai-diffusion-5-full-inpainting';
    return 'nai-diffusion-4-5-curated-inpainting';
}

/** image、mask 都是不带前缀的 PNG base64（mask：白色 = 重画） */
function inpaint(opts){return __naiGate.run(()=>inpaintRequest(opts));}
async function inpaintRequest({ image, mask, prompt, negative, width, height, strength = 0.7 }) {
    const s = settings();
    if (s.naiMode === 'tavern') throw new Error('「用酒馆里的 key」不能局部重绘，到设置里改成「填我的 key」');
    const key = authKey();
    const model = inpaintModel();
    const seed = Number(s.novelai_seed) > 0 ? Number(s.novelai_seed) : randomSeed();
    const isV5 = model.includes('nai-diffusion-5');
    const parameters = {
        width, height, scale: Number(s.nai3Scale) || 5, sampler: s.novelai_sampler || 'k_euler_ancestral', steps: Number(s.novelai_steps) || 28,
        seed, n_samples: 1, image, mask, params_version: isV5 ? 4 : 3, prefer_brownian: true, autoSmea: false,
        strength: 0.7, noise: 0, extra_noise_seed: seed, add_original_image: false, cfg_rescale: 0, controlnet_strength: 1,
        deliberate_euler_ancestral_bug: false, dynamic_thresholding: false, legacy: false, legacy_uc: false, legacy_v3_extend: false,
        normalize_reference_strength_multiple: false, noise_schedule: s.Schedule || 'karras', qualityToggle: true, skip_cfg_above_sigma: 19,
        ucPreset: 0, use_coords: false, image_format: 'png', img2img: { strength, color_correct: true }, inpaintImg2ImgStrength: strength,
        negative_prompt: negative,
        v4_prompt: { caption: { base_caption: prompt, char_captions: [] }, use_coords: false, use_order: true },
        v4_negative_prompt: { caption: { base_caption: negative, char_captions: [] }, use_coords: false, use_order: true },
    };
    if (isV5) {
        const k = ucpValue(s).toLowerCase();
        parameters.tag_hint_uc_preset = { heavy: 1, furryfocus: 2, light: 3, humanfocus: 4 }[k] ?? 0;
        parameters.tag_hint_qt = s.AQT_novelai ? 1 : 0;
        delete parameters.noise_schedule;
        delete parameters.skip_cfg_above_sigma;
    }
    const r = await http(siteUrl('/ai/generate-image'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: '*/*', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        body: JSON.stringify({ action: 'infill', input: prompt, model, parameters, use_new_shared_trial: true }),
    });
    const buf = new Uint8Array(await r.arrayBuffer());
    if (!r.ok) throw Object.assign(new Error(explain(r.status, new TextDecoder().decode(buf))),{status:r.status,retryAfter:r.headers?.get('Retry-After')});
    return imageFromResponse(buf);
}

return { stopQueue:()=>__naiGate.stop(), MODELS, SAMPLERS, SCHEDULES, settings, save, isReady, ucpValue, buildParameters, generate, unzipFirstImage, testConnection, fetchQuota, importFromZhihuiji, encKey, vibeSupported, encodeVibe, parseVibeFile, charRefSupported, inpaintModel, inpaint };
})();

// ───── engine.js ─────
const __mod_engine = (() => {
/**
 * 生图引擎：直接调用 NovelAI（见 nai.js），不再需要智绘姬。
 */
const { getData, commit, uploadImage, urlToDataUrl } = __mod_store;
const M = __mod_model;
const N = __mod_nai;
const runtime = {
    lastSent: null,   // 最近一次真正发给 NovelAI 的内容（给界面展示）
    busy: 0,
};

/** 生图设置（NovelAI key、模型、尺寸……） */
function stSettings() { return N.settings(); }

/** 正面、负面最后会被自动加上的质量词和负面预设 */
function extras(s = N.settings()) {
    const r = qualityPresets({ ...s, UCP_novelai: N.ucpValue(s) });
    r.ucp = resolveUcpText(s, r.ucp);
    return r;
}

const stripNotes = t => { let r = String(t || ''), prev; do { prev = r; r = r.replace(/（[^（）]*）/g, ''); } while (r !== prev); return r; };
const joinTags = arr => arr.map(x => stripNotes(x).trim().replace(/^,+|,+$/g, '').trim()).filter(Boolean).join(', ');

/**
 * 拼出最终提示词：
 * 正面 = 正面提示词 + 质量词
 * 负面 = 负面预设 + 负面提示词
 */
/** 去掉 text 里已经在前面出现过的词（不看权重），质量词、固定提示词不会和正面重复 */
function dropRepeats(text, ...before) {
    const seen = new Set(M.tokenize(before.filter(Boolean).join(', ')).map(t => t.text.toLowerCase()));
    return M.tokenize(text).filter(t => { const k = t.text.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
        .map(t => t.raw ? guardWeightSpacing(t.raw) : (Math.abs(t.weight - 1) < 0.001 ? t.text : formatWeightTag(M.fmtWeight(t.weight), t.text))).join(', ');
}
/**
 * 正面 = 正面提示词 + 固定提示词 + 质量词（后两个去掉和前面重复的）
 * 负面 = 负面预设 + 负面提示词
 */
function composeStudio({ pos = '', neg = '', scene = '' }, s = N.settings()) {
    const { aqt, ucp } = extras(s);
    const fur = String(s.addFurryDataset) === 'true' ? 'fur dataset' : '';
    let negative = joinTags([ucp, neg]);
    const tags = negative.split(',').map(t => t.trim()).filter(Boolean);
    if (tags.some(t => t.toLowerCase() === 'nsfw')) negative = ['nsfw', ...tags.filter(t => t.toLowerCase() !== 'nsfw')].join(', ');
    const sc = dropRepeats(scene, pos);
    return { positive: joinTags([fur, pos, sc, dropRepeats(aqt, pos, sc)]), negative, aqt, ucp };
}

/** 当前氛围组 → 请求里的参考数据；没开或不支持就返回 null */
async function vibeRefs() {
    const d = getData();
    const g = d.vibeGroups?.[d.vibeActive];
    if (!g?.vibes?.length || !N.vibeSupported()) return null;
    const key = N.encKey();
    const list = [];
    const failed = [];
    let lastErr = null;
    for (const v of g.vibes) {
        v.encodings ||= {};
        if (!v.encodings[key]) {
            if (!v.path) continue; // 官网文件导入的，没有原图，只能用文件里带的模型
            try {
                const b64 = (await urlToDataUrl('/' + v.path.replace(/^\/+/, ''))).split(',')[1];
                v.encodings[key] = await N.encodeVibe(b64, v.info || 1);
                commit({ silent: true });
            } catch (e) { failed.push(v.name || '参考图'); lastErr = e; continue; } // 编码失败：这张图先不带它，别让整张图失败
        }
        list.push({ data: v.encodings[key], strength: Number(v.strength ?? 0.6) });
    }
    if (failed.length) toastr.warning(`氛围「${failed.join('、')}」编码失败，这张先不带${list.length ? '它' : '氛围'}出图：${lastErr?.message || ''}`, '氛围', { timeOut: 8000 });
    if (!list.length) return null;
    const total = list.reduce((a, b) => a + b.strength, 0);
    const is45 = N.settings().novelaimode.includes('4-5');
    const strengths = (g.normalize && is45) || total <= 1 ? list.map(x => x.strength) : list.map(x => x.strength / total);
    return {
        images: list.map(x => ({ cache_secret_key: (crypto.randomUUID?.() || M.uid('k')), data: x.data })),
        strengths, normalize: !!g.normalize,
    };
}

/** 当前角色参考组 → 请求里的数据 */
/** groupIds：角色页里给出场角色绑定的组；不给就不用角色参考 */
const __charRefBucketCache = new Map();
async function fitDirectorImageB64(dataUrl, isV5) {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('参考图打不开')); i.src = dataUrl; });
    const [w, h] = pickDirectorBucket(img.naturalWidth || img.width, img.naturalHeight || img.height, isV5);
    if ((img.naturalWidth || img.width) === w && (img.naturalHeight || img.height) === h) return dataUrl.split(',')[1];
    const c = DOC.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    const k = Math.min(w / img.width, h / img.height), dw = img.width * k, dh = img.height * k;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    return c.toDataURL('image/jpeg', 0.92).split(',')[1];
}
async function charRefs(groupIds) {
    const d = getData();
    const groups = (groupIds || []).map(id => d.charRefGroups?.[id]).filter(g => g?.refs?.length);
    if (!groups.length || !N.charRefSupported()) return null;
    const isV5 = String(N.settings().novelaimode || '').includes('nai-diffusion-5');
    const out = [];
    for (const r of groups.flatMap(g => g.refs)) {
        r.cache ||= '';
        const cacheKey = r.path + '|' + (isV5 ? 'v5' : 'v45');
        let data = __charRefBucketCache.get(cacheKey);
        if (!data) {
            const rawUrl = await urlToDataUrl('/' + r.path.replace(/^\/+/, ''));
            data = await fitDirectorImageB64(rawUrl, isV5);
            if (__charRefBucketCache.size > 32) __charRefBucketCache.clear();
            __charRefBucketCache.set(cacheKey, data);
        }
        out.push({ key: crypto.randomUUID?.() || M.uid('k'), data, type: r.type || 'character', strength: Number(r.strength ?? 0.6) });
    }
    return out.length ? out : null;
}

async function run(opts) {
    if (!N.isReady()) throw new Error('还没填 NovelAI key，到「设置」最上面填');
    runtime.busy++;
    try {
        if (!opts.noVibe && opts.director === undefined) opts.director = await charRefs();
        if (!opts.noVibe && !opts.director && opts.refs === undefined) opts.refs = await vibeRefs();
        const r = await N.generate(opts);
        runtime.lastSent = r.sent;
        return r.image;
    } finally {
        runtime.busy--;
    }
}

/** 生图页 */
async function generate({ pos, neg, width, height }) {
    const { positive, negative } = composeStudio({ pos, neg });
    return run({ positive, negative, width, height });
}

/** 已经拼好的提示词（聊天生图用，可带分角色） */
async function generateFull({ positive, negative, chars = [], width, height, director, noVibe = false, replaceUcp = false }) {
    return run({ positive, negative, chars, width, height, director, noVibe, replaceUcp });
}

/** 生成一张例图：画师串 + Danbooru/AI 随机少女构图（正面固定词沿用主预设；画师串填了专属负面词时直接替换主预设） */
async function generateSample({ fixed, sample, template, neg = '' }) {
    const baseS = N.settings();
    const matched = typeof findTicketParamsFor === 'function' ? findTicketParamsFor(getData(), fixed, M) : null;
    const effS = matched && typeof applyItemParams === 'function' ? applyItemParams(baseS, matched) : baseS;
    const spec = sample || template || {};
    const composed = composeStudio({ pos: joinTags([fixed, spec.positive || '']) }, effS);
    const { negative, usedTicketNeg } = resolveSampleNegative({ ticketNeg: neg, presetUcp: composed.ucp });
    return run({
        noVibe: true,
        positive: composed.positive,
        negative,
        replaceUcp: usedTicketNeg,
        width: Number(spec.width) || undefined,
        height: Number(spec.height) || undefined,
    });
}

// ───────────── 切换 ─────────────

/** 聊天里生成一张后：「只用一次」换回原来的；「每生成一张就换一个」换下一个 */
function afterChatImage() {
    const d = getData();
    if (d.oneShot) {
        const back = d.previousActive && M.resolveTicket(d, d.previousActive) ? d.previousActive : null;
        setActive(back);
        toastr.info(back ? `只用一次：已换回「${M.ticketName(d, back)}」` : '只用一次：已取消画师串', '智库', { timeOut: 2000 });
        return;
    }
    if (d.rotate && d.rotate !== 'off') {
        const next = M.nextInRotation(d);
        if (next) setActive(next);
    }
}

function setActive(ref, { oneShot = false } = {}) {
    const d = getData();
    if (oneShot) {
        if (!d.oneShot) d.previousActive = d.active;
        d.oneShot = true;
    } else {
        d.oneShot = false;
        d.previousActive = null;
    }
    d.active = ref || null;
    if (ref) M.touchRecent(d, ref);
    commit();
}

// ───────────── 绑定角色卡 ─────────────


function currentCharacterKey() {
    const c = ctx();
    if (c.groupId) return 'group:' + c.groupId;
    const ch = c.characters?.[c.characterId];
    return ch?.avatar ? 'char:' + ch.avatar : '';
}
function currentCharacterName() {
    const c = ctx();
    if (c.groupId) return c.groups?.find(g => g.id === c.groupId)?.name || '这个群聊';
    return c.characters?.[c.characterId]?.name || '';
}
function bindCurrentCharacter(ref) {
    const key = currentCharacterKey();
    if (!key) return false;
    const d = getData();
    if (ref) {
        d.bindings[key] = ref;
        if (!d.bindingActive) {
            // 绑定前在用的那串（选的时候已经换成 ref 了，就从最近用过里找上一串）
            d.beforeBinding = !M.sameRef(d.active, ref) ? d.active : (d.recent.find(r => !M.sameRef(r, ref)) || null);
            d.bindingActive = true;
        }
    } else delete d.bindings[key];
    commit();
    return true;
}
function boundTicketForCurrent() {
    const key = currentCharacterKey();
    return key ? getData().bindings[key] || null : null;
}
function applyBindingOnChatChange() {
    const d = getData();
    const ref = boundTicketForCurrent();
    if (ref && M.resolveTicket(d, ref)) {
        if (!d.bindingActive) { d.beforeBinding = d.active; d.bindingActive = true; }
        if (!M.sameRef(ref, d.active)) {
            setActive(ref);
            toastr.info(`这个角色卡绑定了画师串「${M.ticketName(d, ref)}」，已自动切换`, '智库', { timeOut: 2500 });
        } else commit({ silent: true });
        return;
    }
    if (d.bindingActive) {
        const back = d.beforeBinding && M.resolveTicket(d, d.beforeBinding) ? d.beforeBinding : null;
        d.bindingActive = false;
        d.beforeBinding = null;
        if (!(back ? M.sameRef(back, d.active) : !d.active)) {
            setActive(back);
            toastr.info(back ? `离开绑定的角色卡，换回「${M.ticketName(d, back)}」` : '离开绑定的角色卡，已取消画师串', '智库', { timeOut: 2500 });
        } else commit({ silent: true });
    }
}


const ctx = () => SillyTavern.getContext();

async function saveImageTo(ref, dataUrl, { nsfw = false, templateId = '', shot = '', character = '', prompt = '', source = '' } = {}) {
    const d = getData();
    const t = M.resolveTicket(d, ref);
    if (!t) throw new Error('这个画师 / 画师组已经被删掉了');
    const id = M.uid('i_');
    const { path } = await uploadImage(dataUrl, `${ref.type}_${ref.id}_${id}`);
    const rec = { id, path, nsfw: !!nsfw, template: templateId, createdAt: Date.now() };
    if (shot) rec.shot = shot;
    if (character) rec.character = character;
    if (prompt) rec.prompt = prompt;
    if (source) rec.source = source;
    t.item.images.push(rec);
    commit();
    return id;
}

async function makeSampleFor(ref, templateId, { plan = null, onPlan = null } = {}) {
    const d = getData();
    const fixed = M.ticketString(d, ref);
    const picked = plan || await __mod_translate.rollSamplePrompt(templateId);
    runtime.lastSample = picked;
    onPlan?.(picked);
    const image = await generateSample({ fixed, sample: picked, neg: M.ticketNeg(d, ref) });
    await saveImageTo(ref, image, {
        nsfw: picked.nsfw,
        templateId: picked.templateId,
        shot: picked.actualShot || picked.shot,
        character: picked.character,
        prompt: picked.positive,
        source: picked.source,
    });
    return image;
}

function createBatch(jobs, { onUpdate, sharePrompt = false } = {}) {
    const sharedPlans = new Map();
    const state = {
        jobs: jobs.map(j => ({ ...j, status: 'wait', error: '', image: '', character: '', prompt: '' })),
        paused: false, stopped: false, running: false, sharePrompt: !!sharePrompt,
    };
    const tick = () => onUpdate?.(state);
    state.run = async () => {
        if (state.running) return;
        state.running = true; state.stopped = false; state.paused = false; tick();
        for (const job of state.jobs) {
            if (state.stopped) break;
            while (state.paused && !state.stopped) await new Promise(r => setTimeout(r, 400));
            if (state.stopped) break;
            if (job.status === 'done' || job.status === 'skip') continue;
            job.status = 'run'; tick();
            try {
                const cached = state.sharePrompt ? sharedPlans.get(job.templateId) || null : null;
                job.image = await makeSampleFor(job.ref, job.templateId, {
                    plan: cached,
                    onPlan: p => {
                        if (state.sharePrompt && !sharedPlans.has(job.templateId)) sharedPlans.set(job.templateId, p);
                        job.character = p.character || '';
                        job.prompt = p.positive || '';
                        tick();
                    },
                });
                job.status = 'done';
            } catch (e) {
                job.status = 'error'; job.error = e.message || String(e);
            }
            tick();
        }
        state.running = false; tick();
    };
    state.pause = () => { state.paused = !state.paused; tick(); };
    state.stop = () => { state.stopped = true; state.paused = false; tick(); };
    return state;
}

// ───────────── 聊天 ─────────────

async function insertIntoLastMessage(dataUrl) {
    const c = ctx();
    const idx = c.chat.length - 1;
    if (idx < 0) throw new Error('当前没有聊天楼层');
    const { url } = await uploadImage(dataUrl, `chat_${Date.now()}`);
    const msg = c.chat[idx];
    msg.mes = `${msg.mes || ''}\n\n<img src="${url}" alt="画师库生成">`;
    (guardChatScroll(DOC), c).updateMessageBlock(idx, msg);
    await c.saveChat();
}

function canOpenVibeEditor() { return false; }
// ───────────── 智绘姬自动加的质量词和负面预设（照抄智绘姬，保证显示的和发送的一样） ─────────────

function qualityPresets(settings3) {
  let aqt = "";
  if (settings3.AQT_novelai != "" && settings3.novelaimode == "nai-diffusion-4-curated-preview") {
    aqt = "rating:general, best quality, very aesthetic, absurdres";
  } else if (settings3.AQT_novelai != "" && settings3.novelaimode == "nai-diffusion-4-full") {
    aqt = "no text, best quality, very aesthetic, absurdres";
  } else if (settings3.AQT_novelai != "" && settings3.novelaimode == "nai-diffusion-4-5-full") {
    aqt = "very aesthetic, masterpiece, no text";
  } else if (settings3.AQT_novelai != "" && settings3.novelaimode == "nai-diffusion-4-5-curated") {
    aqt = "very aesthetic, masterpiece, no text, -0.8::feet::, rating:general";
  } else if (settings3.AQT_novelai != "" && String(settings3.novelaimode || "").includes("nai-diffusion-5-full")) {
    aqt = "very aesthetic, amazing quality, no text";
  } else if (settings3.AQT_novelai != "" && settings3.novelaimode == "nai-diffusion-5-curated") {
    aqt = "very aesthetic, masterpiece, no text";
  } else if (settings3.AQT_novelai != "" && settings3.novelaimode == "nai-diffusion-3") {
    aqt = "best quality, amazing quality, very aesthetic, absurdres";
  }
  let ucp = "";
  if (settings3.novelaimode == "nai-diffusion-3" && settings3.UCP_novelai == "Heavy") {
    ucp = "lowres, {bad}, error, fewer, extra, missing, worst quality, jpeg artifacts, bad quality, watermark, unfinished, displeasing, chromatic aberration, signature, extra digits, artistic error, username, scan, [abstract]";
  } else if (settings3.novelaimode == "nai-diffusion-3" && settings3.UCP_novelai == "Light") {
    ucp = "lowres, jpeg artifacts, worst quality, watermark, blurry, very displeasing";
  } else if (settings3.novelaimode == "nai-diffusion-3" && settings3.UCP_novelai == "Human Focus") {
    ucp = "lowres, {bad}, error, fewer, extra, missing, worst quality, jpeg artifacts, bad quality, watermark, unfinished, displeasing, chromatic aberration, signature, extra digits, artistic error, username, scan, [abstract], bad anatomy, bad hands, @_@, mismatched pupils, heart-shaped pupils, glowing eyes";
  } else if (settings3.novelaimode == "nai-diffusion-4-full" && settings3.UCP_novelai == "Heavy") {
    ucp = "blurry, lowres, error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, multiple views, logo, too many watermarks, white blank page, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-full" && settings3.UCP_novelai == "Light") {
    ucp = "blurry, lowres, error, worst quality, bad quality, jpeg artifacts, very displeasing, white blank page, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-curated-preview" && settings3.UCP_novelai == "Heavy") {
    ucp = "blurry, lowres, error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, logo, dated, signature, multiple views, gigantic breasts, white blank page, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-curated-preview" && settings3.UCP_novelai == "Light") {
    ucp = "blurry, lowres, error, worst quality, bad quality, jpeg artifacts, very displeasing, logo, dated, signature, white blank page, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-5-curated" && settings3.UCP_novelai == "Human Focus") {
    ucp = "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, bad anatomy, bad hands, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, @_@, mismatched pupils, glowing eyes, negative space, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-5-curated" && settings3.UCP_novelai == "Heavy") {
    ucp = "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-5-curated" && settings3.UCP_novelai == "Light") {
    ucp = "blurry, lowres, upscaled, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, negative space, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-5-full" && settings3.UCP_novelai == "Human Focus") {
    ucp = "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy";
  } else if (settings3.novelaimode == "nai-diffusion-4-5-full" && settings3.UCP_novelai == "Heavy") {
    ucp = "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-5-full" && settings3.UCP_novelai == "Light") {
    ucp = "lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page";
  } else if (settings3.novelaimode == "nai-diffusion-4-5-full" && settings3.UCP_novelai == "Furry Focus") {
    ucp = "{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic";
  } else if (settings3.novelaimode.includes("nai-diffusion-5") && settings3.UCP_novelai == "heavy") {
    ucp = "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page";
  } else if (settings3.novelaimode.includes("nai-diffusion-5") && settings3.UCP_novelai == "light") {
    ucp = "lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::";
  } else if (settings3.novelaimode.includes("nai-diffusion-5") && settings3.UCP_novelai == "humanFocus") {
    ucp = "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, bad anatomy";
  } else if (settings3.novelaimode.includes("nai-diffusion-5") && settings3.UCP_novelai == "furryFocus") {
    ucp = "{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic";
  }
  return { aqt, ucp };
}

/** 局部重绘：image、mask 是 dataURL */
async function inpaint({ image, mask, pos, neg, width, height, strength }) {
    const { positive, negative } = composeStudio({ pos, neg });
    return N.inpaint({ image: image.split(',')[1], mask: mask.split(',')[1], prompt: positive, negative, width, height, strength });
}

return { afterChatImage, runtime, stSettings, extras, composeStudio, vibeRefs, charRefs, generate, generateFull, generateSample, setActive, currentCharacterKey, currentCharacterName, bindCurrentCharacter, boundTicketForCurrent, applyBindingOnChatChange, saveImageTo, makeSampleFor, createBatch, insertIntoLastMessage, canOpenVibeEditor, qualityPresets, inpaint };
})();

// ───── translate.js ─────
const __mod_translate = (() => {
/**
 * 中文 → NovelAI 英文 tag
 * 默认用酒馆现在连接的 API；也可以在设置里单独填一个。
 */
const getRequestHeaders = __shim.getRequestHeaders;
const { getData } = __mod_store;
const hasChinese = s => /[㐀-鿿豈-﫿]/.test(String(s || ''));

const SYSTEM = `你把中文的画面描述改写成 NovelAI 用的英文标签（Danbooru 风格）。
规则：
1. 只输出标签，用英文逗号加空格分隔，不要解释，不要引号，不要换行。
2. 已经是英文标签的部分原样保留，包括权重写法（比如 1.2::xxx::、{xxx}、[xxx]）和 artist: 开头的词。
3. 人物数量用 1boy / 1girl / 2boys 这类标签；「男的」「男人」写 1boy，「女的」「女孩」写 1girl。
4. 尽量用常见标签，不要编造。`;

const EXPAND = `你是 NovelAI 提示词写手。把用户给的画面描述（中文或英文都可能）写成一份完整的 NovelAI 英文标签提示词，像给插画师下单一样补全细节。
按这个顺序写，用英文逗号加空格分隔，只输出标签，不要解释，不要换行：
1. 人数和性别（1boy / 1girl / 2boys …）
2. 外貌：发型发色、眼睛、体型（用户没说就按画面合理补，不要和用户写的冲突）
3. 衣着
4. 动作、姿势、表情
5. 场景、背景、时间、天气
6. 光线、氛围
7. 构图和镜头（比如 upper body、full body、from side、close-up）
规则：
- 不要写画师（artist: 开头的词）、不要写质量词（masterpiece、best quality 之类），这些会另外加。
- 用户已经写的英文标签和权重写法（1.2::xxx::、{xxx}、[xxx]）原样保留。
- 用常见的 Danbooru 标签，总数 20 到 40 个。`;

/** 存好的 AI 接口（可以存好几个，快速切换）。'st' = 酒馆现在连接的 */
function apiProfiles() {
    const o = getData().options;
    if (!Array.isArray(o.apis)) {
        o.apis = [];
        const t = o.translate || {};
        if (t.mode === 'custom' && t.url) { o.apis.push({ id: 'api_old', name: '单独填的', url: t.url, key: t.key || '', model: t.model || '', bypass: !!t.bypass }); o.apiActive = 'api_old'; }
    }
    return o.apis;
}
function activeApiId() {
    const o = getData().options;
    const list = apiProfiles();
    return list.some(x => x.id === o.apiActive) ? o.apiActive : 'st';
}
/** 现在用哪个 API：{ url, key, model, bypass, from, st } */
function currentApi() {
    const id = activeApiId();
    if (id === 'st') return { st: true, from: '酒馆现在连接的 API' };
    const p = apiProfiles().find(x => x.id === id);
    return { url: (p.url || '').trim().replace(/\/+$/, ''), key: (p.key || '').trim(), model: (p.model || '').trim(), bypass: !!p.bypass, from: p.name };
}

function cleanOutput(raw) {
    const out = String(raw ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim()
        .replace(/^["'`]+|["'`]+$/g, '').replace(/\n+/g, ', ').replace(/，/g, ', ');
    if (!out) throw new Error('翻译 API 返回了空内容');
    if (hasChinese(out)) throw new Error('翻译结果里还有中文，可能这个模型不太听话：' + out.slice(0, 80));
    return out;
}

/** 调一次 AI，返回原始文本（用设置里选的 API） */
async function askLLM(system, user, { maxTokens = 800, temperature = 0.3 } = {}) {
    const api = currentApi();
    if (api.st) {
        const ctx = SillyTavern.getContext();
        if (typeof ctx.generateRaw !== 'function') throw new Error('这个版本的酒馆不支持，请到设置里改用「单独填」');
        return String(await ctx.generateRaw({ prompt: user, systemPrompt: system, responseLength: maxTokens }) ?? '');
    }
    if (!api.url) throw new Error('单独填的 AI 没填地址，到设置里填');
    if (!api.model) throw new Error('单独填的 AI 没选模型');
    const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
    let res;
    if (api.bypass) {
        res = await fetch(`${api.url}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(api.key ? { Authorization: `Bearer ${api.key}` } : {}) },
            body: JSON.stringify({ model: api.model, messages, temperature, stream: false }),
        });
    } else {
        res = await fetch('/api/backends/chat-completions/generate', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                chat_completion_source: 'custom',
                custom_url: api.url,
                custom_include_headers: api.key ? `Authorization: "Bearer ${api.key.replace(/"/g, '\\"')}"` : '',
                model: api.model, messages, temperature, stream: false, max_tokens: maxTokens,
            }),
        });
    }
    const raw = await res.text();
    if (!res.ok) throw new Error(`AI 请求失败（${res.status}）：${raw.slice(0, 160)}`);
    let json;
    try { json = JSON.parse(raw); } catch { throw new Error('AI 返回的不是正常格式：' + raw.slice(0, 120)); }
    if (json.error) throw new Error('AI 报错：' + (json.error.message || JSON.stringify(json.error)).slice(0, 160));
    return String(json.choices?.[0]?.message?.content ?? '');
}

async function translateToTags(text, { expand = false } = {}) {
    return cleanOutput(await askLLM(expand ? EXPAND : SYSTEM, text, { maxTokens: 600 }));
}

/** 从 AI 的回复里挖出 JSON */
function pickJson(raw) {
    const t = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b < a) throw new Error('AI 没按格式回答：' + t.slice(0, 100));
    try { return JSON.parse(t.slice(a, b + 1)); } catch { throw new Error('AI 回答的格式不对：' + t.slice(a, a + 100)); }
}

const PAIRS = `每个标签写成 {"en": "英文 Danbooru 标签", "zh": "简短中文意思"}。只用常见的 Danbooru 标签。`;

/** 从角色卡 / 人设描述里挑出固定外貌和默认衣服 */
async function extractAppearance(name, description) {
    const sys = `你从角色设定里挑出画图用的外貌标签。只挑不会变的外貌：性别人数（1boy / 1girl）、年龄感、发型发色、眼睛、脸部特征、身材、肤色、明显的痣疤纹身等。衣服另外放。
${PAIRS}
只输出 JSON：{"appearance": [...], "outfit": [...]}。设定里没写的不要编。`;
    const j = pickJson(await askLLM(sys, `角色名：${name}\n设定：\n${String(description || '').slice(0, 6000)}`, { maxTokens: 900 }));
    const norm = arr => (Array.isArray(arr) ? arr : []).map(x => typeof x === 'string' ? { en: x, zh: '' } : { en: String(x.en || '').trim(), zh: String(x.zh || '').trim() }).filter(x => x.en && !hasChinese(x.en));
    return { appearance: norm(j.appearance), outfit: norm(j.outfit) };
}

/** 用户自己写的一句（中文也行）→ 一个或几个标签 */
async function textToPairs(text) {
    // 整套粘贴：逗号、顿号、分号、换行都算分隔；英文的直接用，只有带中文的那几项才问 AI
    const parts = String(text || '').split(/[,，、;；\r\n]+/).map(t => t.trim().replace(/^(?:[-*•·]\s*|\d+[.)）]\s+)/, '').trim()).filter(Boolean);
    const out = parts.map(p => hasChinese(p) ? null : { en: p, zh: '' });
    const zh = parts.filter(hasChinese);
    if (!zh.length) return out;
    const j = pickJson(await askLLM(`把用户写的外貌或衣服描述翻成 NovelAI 标签，每一行都要翻。${PAIRS}只输出 JSON：{"tags": [...]}`, zh.join('\n'), { maxTokens: Math.min(2400, 300 + zh.length * 80) }));
    const got = (j.tags || []).map(x => ({ en: String(x.en || '').trim(), zh: String(x.zh || '').trim() })).filter(x => x.en && !hasChinese(x.en));
    const at = out.indexOf(null);
    return [...out.slice(0, at).filter(Boolean), ...got, ...out.slice(at).filter(Boolean)];
}

/**
 * 聊天生图：读最近的剧情，写出这一张图的画面。
 * cast：[{ name, story: 衣服跟剧情? }]
 */
async function sceneFromChat(chatText, cast, { maxChars = 3 } = {}) {
    const names = cast.map(c => `${c.name}${c.story ? '（衣服按剧情写）' : '（衣服已固定，不用写）'}`).join('、') || '（没有登记的角色）';
    const sys = `你是插画分镜师。读最后一段剧情，挑最有画面感的一个瞬间，写成 NovelAI 提示词。
已登记的角色：${names}。他们的长相已经另外写好，你只写这一瞬间的动作、表情、姿势、视线${cast.some(c => c.story) ? '，以及「衣服按剧情写」的角色此刻穿什么' : ''}。
没登记但出场的人，写在 scene 里（比如 1girl, waitress）。画面里最多 ${maxChars} 个登记角色。
只输出 JSON：
{"scene": "场景、背景、时间、光线、构图的英文标签，逗号隔开",
 "characters": [{"name": "登记的角色名", "tags": "这个角色此刻的动作表情姿势${cast.some(c => c.story) ? '和衣服' : ''}，英文标签", "x": 0.1到0.9, "y": 0.1到0.9}]}
规则：只用常见 Danbooru 英文标签；不写画师，不写质量词，不写长相；x、y 是角色在画面里的大概位置。`;
    const j = pickJson(await askLLM(sys, chatText.slice(-6000), { maxTokens: 900 }));
    return {
        scene: String(j.scene || '').trim(),
        characters: (Array.isArray(j.characters) ? j.characters : []).map(c => ({ name: String(c.name || '').trim(), tags: String(c.tags || '').trim(), x: Number(c.x), y: Number(c.y) })).filter(c => c.name),
    };
}

/** 拉取模型列表（单独填的 API） */
async function listModels({ url, key, bypass }) {
    url = String(url || '').trim().replace(/\/+$/, '');
    if (!url) throw new Error('先填 API 地址');
    let res;
    if (bypass) {
        res = await fetch(`${url}/models`, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
    } else {
        res = await fetch('/api/backends/chat-completions/status', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({ chat_completion_source: 'custom', custom_url: url, custom_include_headers: key ? `Authorization: "Bearer ${key.replace(/"/g, '\\"')}"` : '' }),
        });
    }
    const raw = await res.text();
    if (!res.ok) throw new Error(`拉取失败（${res.status}）：${raw.slice(0, 120)}`);
    let json;
    try { json = JSON.parse(raw); } catch { throw new Error('返回的不是模型列表'); }
    if (json.error) throw new Error('拉取失败：地址或 Key 不对');
    const list = (Array.isArray(json) ? json : json.data || json.models || []).map(m => typeof m === 'string' ? m : m.id || m.name).filter(Boolean);
    if (!list.length) throw new Error('没拿到模型，检查一下地址和 Key');
    return list.sort();
}

/** AI 设计一套衣服 */
async function designOutfit(name, appearance, desc, want) {
    const sys = `你是服装设计师，给角色设计一套衣服，写成 NovelAI 标签。只写衣服、鞋、配饰、发饰，不写长相、动作、背景。
${PAIRS}
只输出 JSON：{"name": "这套衣服的中文名，6 个字以内", "tags": [...]}。标签 6 到 14 个，从上到下写全（上衣、外套、下装、鞋、配饰）。`;
    const user = `角色：${name}\n长相标签：${appearance || '（没写）'}\n设定（节选）：${String(desc || '').slice(0, 1500)}\n想要的衣服：${want}`;
    const j = pickJson(await askLLM(sys, user, { maxTokens: 600 }));
    return { name: String(j.name || '').slice(0, 12), tags: (j.tags || []).map(x => ({ en: String(x.en || '').trim(), zh: String(x.zh || '').trim() })).filter(x => x.en && !hasChinese(x.en)) };
}

/** 从最近的剧情里读出这个角色现在穿什么 */
async function outfitFromStory(name, chatText) {
    const sys = `读剧情，找出「${name}」此刻穿的衣服，写成 NovelAI 标签。只写衣服、鞋、配饰；剧情没写到的不要编。
${PAIRS}
只输出 JSON：{"name": "这套衣服的中文名，6 个字以内", "tags": [...]}。完全没写到就输出 {"name": "", "tags": []}。`;
    const j = pickJson(await askLLM(sys, chatText.slice(-6000), { maxTokens: 500 }));
    return { name: String(j.name || '').slice(0, 12), tags: (j.tags || []).map(x => ({ en: String(x.en || '').trim(), zh: String(x.zh || '').trim() })).filter(x => x.en && !hasChinese(x.en)) };
}

/**
 * 按剧情给几个角色一起设计衣服。
 * chars：[{ name, appearance }]；demand：用户想要的（可空）
 * 返回 [{ owner, name, tags }]
 */
async function designOutfitsFromChat(chatText, chars, demand) {
    const sys = `你是服装设计师。读剧情，给下面这些角色设计衣服，写成 NovelAI 标签。
角色：${chars.map(c => `${c.name}${c.appearance ? `（长相：${c.appearance}）` : ''}`).join('；')}
${demand ? `用户的要求：${demand}` : '用户没提要求：按剧情此刻的场合、季节、身份来设计；剧情里已经写了穿什么，就照剧情写。'}
规则：只写衣服、鞋、配饰、发饰，不写长相、动作、背景。每套 6 到 14 个标签，从上到下写全。可以给同一个角色出两套备选。
${PAIRS}
只输出 JSON：{"outfits": [{"owner": "角色名（必须是上面列出的）", "name": "这套衣服的中文名，6 个字以内", "tags": [...]}]}`;
    const j = pickJson(await askLLM(sys, chatText.slice(-6000) || '（没有剧情）', { maxTokens: 1500 }));
    return (Array.isArray(j.outfits) ? j.outfits : []).map(o => ({
        owner: String(o.owner || '').trim(),
        name: String(o.name || '').slice(0, 12),
        tags: (o.tags || []).map(x => ({ en: String(x.en || '').trim(), zh: String(x.zh || '').trim() })).filter(x => x.en && !hasChinese(x.en)),
    })).filter(o => o.tags.length);
}

// ───────────── 看图 ─────────────

/** 让 AI 看一张图（要能看图的模型）。imageDataUrl 是 data:image/... */
async function askVision(system, text, imageDataUrl, { maxTokens = 800 } = {}) {
    const api = currentApi();
    const messages = [
        { role: 'system', content: system },
        { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: imageDataUrl } }] },
    ];
    let body;
    if (api.st) {
        const ctx = SillyTavern.getContext();
        if (ctx.mainApi !== 'openai') throw new Error('酒馆现在连的不是「聊天补全」类的 API，看不了图。到设置 → 翻译和 AI 里加一个能看图的接口（比如 GPT-4o、Claude、Gemini）');
        const s = ctx.chatCompletionSettings || {};
        body = {
            chat_completion_source: s.chat_completion_source, model: ctx.getChatCompletionModel?.(),
            messages, max_tokens: maxTokens, temperature: 0.3, stream: false,
            reverse_proxy: s.reverse_proxy, proxy_password: s.proxy_password,
            custom_url: s.custom_url, custom_include_headers: s.custom_include_headers, custom_include_body: s.custom_include_body,
        };
    } else {
        if (!api.url || !api.model) throw new Error('这个 AI 接口没填地址或模型');
        if (api.bypass) {
            const r = await fetch(`${api.url}/chat/completions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(api.key ? { Authorization: `Bearer ${api.key}` } : {}) },
                body: JSON.stringify({ model: api.model, messages, temperature: 0.3, stream: false, max_tokens: maxTokens }),
            });
            return readChat(r);
        }
        body = {
            chat_completion_source: 'custom', custom_url: api.url,
            custom_include_headers: api.key ? `Authorization: "Bearer ${api.key.replace(/"/g, '\\"')}"` : '',
            model: api.model, messages, temperature: 0.3, stream: false, max_tokens: maxTokens,
        };
    }
    const r = await fetch('/api/backends/chat-completions/generate', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(body) });
    return readChat(r);
}
async function readChat(r) {
    const raw = await r.text();
    if (!r.ok) throw new Error(`AI 请求失败（${r.status}）：${raw.slice(0, 160)}。如果这个模型不能看图，到设置 → 翻译和 AI 换一个`);
    let json;
    try { json = JSON.parse(raw); } catch { throw new Error('AI 返回的不是正常格式：' + raw.slice(0, 120)); }
    if (json.error) throw new Error('AI 报错：' + (json.error.message || JSON.stringify(json.error)).slice(0, 160) + '。可能这个模型不能看图');
    const c = json.choices?.[0]?.message?.content ?? json.content?.[0]?.text ?? '';
    return String(Array.isArray(c) ? c.map(x => x.text || '').join('') : c);
}

const normPairs = arr => (Array.isArray(arr) ? arr : []).map(x => typeof x === 'string' ? { en: x, zh: '' } : { en: String(x.en || '').trim(), zh: String(x.zh || '').trim() }).filter(x => x.en && !hasChinese(x.en));

/** 看图提取衣服 */
async function outfitFromImage(imageDataUrl) {
    const sys = `你看图，把画面里主要人物穿的衣服写成 NovelAI 标签。只写衣服、鞋、配饰、发饰，不写长相、动作、背景、画风。从上到下写全，颜色、材质、款式写清楚。
${PAIRS}
只输出 JSON：{"name": "这套衣服的中文名，6 个字以内", "tags": [...]}`;
    const j = pickJson(await askVision(sys, '提取这张图里的衣服。', imageDataUrl, { maxTokens: 700 }));
    return { name: String(j.name || '').slice(0, 12), tags: normPairs(j.tags) };
}
/** 看图提取长相 */
async function lookFromImage(imageDataUrl) {
    const sys = `你看图，把画面里主要人物不会变的长相写成 NovelAI 标签：先写 1boy 或 1girl，再写年龄感、发型发色、眼睛颜色和形状、脸部特征、身材、肤色、明显的痣疤纹身、动物耳尾等。不写衣服、动作、表情、背景、画风。
${PAIRS}
只输出 JSON：{"appearance": [...]}`;
    const j = pickJson(await askVision(sys, '提取这张图里人物的长相。', imageDataUrl, { maxTokens: 700 }));
    return normPairs(j.appearance);
}

/** 穿搭管理器里的一段服装描述（可带单品描述）→ 标签，配饰标 acc */
async function outfitFromText(name, desc, accDescs = []) {
    const sys = `把下面这套衣服的文字描述改写成 NovelAI 标签。只写衣服、鞋袜、配饰、发饰，不写长相、动作、表情、背景、画风；描述里没写的不要编。颜色、材质、款式能写就写进标签。
每个标签写成 {"en": "英文 Danbooru 标签", "zh": "简短中文意思", "acc": 是不是配饰}。眼镜、首饰、帽子、发饰、包、手套、围巾、手表、面具这类 acc 写 true，其余写 false。只用常见的 Danbooru 标签。
只输出 JSON：{"tags": [...]}`;
    const user = `穿搭名：${name || '（没写）'}\n描述：${String(desc || '').slice(0, 3000)}${accDescs.length ? '\n单品：\n' + accDescs.map(a => '- ' + String(a).slice(0, 600)).join('\n') : ''}`;
    const j = pickJson(await askLLM(sys, user, { maxTokens: 900 }));
    return (Array.isArray(j.tags) ? j.tags : []).map(x => ({ en: String(x?.en || '').trim(), zh: String(x?.zh || '').trim(), ...(x?.acc === true ? { acc: true } : x?.acc === false ? { acc: false } : {}) })).filter(x => x.en && !hasChinese(x.en));
}

async function translatePairLabels(enList) {
    const list = [...new Set((Array.isArray(enList) ? enList : []).map(x => String(x || '').trim()).filter(x => x && !hasChinese(x)))];
    if (!list.length) return {};
    const j = pickJson(await askLLM(
        '把下面 Danbooru 英文标签逐个翻译成简短自然的简体中文。只输出 JSON 对象：{"英文原标签": "中文"}。',
        list.join('\n'),
        { maxTokens: Math.min(3000, 300 + list.length * 40) }
    ));
    const out = {};
    for (const [k, v] of Object.entries(j || {})) {
        const zh = String(v || '').trim();
        if (k && zh) out[k.trim().toLowerCase()] = zh;
    }
    return out;
}

async function identifyCanon(name, aliases = '', desc = '') {
    const sys = '判断角色是否为动漫/游戏/轻小说等知名原作同人角色。若是，给出 Danbooru 上常用的英文角色名标签（如 hatsune miku, vocaloid）；若不是原创/冷门不确定则 canon 留空。只输出 JSON：{"canon": "", "reason": ""}。';
    const user = `角色名：${name}\n别名：${aliases || '无'}\n设定：${String(desc || '').slice(0, 3000)}`;
    const j = pickJson(await askLLM(sys, user, { maxTokens: 400 }));
    return { canon: String(j?.canon || '').trim(), reason: String(j?.reason || '').trim() };
}

async function extractCastFromText(cardName, label, text, fromEnd = false) {
    const src = String(text || '').trim();
    if (!src) return { people: [] };
    const sys = `你从设定或剧情中提取出场人物的固定外貌、当前衣服与别名。
${PAIRS}
如果某位角色是知名动漫/游戏原作同人角色，在 canon 字段填写 Danbooru 角色名标签（否则留空）。
如果设定里明确描写了成年角色的私密身体特征，放进 nsfw 数组（未成年或未提及则留空数组）。
只输出 JSON：{"people":[{"name":"名字","aliases":[],"canon":"","appearance":[...],"outfit":[...],"nsfw":[...]}]}。`;
    const normPairs = arr => (Array.isArray(arr) ? arr : [])
        .map(x => typeof x === 'string' ? { en: x.trim(), zh: '' } : { en: String(x?.en || '').trim(), zh: String(x?.zh || '').trim() })
        .filter(x => x.en && !hasChinese(x.en));
    const normPeople = list => (Array.isArray(list) ? list : []).filter(p => p && typeof p === 'object' && String(p.name || '').trim()).map(p => ({
        name: String(p.name || '').trim(),
        aliases: (Array.isArray(p.aliases) ? p.aliases : []).map(x => String(x || '').trim()).filter(Boolean),
        canon: String(p.canon || '').trim(),
        appearance: normPairs(p.appearance),
        outfit: normPairs(p.outfit),
        nsfw: normPairs(p.nsfw),
    }));
    const slice = fromEnd ? src.slice(-24000) : src.slice(0, 24000);
    try {
        const j = pickJson(await askLLM(sys, `卡名：${cardName}\n${label}：\n${slice}`, { maxTokens: 4000 }));
        return { people: mergeExtractedPeople(normPeople(j?.people || j?.characters)) };
    } catch (e) {
        if (!isContentBlockError(e)) throw e;
        // 内容拦截时：去掉 NSFW 身体要求，分段读取并合并
        const sysSafe = sys.replace(/如果设定里明确描写了成年角色的私密身体特征[^\n]*/, 'nsfw 一律写 []。');
        const chunks = [];
        const body = fromEnd ? src.slice(-48000) : src.slice(0, 48000);
        for (let i = 0; i < body.length; i += 5500) chunks.push(body.slice(i, i + 5500));
        const selected = (fromEnd ? chunks.slice(-8) : chunks.slice(0, 8));
        const collected = [];
        let okCount = 0, blockedCount = 0;
        for (const ch of selected) {
            try {
                const j = pickJson(await askLLM(sysSafe, `卡名：${cardName}\n${label}（片段）：\n${ch}`, { maxTokens: 2500 }));
                collected.push(...normPeople(j?.people || j?.characters).map(p => ({ ...p, nsfw: [] })));
                okCount++;
            } catch (err) {
                if (isContentBlockError(err)) blockedCount++;
                else throw err;
            }
        }
        if (!okCount) throw new Error(`分段读取 ${selected.length} 段均被模型内容限制拦截，请更换模型或精简世界书条目`);
        if (blockedCount) toastr.warning(`分段读取完成：${okCount} 段成功，${blockedCount} 段被拦截（仅提取普通外貌）`, '角色', { timeOut: 6000 });
        return { people: mergeExtractedPeople(collected) };
    }
}

const recentSampleChars = [];
async function rollSamplePrompt(templateId) {
    return rollDanbooruSample({
        templateId,
        askLLM,
        pickJson,
        fetchImpl: (...args) => fetch(...args),
        recentChars: recentSampleChars,
    });
}
return { hasChinese, apiProfiles, activeApiId, currentApi, askLLM, translateToTags, pickJson, extractAppearance, textToPairs, sceneFromChat, listModels, designOutfit, outfitFromStory, designOutfitsFromChat, askVision, outfitFromImage, lookFromImage, outfitFromText, translatePairLabels, identifyCanon, extractCastFromText, rollSamplePrompt };
})();

// 角色外观库：标记里的 $名字$ 展开。
// 纯函数，不碰 DOM，也不发请求；构建时由 tools/apply-char-lib.mjs 去掉 export 后内联进 runtime.js。
// 设计说明见 README「角色外观库」一节：
// - 只展开 `$…$`，原文与消息里的标记保持不变，展开结果只用于发给 NovelAI 的提示词。
// - 名字与别名按「本聊天出场角色优先，其次所有已保存角色」匹配，trim + 忽略大小写。
// - 匹配不到时去掉 $ 保留原文，并写一行调试日志，不弹提示。

/** 名字 / 别名的分隔符：| 或中英文逗号、顿号、分号、换行。 */
const CHAR_ALIAS_SPLIT = /[|,，、;；\n]+/;

/** 把 aliases 字段（数组或 "a|b" / "a,b" 字符串）整理成去重后的名字数组。 */
function splitAliases(value) {
    const raw = Array.isArray(value) ? value : String(value ?? '').split(CHAR_ALIAS_SPLIT);
    const out = [];
    for (const item of raw) {
        const name = String(item ?? '').trim();
        if (name && !out.includes(name)) out.push(name);
    }
    return out;
}

/** 原地补齐 aliases 与 nl（旧数据没有这些字段时补空值），返回同一个对象，方便直接存回。 */
function ensureAliases(character) {
    if (!character || typeof character !== 'object') return character;
    const name = String(character.name ?? '').trim();
    const aliases = splitAliases(character.aliases).filter(alias => alias !== name);
    character.aliases = aliases;
    character.nl = typeof character.nl === 'string' ? character.nl.trim() : '';
    return character;
}

/** 名字 + 别名，去重、去空，第一个永远是正名。 */
function characterNames(character) {
    const name = String(character?.name ?? '').trim();
    const list = [name, ...splitAliases(character?.aliases)];
    const out = [];
    for (const item of list) {
        const value = String(item ?? '').trim();
        if (value && !out.includes(value)) out.push(value);
    }
    return out;
}

/** 别名输入框里显示的内容：用 | 连起来（正名重复出现时剔除）。 */
function charAliasText(character) {
    const name = String(character?.name ?? '').trim();
    return splitAliases(character?.aliases).filter(alias => alias !== name).join('|');
}

function normName(value) {
    return String(value ?? '').trim().toLowerCase();
}

/** appearance / outfit.tags 这类 [{en,zh}] 列表 → 逗号分隔的英文标签串。 */
function tagText(list) {
    return (Array.isArray(list) ? list : [])
        .map(item => String(item?.en ?? item ?? '').trim())
        .filter(Boolean)
        .join(', ');
}

function currentOutfitOf(character) {
    const list = Array.isArray(character?.outfits) ? character.outfits : [];
    return list.find(outfit => outfit?.id === character?.outfitId) || list[0] || null;
}

/** 这个角色固定会发的标签：外貌 + 固定衣服（outfitMode === 'fixed' 时）。 */
function fixedTagsOf(character) {
    const parts = [tagText(character?.appearance)];
    if (character?.outfitMode === 'fixed') parts.push(tagText(currentOutfitOf(character)?.tags));
    return parts.filter(Boolean).join(', ');
}

/**
 * 名字 → 角色。顺序即优先级：先本聊天库（按楼层派生出来的那一份），
 * 再本聊天 on 着的全局角色，最后其余全局角色；同一个名字/别名只保留最先出现的那个。
 */
function buildCharacterIndex(cast = [], characters = [], chatEntries = []) {
    const index = new Map();
    const add = character => {
        if (!character) return;
        for (const name of characterNames(character)) {
            const key = normName(name);
            if (key && !index.has(key)) index.set(key, character);
        }
    };
    (Array.isArray(chatEntries) ? chatEntries : []).forEach(add);
    (Array.isArray(cast) ? cast : []).forEach(item => {
        if (item && item.on && item.char) add(item.char);
    });
    (Array.isArray(characters) ? characters : []).forEach(add);
    return index;
}

/**
 * 展开一段提示词里的 `$名字$`。
 * options.chatEntries 本聊天库在该楼层的派生结果（优先）
 * options.cast      当前聊天的 [{ key, char, on, group }]
 * options.characters 所有已保存角色
 * options.enabled   false 时原样返回（对应设置里的开关）
 * options.log       匹配不到时的调试日志回调
 */
function expandCharacterRefs(text, { chatEntries = [], cast = [], characters = [], enabled = true, log = () => {} } = {}) {
    const source = String(text ?? '');
    if (!enabled || !source.includes('$')) return source;
    const index = buildCharacterIndex(cast, characters, chatEntries);
    return source.replace(/\$([^$\n]+)\$/g, (match, rawName) => {
        const inner = String(rawName ?? '').trim();
        if (!inner) return match;
        const character = index.get(normName(inner));
        if (!character) {
            log(`[智库] 标记里的 $${inner}$ 没有对应角色，按普通文本发送`);
            return inner;
        }
        // 角色存在但没写外貌时也退回原文，避免发出空片段。
        return fixedTagsOf(character) || inner;
    });
}

/**
 * 世界书宏 {{zhiku_characters}} 的内容：一行一个本聊天开着的角色。
 * 只给名字/别名与后缀标记（固定服装 / 全局锁定），不写「写 $名字$」——用法由世界书解释。
 */
function charactersMacroText(cast = [], { locked } = {}) {
    const rows = [];
    const seen = new Set();
    for (const item of Array.isArray(cast) ? cast : []) {
        if (!item || !item.on || !item.char) continue;
        const names = characterNames(item.char);
        const primary = names[0] || String(item.char?.name ?? '').trim();
        if (!primary || seen.has(primary)) continue;
        seen.add(primary);
        const aliases = names.slice(1);
        rows.push(`- ${primary}${aliases.length ? `（别名：${aliases.join('、')}）` : ''}${item.char.outfitMode === 'fixed' ? '[固定服装]' : ''}${locked && locked.has(primary) ? '[固定，不可改]' : ''}`);
    }
    return rows.join('\n');
}

// JSON 生图标记：image###{tag,nl,characters[],size}### 的解析与组装。
// 纯函数，不碰 DOM、不发请求；构建时由 tools/apply-char-lib.mjs 去掉 export 后内联进 runtime.js。
// 与 ST-BaiBai-Image 的协议相同，但实现是独立写的（不复制其代码）。
// 说明：JSON 解析失败或不是对象时返回 null，调用方继续走原来的纯文本标记路径。

const PUNCT_MAP = { '：': ':', '，': ',', '；': ';', '｛': '{', '｝': '}', '［': '[', '］': ']', '　': ' ' };
const SMART_QUOTE_RE = /[“”＂]/;

/** 剥离可选的 Markdown 代码围栏（如 ```json ... ```）。 */
function stripCodeFence(input) {
    const raw = String(input ?? '').trim();
    const m = /^```(?:json|JSON)?\s*\r?\n?([\s\S]*?)\r?\n?```$/.exec(raw);
    return m ? m[1].trim() : raw;
}

/** 只替换字符串外的全角标点，避免破坏 JSON 字符串内容。 */
function normalizeJsonText(input) {
    const source = String(input ?? '');
    let out = '';
    let inString = false;
    let escaped = false;
    for (const ch of source) {
        if (inString) {
            out += ch;
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') {
            inString = true;
            out += ch;
            continue;
        }
        out += PUNCT_MAP[ch] ?? ch;
    }
    return out;
}

/** 轻量 JSON 修复：处理字符串外的全角引号与对象/数组末尾多余逗号。 */
function repairJsonText(input) {
    const source = normalizeJsonText(stripCodeFence(input));
    let quoted = '';
    let closeQuote = '';
    let escaped = false;
    for (const ch of source) {
        if (closeQuote) {
            if (escaped) {
                quoted += ch;
                escaped = false;
            } else if (ch === '\\') {
                quoted += ch;
                escaped = true;
            } else if (ch === closeQuote || (closeQuote === '”' && ch === '"')) {
                quoted += '"';
                closeQuote = '';
            } else {
                quoted += ch;
            }
            continue;
        }
        if (ch === '"' || SMART_QUOTE_RE.test(ch)) {
            closeQuote = ch === '“' ? '”' : ch;
            quoted += '"';
            continue;
        }
        quoted += ch;
    }
    // 去除字符串外的尾逗号（如 ,} 或 ,]）
    let out = '';
    let inString = false;
    escaped = false;
    for (let i = 0; i < quoted.length; i += 1) {
        const ch = quoted[i];
        if (inString) {
            out += ch;
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') {
            inString = true;
            out += ch;
            continue;
        }
        if (ch === ',') {
            let j = i + 1;
            while (j < quoted.length && /\s/.test(quoted[j])) j += 1;
            if (quoted[j] === '}' || quoted[j] === ']') continue;
        }
        out += ch;
    }
    return out.trim();
}

function textOf(value) {
    return typeof value === 'string' ? value.trim() : '';
}

const CENTER_PRESETS = {
    left: { x: 0.25, y: 0.5 },
    right: { x: 0.75, y: 0.5 },
    center: { x: 0.5, y: 0.5 },
    middle: { x: 0.5, y: 0.5 },
    'top-left': { x: 0.25, y: 0.25 },
    top: { x: 0.5, y: 0.25 },
    'top-right': { x: 0.75, y: 0.25 },
    'bottom-left': { x: 0.25, y: 0.75 },
    bottom: { x: 0.5, y: 0.75 },
    'bottom-right': { x: 0.75, y: 0.75 },
    '左': { x: 0.25, y: 0.5 },
    '右': { x: 0.75, y: 0.5 },
    '中': { x: 0.5, y: 0.5 },
};

/** 解析可选的角色站位坐标（pos / center）：预设名、{x,y} 或 [x,y]，无效返回 null。 */
function parseCharacterCenter(raw) {
    if (raw == null) return null;
    if (typeof raw === 'string') {
        const key = raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
        const hit = CENTER_PRESETS[key];
        return hit ? { ...hit } : null;
    }
    let x, y;
    if (Array.isArray(raw) && raw.length >= 2) {
        x = Number(raw[0]);
        y = Number(raw[1]);
    } else if (typeof raw === 'object') {
        x = Number(raw.x);
        y = Number(raw.y);
    } else {
        return null;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
}

/** 把 JSON 对象整理成内部形状；没有可用内容时返回 null。 */
function normalizeMarkerPayload(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const tag = textOf(raw.tag);
    const nl = textOf(raw.nl);
    const sizeRaw = String(raw.size ?? '').trim().toLowerCase();
    const size = sizeRaw === 'portrait' || sizeRaw === 'landscape' ? sizeRaw : '';
    const characters = [];
    if (Array.isArray(raw.characters)) {
        for (const item of raw.characters) {
            if (!item || typeof item !== 'object') continue;
            const name = textOf(item.name);
            const charTag = textOf(item.tag);
            const charNl = textOf(item.nl);
            if (!name || (!charTag && !charNl)) continue;
            const entry = { name, tag: charTag, nl: charNl };
            const uc = textOf(item.uc ?? item.negative);
            if (uc) entry.uc = uc;
            const center = parseCharacterCenter(item.center ?? item.pos);
            if (center) entry.center = center;
            characters.push(entry);
        }
    }
    if (!tag && !nl && !characters.length) return null;
    return { tag, nl, characters, size };
}

/** 是不是结构化标记；不是就返回 null（调用方走纯文本）。 */
function parseMarkerJson(text) {
    const raw = stripCodeFence(text);
    if (!raw) return null;
    const normalized = normalizeJsonText(raw).trim();
    if (!normalized.startsWith('{') && !raw.startsWith('{')) return null;
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        try {
            data = JSON.parse(normalized);
        } catch {
            try {
                data = JSON.parse(repairJsonText(raw));
            } catch {
                return null;
            }
        }
    }
    return normalizeMarkerPayload(data);
}

function splitTagList(text) {
    return String(text ?? '')
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
}

function tagKey(token) {
    return String(token ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isIdentityTag(token) {
    return /\(.+\)/.test(token);
}

function isGenderTag(token) {
    return /^(girl|boy|1girl|1boy)$/i.test(String(token ?? '').trim());
}

/**
 * 把库里的固定标签插进角色 tag：保留 AI 写的开头身份 tag（含括号）与性别 tag，
 * 后面紧接库标签，再接其余 tag；大小写不敏感去重，保留先出现的。
 */
function injectLibraryTags(aiTag, libraryTags) {
    const ai = splitTagList(aiTag);
    const lib = splitTagList(libraryTags);
    let head = 0;
    while (head < ai.length && (isIdentityTag(ai[head]) || isGenderTag(ai[head]))) head += 1;
    const merged = [...ai.slice(0, head), ...lib, ...ai.slice(head)];
    const seen = new Set();
    const out = [];
    for (const token of merged) {
        const key = tagKey(token);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(token);
    }
    return out.join(', ');
}

/** 角色 caption 里的计数 tag 降级：1girl→girl、1boy→boy，多人计数直接删掉。 */
function convertCountTags(tag) {
    const out = [];
    const seen = new Set();
    for (const token of splitTagList(tag)) {
        const value = token.trim();
        const count = /^(\d+)\s*(girl|boy)s?$/i.exec(value);
        let next = value;
        if (count) {
            if (Number(count[1]) !== 1) continue;
            next = count[2].toLowerCase();
        } else if (/^(multiple|several|many)\s+(girls?|boys?|people|others|crowd)$/i.test(value)) {
            continue;
        }
        const key = next.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(next);
    }
    return out.join(', ');
}

/** 角色 caption：最终 tag + 库里的 nl + AI 写的 nl（空段跳过）。 */
function buildCharacterCaption(tag, ...nls) {
    const parts = [convertCountTags(tag), ...nls.map(value => String(value ?? '').trim()).filter(Boolean)].filter(Boolean);
    return parts.join(', ');
}

function buildMarkerBase(payload) {
    return [textOf(payload?.tag), textOf(payload?.nl)].filter(Boolean).join(', ');
}

const CLOSE_FRAMING_RE = /^(?:close-up|upper body|portrait|face)$/i;
const WIDE_FRAMING_RE = /^(?:full body|wide shot|medium shot|cowboy shot|lower body)$/i;
const LOWER_OUTFIT_RE = /\b(?:shoes?|boots?|sneakers?|sandals?|heels?|high heels?|loafers?|slippers?|barefoot|footwear|socks?|knee highs?|thighhighs?|stockings?|pantyhose|tights|leggings|garter(?: straps?)?|skirts?|miniskirts?|pants|jeans|shorts|trousers|panties|underwear|anklets?|legwear)\b/i;
const NSFW_PROMPT_RE = /(?:^|[\s,;|(])(?:nsfw|explicit|r18|r-18|rating:explicit|nude|completely nude|naked|topless|bottomless|nipples|pussy|penis|uncensored|sex|vaginal|anal|fellatio|paizuri|cum|creampie|pubic hair|areolae|genitals)(?=$|[\s,;|)])/i;
const NUDE_PROMPT_RE = /(?:^|[\s,;|(])(?:nude|completely nude|naked|topless|bottomless|no clothes|undressed|unclothed)(?=$|[\s,;|)])/i;

/** 判断提示词或描述是否属于 NSFW 画面（独立词匹配，不误伤 sfw）。 */
function isNsfwPrompt(text) {
    return NSFW_PROMPT_RE.test(String(text ?? ''));
}

/** 判断提示词或描述是否要求裸体 / 无衣（用于跳过角色库固定衣服）。 */
function isNudePrompt(text) {
    return NUDE_PROMPT_RE.test(String(text ?? ''));
}

/** 景别是否为特写 / 半身（不含全身/中景/远景）：用于过滤框外下半身/鞋袜固定服装。 */
function isCloseFraming(baseTag) {
    const tokens = splitTagList(baseTag);
    if (!tokens.length) return false;
    if (tokens.some(t => WIDE_FRAMING_RE.test(t))) return false;
    return tokens.some(t => CLOSE_FRAMING_RE.test(t));
}

/** 景别冲突例外：特写/半身时从库里的固定服装中移除鞋、袜、裤袜、裙、裤等框外部位。 */
function filterOutfitForFraming(outfitTags, baseTag) {
    if (!outfitTags || !isCloseFraming(baseTag)) return String(outfitTags ?? '').trim();
    return splitTagList(outfitTags)
        .filter(token => !LOWER_OUTFIT_RE.test(token))
        .join(', ');
}

function mergeUniqueTags(...parts) {
    const seen = new Set();
    const out = [];
    for (const part of parts) {
        for (const token of splitTagList(part)) {
            const key = tagKey(token);
            if (!key || seen.has(key)) continue;
            seen.add(key);
            out.push(token);
        }
    }
    return out.join(', ');
}

/**
 * 组装一条结构化标记：base + 每个角色（可查询库）的最终 caption、uc、center。
 * options.lookup(name) → { tags, appearanceTags?, outfitTags?, nl, uc?, charRef } | null
 * options.expand(text) → 展开 $名字$
 */
function buildMarkerPlan(payload, { lookup = () => null, expand = value => value } = {}) {
    const base = expand(buildMarkerBase(payload));
    const baseTag = textOf(payload?.tag);
    const characters = [];
    const charRefs = [];
    const baseIsNsfw = isNsfwPrompt(base);
    const baseIsNude = isNudePrompt(base);
    for (const entry of payload?.characters || []) {
        const info = lookup(entry.name);
        let tag = expand(entry.tag || '');
        const charContext = [tag, expand(entry.nl || '')].filter(Boolean).join(', ');
        const charIsNsfw = baseIsNsfw || isNsfwPrompt(charContext);
        const charIsNude = baseIsNude || isNudePrompt(charContext);
        let libraryTags = '';
        if (info) {
            const nsfwBody = charIsNsfw && info.nsfwBody ? expand(info.nsfwBody) : '';
            if (info.appearanceTags !== undefined || info.outfitTags !== undefined) {
                const app = info.appearanceTags ? expand(info.appearanceTags) : '';
                const outfit = !charIsNude && info.outfitTags ? filterOutfitForFraming(expand(info.outfitTags), baseTag) : '';
                libraryTags = [app, nsfwBody, outfit].filter(Boolean).join(', ');
            } else if (info.tags) {
                libraryTags = [expand(info.tags), nsfwBody].filter(Boolean).join(', ');
            } else if (nsfwBody) {
                libraryTags = nsfwBody;
            }
        }
        if (libraryTags) tag = injectLibraryTags(tag, libraryTags);
        const caption = buildCharacterCaption(tag, info?.nl || '', expand(entry.nl || ''));
        const uc = mergeUniqueTags(info?.uc ? expand(info.uc) : '', entry.uc ? expand(entry.uc) : '');
        const charObj = { name: entry.name, tag, caption, uc, charRef: info?.charRef || '' };
        if (entry.center) charObj.center = entry.center;
        characters.push(charObj);
        if (info?.charRef) charRefs.push(info.charRef);
    }
    const captions = characters.map(item => item.caption).filter(Boolean);
    return {
        base,
        characters,
        charRefs: [...new Set(charRefs)],
        size: payload?.size || '',
        recordPrompt: [base, ...captions].filter(Boolean).join('\n'),
    };
}

/** 按 size 决定是否交换宽高；不需要交换时返回 {}。 */
function swapSizeForOrientation(size, width, height) {
    const w = Number(width);
    const h = Number(height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return {};
    if (size === 'portrait' && w > h) return { width: h, height: w };
    if (size === 'landscape' && h > w) return { width: h, height: w };
    return {};
}

/** v3 不支持分角色：把 caption 直接接回 base。 */
function appendCaptionsToBase(base, captions) {
    return [base, ...(Array.isArray(captions) ? captions : [])].filter(Boolean).join(', ');
}

// 角色外观库：<人物> / <外貌变化> 块 → 按楼重放的角色档案。
// 纯函数，不碰 DOM、不发请求；构建时由 tools/apply-char-lib.mjs 去掉 export 后内联进 runtime.js。
// 设计（与 README「角色外观库」一节一致）：
// - 全局库 = piaoce_data.json 的 characters，AI 只读；本聊天库 = chatMetadata[CHAT_META_KEY]。
// - 回复里的块不直接写库，而是写成该消息的 ops（msg.extra[CHAR_OPS_KEY]），按楼层重放。
// - 状态(N) = 本聊天基线 + 第 0..N 楼（含本楼）的 ops；swipe 不匹配的 ops 忽略。

const CHAT_META_KEY = 'zhiku_chat_chars';
const CHAR_OPS_KEY = 'zhikuCharOps';
const CHAR_BLOCK_TYPES = ['人物', '外貌变化'];

/** 用于正则里匹配两种块（兼容全角尖括号与全角斜杠，不含 $ 与反斜杠问题）。 */
const CHAR_BLOCK_PATTERN_SOURCE = '[<＜](?:人物|外貌变化)[>＞][\\s\\S]*?[<＜][/／](?:人物|外貌变化)[>＞]';

/** 全角标点与全角尖括号 → 半角，便于解析。 */
function normalizeBlockText(text) {
    return String(text ?? '')
        .replace(/＜/g, '<')
        .replace(/＞/g, '>')
        .replace(/／/g, '/')
        .replace(/：/g, ':')
        .replace(/，/g, ',')
        .replace(/；/g, ';');
}

function splitAliasList(value) {
    const raw = Array.isArray(value) ? value : String(value ?? '').split(/[|,，、;；\n]+/);
    const out = [];
    for (const item of raw) {
        const name = String(item ?? '').trim();
        if (name && !out.includes(name)) out.push(name);
    }
    return out;
}

/** "tag, tag（中文）, tag" → [{en, zh}]；没写中文的 zh 为空。全角逗号/分号也认。 */
function pairsFromTags(text) {
    return String(text ?? '')
        .replace(/，/g, ',')
        .replace(/；/g, ';')
        .split(/[,、;]+/)
        .map(item => item.trim())
        .filter(Boolean)
        .map(item => {
            const match = /^(.+?)[（(]([^（）()]*)[)）]$/.exec(item);
            return match ? { en: match[1].trim(), zh: match[2].trim() } : { en: item, zh: '' };
        })
        .filter(pair => pair.en);
}

function tagsText(list) {
    return (Array.isArray(list) ? list : [])
        .map(item => String(item?.en ?? item ?? '').trim())
        .filter(Boolean)
        .join(', ');
}

function clonePairs(list) {
    return (Array.isArray(list) ? list : []).map(item => ({ en: String(item?.en ?? '').trim(), zh: String(item?.zh ?? '').trim() })).filter(item => item.en);
}

function parseBlockFields(body) {
    const fields = {};
    for (const rawLine of normalizeBlockText(body).split(/\r?\n/)) {
        const line = rawLine.trim().replace(/^[-*+]\s*/, '');
        const cut = line.indexOf(':');
        if (cut <= 0) continue;
        const key = line.slice(0, cut).trim();
        const value = line.slice(cut + 1).trim();
        if (!key || !value) continue;
        fields[key] = fields[key] === undefined ? value : `${fields[key]}, ${value}`;
    }
    return fields;
}

/** 从回复里解析出两种块，顺序与出现位置保留。 */
function parseCharacterBlocks(text) {
    const source = normalizeBlockText(text);
    const out = [];
    const regex = /<(人物|外貌变化)>([\s\S]*?)<\/\1>/g;
    let match;
    while ((match = regex.exec(source)) !== null) {
        out.push({
            type: match[1] === '人物' ? 'person' : 'change',
            fields: parseBlockFields(match[2]),
            raw: match[0],
            index: match.index,
        });
    }
    return out;
}

function nowOf(value) {
    return Number.isFinite(value) ? value : Date.now();
}

/**
 * 把回复文本转成 ops。
 * options.locked  只在全局库里的名字（AI 只读）
 * options.known   已经建过档的本聊天角色名（第 0..N-1 楼的状态）
 * options.at      时间戳（测试可固定）
 * 返回 { ops, logs }：logs 是需要写调试日志的忽略原因。
 */
function buildCharOps(text, { locked = new Set(), known = new Set(), at = Date.now() } = {}) {
    const ops = [];
    const logs = [];
    const createdHere = new Set();
    const stamp = nowOf(at);
    for (const block of parseCharacterBlocks(text)) {
        const f = block.fields;
        const name = String(f['名字'] ?? '').trim();
        if (!name) {
            logs.push('有块没写「名字」，忽略');
            continue;
        }
        if (locked.has(name)) {
            logs.push(`${name} 在全局库里（固定），忽略 <${block.type === 'person' ? '人物' : '外貌变化'}>`);
            continue;
        }
        if (block.type === 'person') {
            if (known.has(name) || createdHere.has(name)) {
                logs.push(`${name} 已建档，忽略 <人物>`);
                continue;
            }
            createdHere.add(name);
            const outfit = pairsFromTags(f['衣服']);
            ops.push({
                kind: 'new',
                name,
                aliases: splitAliasList(f['别名']),
                appearance: pairsFromTags(f['外貌']),
                nl: String(f['描述'] ?? '').trim(),
                outfitMode: outfit.length ? 'fixed' : 'story',
                outfit,
                reason: String(f['原因'] ?? '').trim() || '首次出场',
                pos: block.index,
                at: stamp,
            });
            continue;
        }
        if (!known.has(name) && !createdHere.has(name)) {
            logs.push(`${name} 没有档案，忽略 <外貌变化>`);
            continue;
        }
        const add = pairsFromTags(f['加']);
        const remove = pairsFromTags(f['去']);
        const full = pairsFromTags(f['外貌']);
        const nl = f['描述'] === undefined ? undefined : String(f['描述']).trim();
        let outfit;
        if (f['衣服'] !== undefined) {
            outfit = /^(跟剧情|剧情|story)$/i.test(String(f['衣服']).trim()) ? 'story' : pairsFromTags(f['衣服']);
        }
        if (!add.length && !remove.length && !full.length && outfit === undefined && nl === undefined) {
            logs.push(`${name} 的变化块没有内容，忽略`);
            continue;
        }
        ops.push({
            kind: 'set',
            name,
            add,
            remove,
            appearance: full.length ? full : undefined,
            nl,
            outfit,
            reason: String(f['原因'] ?? '').trim(),
            pos: block.index,
            at: stamp,
        });
    }
    return { ops, logs };
}

/** 设置开关关掉时，不解析也不写 ops。 */
function buildCharOpsIfEnabled(text, options = {}) {
    if (options.enabled === false) return { ops: [], logs: [] };
    return buildCharOps(text, options);
}

function outfitIdFor(floor, name) {
    return `o_${floor}_${String(name).replace(/[^\w\u4e00-\u9fa5]+/g, '_')}`;
}

const HISTORY_CAP = 50;

function entrySnapshot(entry) {
    const outfit = (entry.outfits || []).find(o => o.id === entry.outfitId) || (entry.outfits || [])[0] || null;
    return {
        appearance: tagsText(entry.appearance),
        outfitMode: entry.outfitMode === 'fixed' ? 'fixed' : 'story',
        outfit: tagsText(outfit?.tags),
        nl: String(entry.nl ?? '').trim(),
    };
}

function outfitText(snapshot) {
    return snapshot.outfitMode === 'fixed' ? `固定：${snapshot.outfit || ''}` : '跟剧情';
}

function pushHistory(entry, record) {
    entry.history.push(record);
    if (entry.history.length > HISTORY_CAP) entry.history.splice(0, entry.history.length - HISTORY_CAP);
}

/** 一条 op 引起的字段级历史（new / appearance / outfit / nl）。 */
function historyRecordsForOp(floor, op, before, after) {
    const at = nowOf(op.at);
    const reason = String(op.reason || '');
    if (!before) return [{ field: 'new', from: '', to: after.appearance || '', reason, floor, at }];
    const out = [];
    if (before.appearance !== after.appearance) out.push({ field: 'appearance', from: before.appearance, to: after.appearance, reason, floor, at });
    if (before.outfit !== after.outfit || before.outfitMode !== after.outfitMode) out.push({ field: 'outfit', from: outfitText(before), to: outfitText(after), reason, floor, at });
    if (before.nl !== after.nl) out.push({ field: 'nl', from: before.nl, to: after.nl, reason, floor, at });
    return out;
}

function cloneEntry(entry) {
    return {
        ...entry,
        aliases: Array.isArray(entry.aliases) ? [...entry.aliases] : [],
        nl: String(entry.nl ?? ''),
        appearance: clonePairs(entry.appearance),
        outfits: (Array.isArray(entry.outfits) ? entry.outfits : []).map(o => ({ id: o.id, name: o.name || '', tags: clonePairs(o.tags) })),
        history: Array.isArray(entry.history) ? entry.history.slice(-HISTORY_CAP).map(h => ({ ...h })) : [],
    };
}

/** 把 ops 应用到一份档案数组，返回新数组（不修改入参）。pos 给定时，只应用位置在它之前的 <外貌变化>。 */
function applyCharOps(entries, ops, floor, { locked, pos } = {}) {
    let out = (Array.isArray(entries) ? entries : []).map(cloneEntry);
    for (const op of Array.isArray(ops) ? ops : []) {
        if (!op || !op.name) continue;
        if (locked && locked.has(op.name)) continue;
        if (op.kind === 'set' && Number.isFinite(op.pos) && pos !== undefined && pos !== null && !(pos > op.pos)) continue;
        if (op.kind === 'new') {
            if (out.some(entry => entry.name === op.name)) continue;
            const outfitTags = clonePairs(op.outfit);
            const id = outfitIdFor(floor, op.name);
            const entry = {
                name: op.name,
                aliases: splitAliasList(op.aliases),
                appearance: clonePairs(op.appearance),
                nl: String(op.nl ?? '').trim(),
                outfitMode: op.outfitMode === 'fixed' && outfitTags.length ? 'fixed' : 'story',
                outfitModeExplicit: op.outfitMode === 'fixed' && !!outfitTags.length,
                outfits: outfitTags.length ? [{ id, name: '固定着装', tags: outfitTags }] : [],
                outfitId: outfitTags.length ? id : '',
                source: 'ai',
                history: [],
            };
            for (const record of historyRecordsForOp(floor, op, null, entrySnapshot(entry))) pushHistory(entry, record);
            out.push(entry);
            continue;
        }
        const entry = out.find(item => item.name === op.name);
        if (!entry) continue;
        const before = entrySnapshot(entry);
        if (Array.isArray(op.appearance) && op.appearance.length) entry.appearance = clonePairs(op.appearance);
        if (Array.isArray(op.remove) && op.remove.length) {
            const drop = new Set(op.remove.map(tag => String(tag.en || '').trim().toLowerCase()).filter(Boolean));
            entry.appearance = entry.appearance.filter(tag => !drop.has(tag.en.toLowerCase()));
        }
        if (Array.isArray(op.add) && op.add.length) {
            for (const tag of op.add) {
                const key = String(tag.en || '').trim().toLowerCase();
                if (key && !entry.appearance.some(item => item.en.toLowerCase() === key)) entry.appearance.push({ ...tag });
            }
        }
        if (op.nl !== undefined) entry.nl = String(op.nl).trim();
        if (op.outfit !== undefined) {
            if (op.outfit === 'story') {
                entry.outfitMode = 'story';
            } else {
                const id = outfitIdFor(floor, entry.name);
                entry.outfits = [{ id, name: '固定着装', tags: clonePairs(op.outfit) }];
                entry.outfitId = id;
                entry.outfitMode = 'fixed';
            }
            entry.outfitModeExplicit = true;
        }
        entry.source = 'ai';
        for (const record of historyRecordsForOp(floor, op, before, entrySnapshot(entry))) pushHistory(entry, record);
    }
    return out;
}

function messageOps(message) {
    const raw = message?.extra?.[CHAR_OPS_KEY];
    if (!raw || raw.v !== 1 || !Array.isArray(raw.ops)) return null;
    return { v: 1, swipe: Number.isInteger(raw.swipe) ? raw.swipe : 0, ops: raw.ops };
}

function messageOpsPayload(ops, swipe) {
    const list = Array.isArray(ops) ? ops : [];
    return list.length ? { v: 1, swipe: Number.isInteger(swipe) ? swipe : 0, ops: list } : undefined;
}

/** 忽略 at 的比较，避免每次渲染都重写消息。 */
function sameCharOps(a, b) {
    const strip = list => JSON.stringify((Array.isArray(list) ? list : []).map(op => {
        const { at, ...rest } = op || {};
        return rest;
    }));
    return strip(a) === strip(b);
}

function activeSwipe(message) {
    return Number.isInteger(message?.swipe_id) ? message.swipe_id : 0;
}

/**
 * 按楼层重放：stateAt(floor) = 基线 + 第 0..floor 楼（含）里 swipe 匹配的 ops。
 * 返回的对象里 stateAt 返回的是内部数组，调用方只读，不要原地改。
 */
function deriveTimeline(baseEntries, chat, { locked } = {}) {
    const base = (Array.isArray(baseEntries) ? baseEntries : []).map(cloneEntry);
    const states = [];
    const partial = new Map();
    let current = base;
    for (let floor = 0; floor < (Array.isArray(chat) ? chat.length : 0); floor += 1) {
        const message = chat[floor];
        const delta = messageOps(message);
        if (!delta || delta.swipe !== activeSwipe(message)) {
            states.push(current);
            continue;
        }
        current = applyCharOps(current, delta.ops, floor, { locked });
        states.push(current);
    }
    return {
        base: base.map(cloneEntry),
        /** pos 给定时 = 该楼里「开始位置在 pos 之前」的状态（只应用 pos 之前的 <外貌变化>）。 */
        stateAt(floor, pos) {
            const n = Number(floor);
            if (!Number.isFinite(n) || n < 0) return base.map(cloneEntry);
            const previous = n === 0 ? base : (states[n - 1] || base);
            const delta = chat[n] ? messageOps(chat[n]) : null;
            const whole = states[n] || (states.length ? states[states.length - 1] : base);
            if (!delta || delta.swipe !== activeSwipe(chat[n]) || pos === undefined || pos === null) return whole;
            const key = `${n}:${pos}`;
            if (partial.has(key)) return partial.get(key);
            const filtered = delta.ops.filter(op => op.kind === 'new' || !Number.isFinite(op.pos) || pos > op.pos);
            const out = applyCharOps(previous, filtered, n, { locked });
            partial.set(key, out);
            return out;
        },
        latest() {
            return states.length ? states[states.length - 1] : base.map(cloneEntry);
        },
    };
}

/** 把某名字在历史楼层里的 ops 清掉（手动改档后不让重放覆盖）。返回改动处数。 */
function stripOpsForName(chat, name) {
    const target = String(name ?? '').trim();
    if (!target) return 0;
    let changed = 0;
    for (const message of Array.isArray(chat) ? chat : []) {
        const holders = [message, ...(Array.isArray(message?.swipe_info) ? message.swipe_info : [])];
        for (const holder of holders) {
            const raw = holder?.extra?.[CHAR_OPS_KEY];
            if (!raw || !Array.isArray(raw.ops)) continue;
            const next = raw.ops.filter(op => op?.name !== target);
            if (next.length === raw.ops.length) continue;
            if (next.length) holder.extra[CHAR_OPS_KEY] = { v: 1, swipe: Number.isInteger(raw.swipe) ? raw.swipe : 0, ops: next };
            else delete holder.extra[CHAR_OPS_KEY];
            changed += 1;
        }
    }
    return changed;
}

/** 全局库里、且本聊天基线没有同名的角色 = 锁定（AI 只读）。 */
function lockedCharNames(characters, baseEntries) {
    const base = new Set((Array.isArray(baseEntries) ? baseEntries : []).map(entry => entry.name));
    const locked = new Set();
    for (const character of Object.values(characters || {})) {
        const name = String(character?.name ?? '').trim();
        if (name && !base.has(name)) locked.add(name);
    }
    return locked;
}

function normalizeOutfits(list) {
    return (Array.isArray(list) ? list : []).map(outfit => ({
        id: String(outfit?.id ?? ''),
        name: String(outfit?.name ?? ''),
        tags: clonePairs(outfit?.tags),
    })).filter(outfit => outfit.id);
}

function normalizeHistory(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw.slice(-HISTORY_CAP)) {
        if (!item || typeof item !== 'object') continue;
        if (item.before || item.after) {
            // 旧格式：{ floor, reason, at, before:{appearance,outfit,...}, after:{...} }
            const before = item.before?.appearance || '';
            const after = item.after?.appearance || '';
            out.push({ field: item.before ? 'appearance' : 'new', from: before, to: after, reason: String(item.reason || ''), floor: Number.isInteger(item.floor) ? item.floor : -1, at: Number.isFinite(item.at) ? item.at : 0 });
            continue;
        }
        out.push({
            field: String(item.field || 'appearance'),
            from: String(item.from ?? ''),
            to: String(item.to ?? ''),
            reason: String(item.reason || ''),
            floor: Number.isInteger(item.floor) ? item.floor : -1,
            at: Number.isFinite(item.at) ? item.at : 0,
        });
    }
    return out.slice(-HISTORY_CAP);
}

function normalizeChatEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name ?? '').trim();
    if (!name) return null;
    const outfits = normalizeOutfits(raw.outfits);
    const outfitId = outfits.some(o => o.id === raw.outfitId) ? raw.outfitId : (outfits[0]?.id || '');
    const outfitMode = raw.outfitMode === 'fixed' && outfits.length ? 'fixed' : 'story';
    return {
        name,
        aliases: splitAliasList(raw.aliases).filter(alias => alias !== name),
        appearance: clonePairs(raw.appearance),
        nl: typeof raw.nl === 'string' ? raw.nl.trim() : '',
        outfitMode,
        outfitModeExplicit: raw.outfitModeExplicit === true || outfitMode === 'fixed',
        outfits,
        outfitId,
        negative: typeof raw.negative === 'string' ? raw.negative.trim() : '',
        nsfwBody: typeof raw.nsfwBody === 'string' ? raw.nsfwBody.trim() : '',
        canonOn: !!raw.canonOn,
        canonTag: typeof raw.canonTag === 'string' ? raw.canonTag.trim() : '',
        canonKeepLook: !!raw.canonKeepLook,
        source: raw.source === 'ai' ? 'ai' : 'manual',
        history: normalizeHistory(raw.history),
    };
}

function normalizeChatStore(raw) {
    const entries = Array.isArray(raw?.entries) ? raw.entries : [];
    const out = [];
    for (const item of entries) {
        const entry = normalizeChatEntry(item);
        if (entry && !out.some(e => e.name === entry.name)) out.push(entry);
    }
    return out;
}

function chatStorePayload(entries) {
    return { v: 1, entries: (Array.isArray(entries) ? entries : []).map(cloneEntry) };
}

/** 从全局角色复制一份聊天库条目（「复制到本聊天」）。 */
function entryFromGlobal(character) {
    return normalizeChatEntry({
        name: character?.name,
        aliases: character?.aliases,
        appearance: character?.appearance,
        nl: character?.nl,
        outfitMode: character?.outfitMode,
        outfits: character?.outfits,
        outfitId: character?.outfitId,
        negative: character?.negative,
        nsfwBody: character?.nsfwBody,
        canonOn: character?.canonOn,
        canonTag: character?.canonTag,
        canonKeepLook: character?.canonKeepLook,
        source: 'manual',
        history: [],
    });
}

/** 聊天库条目 → 全局角色（「提升为全局」）。 */
function globalFromChatEntry(entry) {
    const normalized = normalizeChatEntry(entry);
    if (!normalized) return null;
    return {
        name: normalized.name,
        aliases: normalized.aliases,
        appearance: normalized.appearance,
        nl: normalized.nl,
        outfitMode: normalized.outfitMode,
        outfits: normalized.outfits,
        outfitId: normalized.outfitId,
        negative: normalized.negative || '',
        nsfwBody: normalized.nsfwBody || '',
        canonOn: !!normalized.canonOn,
        canonTag: normalized.canonTag || '',
        canonKeepLook: !!normalized.canonKeepLook,
        charRef: '',
    };
}

/**
 * 本聊天条目 + 同名全局角色 → 字段级合并结果。
 * appearance / nl 空时用全局；outfit 在「没有衣服且没有显式 outfitMode」时用全局；
 * aliases 取并集；charRef 用本聊天的，没有再用全局的。
 * 返回 { entry, sources }：sources 标出每个字段来自 'chat' 还是 'global'。
 */
function mergeCharacterLayers(chatEntry, globalChar) {
    const chat = normalizeChatEntry(chatEntry);
    if (!chat) return null;
    if (!globalChar) return { entry: chat, sources: { appearance: 'chat', nl: chat.nl ? 'chat' : 'chat', outfit: 'chat', aliases: 'chat' } };
    const globalName = String(globalChar.name ?? '').trim();
    const global = {
        name: globalName,
        aliases: splitAliasList(globalChar.aliases).filter(alias => alias && alias !== globalName),
        appearance: clonePairs(globalChar.appearance),
        nl: typeof globalChar.nl === 'string' ? globalChar.nl.trim() : '',
        outfitMode: globalChar.outfitMode === 'fixed' ? 'fixed' : 'story',
        outfits: normalizeOutfits(globalChar.outfits),
        outfitId: String(globalChar.outfitId ?? ''),
        negative: typeof globalChar.negative === 'string' ? globalChar.negative.trim() : '',
        nsfwBody: typeof globalChar.nsfwBody === 'string' ? globalChar.nsfwBody.trim() : '',
        canonOn: !!globalChar.canonOn,
        canonTag: typeof globalChar.canonTag === 'string' ? globalChar.canonTag.trim() : '',
        canonKeepLook: !!globalChar.canonKeepLook,
        charRef: String(globalChar.charRef ?? ''),
    };
    const useChatAppearance = chat.appearance.length > 0;
    const useChatNl = !!chat.nl;
    const useChatOutfit = chat.outfitModeExplicit === true || chat.outfits.length > 0 || chat.outfitMode === 'fixed';
    const aliases = [];
    for (const alias of [...chat.aliases, ...global.aliases]) if (!aliases.includes(alias)) aliases.push(alias);
    const entry = {
        ...chat,
        aliases,
        appearance: useChatAppearance ? chat.appearance : global.appearance,
        nl: useChatNl ? chat.nl : global.nl,
        outfitMode: useChatOutfit ? chat.outfitMode : global.outfitMode,
        outfits: useChatOutfit ? chat.outfits : global.outfits,
        outfitId: useChatOutfit ? chat.outfitId : (global.outfitId || global.outfits[0]?.id || ''),
        negative: chat.negative || global.negative,
        nsfwBody: chat.nsfwBody || global.nsfwBody,
        canonOn: chat.canonOn || global.canonOn,
        canonTag: chat.canonTag || global.canonTag,
        canonKeepLook: chat.canonKeepLook || global.canonKeepLook,
        charRef: chat.charRef || global.charRef,
    };
    return {
        entry,
        sources: {
            appearance: useChatAppearance ? 'chat' : 'global',
            nl: useChatNl ? 'chat' : 'global',
            outfit: useChatOutfit ? 'chat' : 'global',
            aliases: 'union',
        },
    };
}

/**
 * 把一组本聊天条目逐个与「同名」全局角色做字段级合并，给 $名字$ 展开和 JSON 标记用：
 * 本聊天条目外貌/描述/服装为空时回落到全局，别名取并集。没有同名全局角色的条目原样保留。
 */
function mergeChatEntriesWithGlobals(chatEntries, globals) {
    const byName = new Map();
    for (const character of Array.isArray(globals) ? globals : []) {
        const name = String(character?.name ?? '').trim();
        if (name && !byName.has(name)) byName.set(name, character);
    }
    return (Array.isArray(chatEntries) ? chatEntries : []).map(entry => {
        const merged = mergeCharacterLayers(entry, byName.get(String(entry?.name ?? '').trim()));
        return merged ? merged.entry : entry;
    });
}

/** 历史记录追加并封顶（各 50 条，最旧的丢掉）。 */
function capHistory(records) {
    return (Array.isArray(records) ? records : []).slice(-HISTORY_CAP);
}

/** 把某名字在各楼层的 ops 收成字段级历史记录（不修改消息）。 */
function historyFromOps(timeline, name, chat) {
    const target = String(name ?? '').trim();
    if (!target || !timeline) return [];
    const floors = new Map();
    (Array.isArray(chat) ? chat : []).forEach((message, floor) => {
        const delta = messageOps(message);
        if (!delta || delta.swipe !== activeSwipe(message)) return;
        const ops = delta.ops.filter(op => op?.name === target);
        if (ops.length) floors.set(floor, ops);
    });
    const records = [];
    let running = null;
    for (const floor of [...floors.keys()].sort((a, b) => a - b)) {
        for (const op of floors.get(floor)) {
            const before = running ? entrySnapshot(running) : null;
            const next = applyCharOps(running ? [running] : [], [op], floor)[0] || null;
            if (!next) continue;
            records.push(...historyRecordsForOp(floor, op, before, entrySnapshot(next)));
            running = next;
        }
    }
    return capHistory(records);
}

/** 手动编辑/回滚/删除写进基础档案的历史记录。 */
function manualHistoryRecord(entry, reason = '手动', at = Date.now()) {
    return {
        field: 'manual',
        from: '',
        to: tagsText(entry?.appearance),
        reason,
        floor: -1,
        at: Number.isFinite(at) ? at : Date.now(),
    };
}

/** 缓存键：聊天长度 + 基线 + 每楼 ops，编辑/滑动/删楼/改基线都会变。 */
function charCacheKey(chat, baseEntries) {
    const parts = ['v1'];
    for (const entry of Array.isArray(baseEntries) ? baseEntries : []) {
        parts.push(`b|${entry.name}|${tagsText(entry.appearance)}|${entry.nl || ''}|${entry.outfitMode}|${entry.outfitModeExplicit ? 1 : 0}|${entry.outfitId}|${(entry.aliases || []).join('|')}`);
    }
    const list = Array.isArray(chat) ? chat : [];
    for (let i = 0; i < list.length; i += 1) {
        const delta = messageOps(list[i]);
        if (delta) parts.push(`o|${i}|${delta.swipe}|${JSON.stringify(delta.ops)}`);
    }
    return parts.join(';');
}

/**
 * 世界书宏内容：本聊天角色 + 出场角色（全局），按名字去重。
 * 本聊天条目与同名全局角色做字段级合并（别名并集、固定服装取合并结果），
 * 只给名字/别名与后缀标记（固定服装 / 全局锁定），不写「写 $名字$」——用法由世界书解释。
 */
function chatMacroText(chatEntries, cast, { locked, globals } = {}) {
    const globalByName = new Map();
    for (const character of Array.isArray(globals) ? globals : []) {
        const name = String(character?.name ?? '').trim();
        if (name && !globalByName.has(name)) globalByName.set(name, character);
    }
    const rows = [];
    const seen = new Set();
    const push = (name, aliases, fixedOutfit, lockedRow) => {
        const clean = String(name ?? '').trim();
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        const extra = (aliases || []).filter(alias => alias && alias !== clean);
        rows.push(`- ${clean}${extra.length ? `（别名：${extra.join('、')}）` : ''}${fixedOutfit ? '[固定服装]' : ''}${lockedRow ? '[固定，不可改]' : ''}`);
    };
    for (const entry of Array.isArray(chatEntries) ? chatEntries : []) {
        const merged = mergeCharacterLayers(entry, globalByName.get(entry.name));
        const value = merged?.entry || entry;
        push(value.name, value.aliases, value.outfitMode === 'fixed', false);
    }
    for (const item of Array.isArray(cast) ? cast : []) {
        if (!item || !item.on || !item.char) continue;
        push(item.char.name, item.char.aliases, item.char.outfitMode === 'fixed', locked ? locked.has(item.char.name) : false);
    }
    return rows.join('\n');
}

// 世界书宏 {{zhiku_characters}} 的注册与注销。
// 宿主用 SillyTavern.getContext() 暴露的 registerMacro / unregisterMacro（1.14 的扩展接口）；
// 老版本或没有这个接口时只写一条 warn，不影响其它功能。
// 构建时由 tools/apply-char-lib.mjs 去掉 export 后内联进 runtime.js。

const CHAR_MACRO_NAME = 'zhiku_characters';

/**
 * 注册宏；返回 { supported, uninstall }。
 * text 是一个函数，每次展开宏时现算（角色开关、聊天切换都能立刻反映）。
 */
function installCharMacro(ctx, { text, log = () => {} } = {}) {
    const api = ctx || {};
    const read = typeof text === 'function' ? text : () => '';
    let active = true;
    const handler = () => (active ? String(read() ?? '') : '');
    const register = api.registerMacro;
    if (typeof register !== 'function') {
        log('[智库] 宿主没有 registerMacro，{{zhiku_characters}} 宏不可用');
        return { supported: false, uninstall() { active = false; } };
    }
    // 不同版本的 registerMacro 签名不一样：先试 (name, handler)，再试 (name, description, handler)。
    const attempts = register.length >= 3
        ? [[CHAR_MACRO_NAME, '智库：本聊天出场角色的 $名字$ 清单', handler], [CHAR_MACRO_NAME, handler]]
        : [[CHAR_MACRO_NAME, handler], [CHAR_MACRO_NAME, '', handler]];
    let registered = false;
    for (const args of attempts) {
        try {
            register.apply(api, args);
            registered = true;
            break;
        } catch (error) {
            // 换一种签名再试；都不行会在下面报 warn。
        }
    }
    if (!registered) {
        log('[智库] 注册 {{zhiku_characters}} 宏失败');
        return { supported: false, uninstall() { active = false; } };
    }
    return {
        supported: true,
        uninstall() {
            active = false;
            const unregister = api.unregisterMacro;
            if (typeof unregister === 'function') {
                try {
                    unregister.call(api, CHAR_MACRO_NAME);
                } catch (error) {
                    log('[智库] 注销 {{zhiku_characters}} 宏失败');
                }
            }
        },
    };
}

// ───── chars.js ─────
const __mod_chars = (() => {
/**
 * 角色：自动读取酒馆的角色卡（char）和人设（user），只存画图用的固定外貌和衣服。
 * 还有聊天里生图：读剧情 → AI 写画面 → 带上开着的角色 → 生成 → 插进这一楼。
 */
const { getData, commit, uploadImage } = __mod_store;
const M = __mod_model;
const N = __mod_nai;
const E = __mod_engine;
const T = __mod_translate;
const ctx = () => SillyTavern.getContext();

// ───────────── 读酒馆里的角色卡、人设 ─────────────

function avatarUrl(c) {
    if (c?.photo) return c.photo.startsWith('data:') ? c.photo : '/' + String(c.photo).replace(/^\/+/, '');
    if (c.kind === 'user') return `/thumbnail?type=persona&file=${encodeURIComponent(c.avatar)}`;
    if (c.kind === 'free') return c.image || '';
    const file = c.kind === 'side' ? c.card : c.avatar;
    return file ? `/thumbnail?type=avatar&file=${encodeURIComponent(file)}` : '';
}
function lookTags(c) {
    return canonLookTags(c, tagText(c?.appearance));
}

/** 酒馆里所有角色卡 */
function stCards() {
    return (ctx().characters || []).filter(c => c?.avatar).map(c => ({ key: 'char:' + c.avatar, kind: 'char', name: c.name, avatar: c.avatar, desc: [c.description, c.data?.description].find(Boolean) || '' }));
}
/** 酒馆里所有人设 */
function stPersonas() {
    const pu = ctx().powerUserSettings || {};
    return Object.entries(pu.personas || {}).map(([id, name]) => ({ key: 'user:' + id, kind: 'user', name, avatar: id, desc: pu.persona_descriptions?.[id]?.description || '' }));
}
function currentPersonaKey() {
    const c = ctx();
    const pu = c.powerUserSettings || {};
    const locked = c.chatMetadata?.persona;
    if (locked && pu.personas?.[locked]) return 'user:' + locked;
    const hit = Object.entries(pu.personas || {}).find(([, n]) => n === c.name1);
    return hit ? 'user:' + hit[0] : '';
}

const blank = src => ({
    key: src.key, kind: src.kind, name: src.name, avatar: src.avatar || '', card: src.card || '',
    appearance: [], aliases: [], nl: '', nsfwBody: '', canonOn: false, canonTag: '', canonKeepLook: false, photos: [], outfitMode: 'story', outfits: [], outfitId: '', negative: '', charRef: '',
});

/** 取一个角色（还没写过外貌的也给一份空的，存档时才写进数据） */
function getChar(key) {
    const d = getData();
    if (d.characters[key]) return ensureAliases(d.characters[key]);
    const src = [...stCards(), ...stPersonas()].find(x => x.key === key);
    return src ? blank(src) : null;
}
function saveChar(c) {
    const d = getData();
    d.characters[c.key] = c;
    commit({ silent: true });
}
/** 角色卡描述（给 AI 读外貌用） */
function descOf(c) {
    if (c.kind === 'side') return '';
    return [...stCards(), ...stPersonas()].find(x => x.key === c.key)?.desc || '';
}
async function loadWorldbookEntries(name) {
    if (!name) return [];
    try {
        const res = await fetch('/api/worldinfo/get', {
            method: 'POST',
            headers: ctx().getRequestHeaders?.() || { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
        });
        if (!res.ok) return [];
        const j = await res.json();
        return Array.isArray(j?.entries) ? j.entries : Object.values(j?.entries || {});
    } catch { return []; }
}
async function descOfFull(c, { all = false, choose = null } = {}) {
    const cx = ctx();
    const parts = [];
    const cands = [];
    const add = (label, text) => { const t = String(text || '').trim(); if (t) parts.push(`【${label}】\n${t}`); };
    const collectBook = (title, entries, matcher) => {
        const list = (Array.isArray(entries) ? entries : Object.values(entries || {}))
            .filter(e => e && !e.disable && e.enabled !== false && String(e.content || '').trim());
        for (const e of list) cands.push({ title, e, auto: all || !matcher || matcher(e) });
    };
    const flushBooks = async () => {
        if (!cands.length) return;
        let use = cands.filter(x => x.auto);
        if (typeof choose === 'function') {
            const sel = await choose(cands.map(x => ({
                title: x.title,
                name: x.e.comment || (x.e.key || x.e.keys || []).join('、') || '条目',
                content: String(x.e.content || ''),
                auto: x.auto,
            })), c);
            if (!sel) throw Object.assign(new Error('已取消'), { name: 'AbortError' });
            use = cands.filter((_, i) => sel.has(i));
        }
        for (const x of use) add(`${x.title}：${x.e.comment || (x.e.key || x.e.keys || []).join('、') || '条目'}`, x.e.content);
        cands.length = 0;
    };
    const pu = cx.powerUserSettings || {};
    const nowCard = cx.characterId != null ? cx.characters?.[cx.characterId] : null;
    if (c.kind === 'user') {
        const pd = pu.persona_descriptions?.[c.avatar] || {};
        add('人设描述', pd.description || descOf(c));
        const userish = e => [e.comment, ...(e.key || e.keys || [])].some(t => {
            const s = String(t || '');
            return /\{\{user\}\}|<user>|\buser\b|用户|玩家|主角/i.test(s) || (!!c.name && s.includes(c.name));
        });
        if (pd.lorebook) collectBook('人设世界书', await loadWorldbookEntries(pd.lorebook), userish);
        if (nowCard) {
            const dd = nowCard.data || {};
            if (dd.character_book?.entries) collectBook(`「${nowCard.name}」卡内世界书`, dd.character_book.entries, userish);
            const names = new Set();
            if (dd.extensions?.world) names.add(dd.extensions.world);
            if (cx.chatMetadata?.world_info) names.add(cx.chatMetadata.world_info);
            try { for (const o of DOC.querySelectorAll('#world_info option:checked')) if (o.textContent.trim()) names.add(o.textContent.trim()); } catch {}
            if (pd.lorebook) names.delete(pd.lorebook);
            for (const n of names) collectBook(`世界书「${n}」`, await loadWorldbookEntries(n), userish);
        }
        await flushBooks();
        return parts.join('\n\n').slice(0, 60000);
    }
    const cardAvatar = c.kind === 'side' ? c.card : c.avatar;
    const card = (cx.characters || []).find(x => x?.avatar === cardAvatar) || nowCard;
    if (card) {
        const dd = card.data || {};
        add('角色卡描述', card.description || dd.description);
        if (card.personality || dd.personality) add('性格设定', card.personality || dd.personality);
        if (card.scenario || dd.scenario) add('场景背景', card.scenario || dd.scenario);
        const nameMatch = c.kind === 'side' ? (e => [e.comment, e.content, ...(e.key || e.keys || [])].some(x => String(x || '').includes(c.name))) : null;
        if (dd.character_book?.entries) collectBook('卡内世界书', dd.character_book.entries, nameMatch);
        const names = new Set();
        if (dd.extensions?.world) names.add(dd.extensions.world);
        if (cx.chatMetadata?.world_info) names.add(cx.chatMetadata.world_info);
        try { for (const o of DOC.querySelectorAll('#world_info option:checked')) if (o.textContent.trim()) names.add(o.textContent.trim()); } catch {}
        for (const n of names) collectBook(`世界书「${n}」`, await loadWorldbookEntries(n), nameMatch);
        await flushBooks();
    } else {
        add('角色描述', descOf(c));
    }
    return parts.join('\n\n').slice(0, 60000);
}

/** 卡里的配角 */
function sideKicks(cardAvatar) {
    return Object.values(getData().characters).filter(c => c.kind === 'side' && c.card === cardAvatar);
}
function addSideKick(cardAvatar, name) {
    const c = blank({ key: `side:${cardAvatar}:${M.uid('')}`, kind: 'side', name, card: cardAvatar });
    saveChar(c);
    return c;
}
function deleteChar(key) {
    const d = getData();
    delete d.characters[key];
    commit();
}

// ───────────── 这次聊天里的角色 ─────────────

function chatId() {
    const c = ctx();
    return c.getCurrentChatId?.() || c.chatId || (c.groupId ? 'group:' + c.groupId : 'char:' + (c.characters?.[c.characterId]?.avatar || ''));
}

/** 当前聊天出场的角色：[{ key, char, on, group: 'user'|'char' }] */
function currentCast() {
    const c = ctx();
    const d = getData();
    const cards = [];
    if (c.groupId) {
        const g = (c.groups || []).find(x => x.id === c.groupId);
        for (const av of g?.members || []) cards.push(av);
    } else if (c.characters?.[c.characterId]?.avatar) {
        cards.push(c.characters[c.characterId].avatar);
    }
    const keys = [];
    const pk = currentPersonaKey();
    if (pk) keys.push(['user', pk]);
    for (const av of cards) {
        keys.push(['char', 'char:' + av]);
        for (const s of sideKicks(av)) keys.push(['char', s.key]);
    }
    for (const k of Object.keys(d.chatCast[chatId()] || {})) if (!keys.some(x => x[1] === k) && d.characters[k]) keys.push(['char', k]);
    const flags = d.chatCast[chatId()] || {};
    return keys.map(([group, key]) => {
        const ch = getChar(key);
        if (!ch) return null;
        const on = flags[key] ?? (ch.appearance.length > 0);
        return { key, char: ch, on, group };
    }).filter(Boolean);
}
function removeFromCast(key) {
    const d = getData();
    if (d.chatCast[chatId()]) delete d.chatCast[chatId()][key];
    commit({ silent: true });
}
function setCastOn(key, on) {
    const d = getData();
    (d.chatCast[chatId()] ||= {})[key] = !!on;
    commit({ silent: true });
}

// ───────────── 提示词 ─────────────

const tagText = list => (list || []).map(t => t.en).filter(Boolean).join(', ');
function currentOutfit(c) { return c.outfits.find(o => o.id === c.outfitId) || c.outfits[0] || null; }
/** 这个角色固定会发的标签（外貌 + 固定的衣服） */
function fixedTags(c) {
    const parts = [tagText(c.appearance)];
    if (c.outfitMode === 'fixed') parts.push(tagText(currentOutfit(c)?.tags));
    return parts.filter(Boolean).join(', ');
}

const GENDER = { '1boy': 'boy', '1girl': 'girl', '1other': 'other' };
function genderOf(c) {
    const t = c.appearance.map(x => x.en.toLowerCase()).find(x => GENDER[x]);
    return t ? GENDER[t] : '';
}
/** 分角色时，角色那一段里的 1boy 写成 boy（照 NovelAI 官网的写法） */
const soloize = s => s.replace(/\b1boy\b/gi, 'boy').replace(/\b1girl\b/gi, 'girl').replace(/\b1other\b/gi, 'other');
function countTags(chars) {
    const n = { boy: 0, girl: 0, other: 0 };
    for (const c of chars) { const g = genderOf(c); if (g) n[g]++; }
    const out = [];
    if (n.boy) out.push(n.boy === 1 ? '1boy' : `${Math.min(n.boy, 6)}boys`);
    if (n.girl) out.push(n.girl === 1 ? '1girl' : `${Math.min(n.girl, 6)}girls`);
    if (n.other) out.push(n.other === 1 ? '1other' : `${n.other}others`);
    return out.join(', ');
}
const snap = v => { const g = [0.1, 0.3, 0.5, 0.7, 0.9]; v = Number(v); return Number.isFinite(v) ? g.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a) : 0.5; };

/** 能不能分角色（酒馆转发和 V3 不行） */
function canSplit() {
    const s = N.settings();
    return s.naiMode !== 'tavern' && s.novelaimode !== 'nai-diffusion-3';
}

/**
 * 拼出这一张的提示词。
 * scene：AI 写的场景；picks：[{ char, tags, x, y }]
 */
function chatRoleScale(options = getData().options) {
    return parseChatRoleScale(options?.chatRoleWeight);
}
function applyNai45RoleWeight(tags) {
    const scale = chatRoleScale();
    if (scale === 1 || !tags || !isNai45CharWeightModel(N.settings())) return tags;
    return scaleCharacterTags(tags, scale, M.tokenize);
}
function buildChatPrompt(scene, picks) {
    const d = getData();
    const artist = d.active ? M.ticketString(d, d.active) : '';
    const chars = picks.map(p => p.char);
    const base = M.mergeTags(artist, countTags(chars), scene);
    const chatNeg = [d.active ? M.ticketNeg(d, d.active) : '', d.options.chatNegative || ''].filter(Boolean).join(', ');
    if (!canSplit() || picks.length === 0) {
        const flat = M.mergeTags(base, ...picks.map(p => [applyNai45RoleWeight(fixedTags(p.char)), p.tags].filter(Boolean).join(', ')));
        const { positive, negative } = E.composeStudio({ pos: flat, neg: [chatNeg, ...picks.map(p => p.char.negative)].filter(Boolean).join(', ') });
        return { positive, negative, chars: [] };
    }
    const { positive, negative } = E.composeStudio({ pos: base, neg: chatNeg });
    return {
        positive, negative,
        chars: picks.map(p => ({ prompt: soloize([applyNai45RoleWeight(fixedTags(p.char)), p.tags].filter(Boolean).join(', ')), uc: p.char.negative || '', center: { x: snap(p.x), y: snap(p.y) } })),
    };
}

/** 「会发送的内容」预览（不调 AI，只看角色那部分） */
function previewCast() {
    return currentCast().filter(x => x.on).map(x => ({ name: x.char.name, tags: fixedTags(x.char), story: x.char.outfitMode === 'story' }));
}

// ───────────── 聊天里生图 ─────────────

function chatText(upTo, n = 6) {
    const chat = ctx().chat || [];
    const from = Math.max(0, upTo - n + 1);
    return chat.slice(from, upTo + 1).filter(m => !m.is_system).map(m => `${m.name}: ${String(m.mes || '').replace(/<[^>]+>/g, '')}`).join('\n\n');
}

/** 给第 mesId 楼生一张图，插到这一楼后面。返回 dataUrl */
async function generateForMessage(mesId, { onStep } = {}) {
    if (!N.isReady()) throw new Error('还没填 NovelAI key，到画师库 → 设置填');
    const c = ctx();
    if (!c.chat?.[mesId]) throw new Error('找不到这一楼');
    const cast = currentCast().filter(x => x.on).map(x => x.char);
    onStep?.('AI 正在写画面…');
    const sc = await T.sceneFromChat(chatText(mesId), cast.map(ch => ({ name: ch.name, story: ch.outfitMode === 'story' })));
    const picks = [];
    for (const p of sc.characters) {
        const ch = cast.find(x => x.name === p.name) || cast.find(x => p.name.includes(x.name) || x.name.includes(p.name));
        if (ch && !picks.some(q => q.char === ch)) picks.push({ char: ch, tags: p.tags, x: p.x, y: p.y });
    }
    // 开着但 AI 没写到的角色也带上（开关的意思就是「生图时带上」），位置平均排开
    const rest = cast.filter(ch => !picks.some(q => q.char === ch));
    rest.forEach((ch, i) => picks.push({ char: ch, tags: '', x: (i + 1) / (rest.length + 1), y: 0.5 }));
    const prompt = buildChatPrompt(sc.scene, picks);
    onStep?.('NovelAI 正在画…');
    // 只用出场角色在角色页里绑的角色参考
    const bound = [...new Set(picks.map(p => p.char.charRef).filter(id => id && getData().charRefGroups?.[id]))];
    const director = bound.length ? await E.charRefs(bound) : null;
    const image = await E.generateFull({ ...prompt, director });
    await insertImage(mesId, image);
    return image;
}

async function insertImage(mesId, dataUrl) {
    const c = ctx();
    const msg = c.chat[mesId];
    const { url } = await uploadImage(dataUrl, `chat_${Date.now()}`);
    msg.mes = `${msg.mes || ''}\n\n<img src="${url}" alt="画师库生成" class="pc-chat-img">`;
    (guardChatScroll(DOC), c).updateMessageBlock(mesId, msg);
    await c.saveChat();
}

// ───────────── 共享 / 从智绘姬搬：角色和衣服 ─────────────

/** "black hair（黑发）, short hair" → [{en, zh}] */
function parsePairs(text) {
    const out = [];
    let depth = 0, cur = '';
    for (const ch of String(text || '')) {
        if ('({[（'.includes(ch)) depth++;
        if (')}]）'.includes(ch)) depth = Math.max(0, depth - 1);
        if ((ch === ',' || ch === '，') && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map(s => s.trim()).filter(Boolean).map(s => {
        const m = s.match(/^(.*?)（([^（）]*)）\s*$/);
        return m ? { en: m[1].trim(), zh: m[2].trim() } : { en: s, zh: '' };
    }).filter(x => x.en && !T.hasChinese(x.en));
}

/** 不绑定角色卡的角色（从共享存下来、从智绘姬搬来的） */
function freeChars() { return Object.values(getData().characters).filter(c => c.kind === 'free'); }

function uniqueName(name) {
    const names = new Set(Object.values(getData().characters).map(c => c.name));
    let n = name || '角色', i = 2;
    while (names.has(n)) n = `${name} (${i++})`;
    return n;
}

/** 智绘姬的角色 / 服装格式 → 我们的 */
function fromZhihuijiChar(ch, outfits = {}) {
    return {
        name: ch.nameCN || ch.nameEN || '角色',
        aliases: splitAliases(ch.nameEN),
        appearance: parsePairs([ch.facialFeatures, ch.characterTraits && !T.hasChinese(String(ch.characterTraits).replace(/（[^（）]*）/g, '')) ? ch.characterTraits : ''].filter(Boolean).join(', ')),
        outfitMode: Object.keys(outfits).length ? 'fixed' : 'story',
        outfits: Object.entries(outfits).map(([n, o]) => fromZhihuijiOutfit(n, o)),
        negative: '',
    };
}
function fromZhihuijiOutfit(name, o) {
    return { id: M.uid('o_'), name: o.nameCN || name, tags: parsePairs(o.fullBody || o.upperBody || '') };
}

/** 把共享里的一条角色存成「存下的角色」，返回 key */
function saveCharacterPost(payload, fallbackName) {
    const src = payload.character || {};
    const ours = Array.isArray(src.appearance)
        ? { name: src.name, aliases: splitAliases(src.aliases), nl: String(src.nl || '').trim(), appearance: src.appearance, outfitMode: src.outfitMode || 'story', outfits: (src.outfits || []).map(o => ({ ...o, id: M.uid('o_') })), negative: src.negative || '' }
        : fromZhihuijiChar(src, payload.outfits || {});
    const c = blank({ key: 'free:' + M.uid(''), kind: 'free', name: uniqueName(ours.name || fallbackName) });
    Object.assign(c, ours, { name: c.name });
    c.outfitId = c.outfits[0]?.id || '';
    saveChar(c);
    return c.key;
}
/** 共享里的一套衣服 → 加到某个角色身上 */
function outfitFromPost(payload, fallbackName) {
    const o = payload.outfit || {};
    if (Array.isArray(o.tags)) return { id: M.uid('o_'), name: o.name || fallbackName, tags: o.tags };
    return fromZhihuijiOutfit(fallbackName, o);
}

/** 分享用的内容 */
function characterPayload(c) {
    return { character: { name: c.name, aliases: splitAliases(c.aliases), nl: String(c.nl || '').trim(), appearance: c.appearance, outfitMode: c.outfitMode, outfits: c.outfits.map(({ name, tags }) => ({ name, tags })), negative: c.negative } };
}

/** 智绘姬里存的角色全搬过来，返回搬了几个 */
function importZhihuijiCharacters(z) {
    const d = getData();
    let n = 0;
    for (const [name, ch] of Object.entries(z?.characterPresets || {})) {
        if (!ch || typeof ch !== 'object') continue;
        const cn = ch.nameCN || name;
        if (freeChars().some(c => c.name === cn)) continue;
        const owners = [ch.nameEN, ch.nameCN, name].filter(Boolean).map(x => String(x).toLowerCase());
        const outfits = {};
        for (const [on, o] of Object.entries(z.outfitPresets || {})) {
            const ow = String(o?.owner || '').split('|').map(x => x.trim().toLowerCase());
            if (ow.some(x => owners.includes(x))) outfits[on] = o;
        }
        saveCharacterPost({ character: ch, outfits }, cn);
        n++;
    }
    if (n) commit();
    return n;
}

/** 把一个角色的外貌、衣服套到另一个角色上 */
function copyLook(fromKey, toKey) {
    const a = getChar(fromKey), b = getChar(toKey);
    if (!a || !b) return;
    b.appearance = structuredClone(a.appearance);
    b.outfitMode = a.outfitMode;
    b.outfits = a.outfits.map(o => ({ ...structuredClone(o), id: M.uid('o_') }));
    b.outfitId = b.outfits[0]?.id || '';
    b.negative = a.negative;
    b.nl = String(a.nl || '');
    b.nsfwBody = String(a.nsfwBody || '');
    b.canonOn = !!a.canonOn; b.canonTag = String(a.canonTag || ''); b.canonKeepLook = !!a.canonKeepLook;
    saveChar(b);
}

// ───────────── 衣柜 ─────────────

/** 衣柜里所有衣服：角色身上的 + 还没给谁穿的。[{ o, owner }] */
function wardrobe() {
    const d = getData();
    const out = [];
    for (const c of Object.values(d.characters)) for (const o of c.outfits || []) out.push({ o, owner: c });
    for (const o of Object.values(d.outfits || {})) out.push({ o, owner: null });
    return out;
}
function findOutfit(ownerKey, id) {
    const d = getData();
    if (!ownerKey) return d.outfits?.[id] ? { o: d.outfits[id], owner: null } : null;
    const c = d.characters[ownerKey];
    const o = c?.outfits?.find(x => x.id === id);
    return o ? { o, owner: c } : null;
}
/** 给角色穿：衣柜里的那件挪过去；已经在别人身上的就复制一份 */
function giveOutfit(ownerKey, id, toKey, { wear = true } = {}) {
    const d = getData();
    const hit = findOutfit(ownerKey, id);
    const to = getChar(toKey);
    if (!hit || !to) return null;
    let o = hit.o;
    if (!hit.owner) delete d.outfits[id];
    else if (hit.owner.key !== to.key) o = { ...structuredClone(o), id: M.uid('o_') };
    else { if (wear) { to.outfitId = o.id; to.outfitMode = 'fixed'; } saveChar(to); return o; }
    to.outfits.push(o);
    if (wear) { to.outfitId = o.id; to.outfitMode = 'fixed'; }
    saveChar(to);
    return o;
}
function deleteOutfit(ownerKey, id) {
    const d = getData();
    if (!ownerKey) delete d.outfits[id];
    else {
        const c = d.characters[ownerKey];
        if (c) { c.outfits = c.outfits.filter(x => x.id !== id); if (c.outfitId === id) c.outfitId = c.outfits[0]?.id || ''; }
    }
    commit();
}

function allChars() {
    return Object.values(getData().characters).map(ensureAliases);
}

function chatMeta() {
    const c = ctx();
    if (!c) return null;
    if (!c.chatMetadata) { try { c.chatMetadata = {}; } catch (error) { return null; } }
    return c.chatMetadata || null;
}
function saveChatMeta() {
    const c = ctx();
    try { c?.saveMetadata?.(); } catch (error) { /* 宿主不支持就算了 */ }
    try { c?.saveMetadataDebounced?.(); } catch (error) { /* 同上 */ }
}
function chatBaseEntries() {
    return normalizeChatStore(chatMeta()?.[CHAT_META_KEY]);
}
function writeChatBase(entries) {
    const meta = chatMeta();
    if (!meta) return false;
    meta[CHAT_META_KEY] = chatStorePayload(entries);
    saveChatMeta();
    invalidateCharState();
    return true;
}
let charStateCache = null;
function chatTimeline() {
    const chat = ctx()?.chat || [];
    const base = chatBaseEntries();
    const locked = lockedCharNames(getData().characters || {}, base);
    const key = charCacheKey(chat, base) + '|L:' + [...locked].sort().join(',');
    if (charStateCache && charStateCache.key === key) return charStateCache.timeline;
    const timeline = deriveTimeline(base, chat, { locked });
    charStateCache = { key, timeline };
    return timeline;
}
function invalidateCharState() { charStateCache = null; }
function chatStateAt(floor, pos) { return chatTimeline().stateAt(floor, pos); }
function chatLatest() { return chatTimeline().latest(); }
function chatLockedNames() {
    return lockedCharNames(getData().characters || {}, chatBaseEntries());
}

/** 本聊天条目 + 同名全局角色做字段级合并，给 UI 与宏用。 */
function mergedChatEntries() {
    const globals = allChars();
    const byName = new Map(globals.map(character => [String(character.name || '').trim(), character]));
    return chatLatest().map(entry => {
        const merged = mergeCharacterLayers(entry, byName.get(entry.name));
        return { entry: merged?.entry || entry, sources: merged?.sources || {}, base: entry };
    });
}

/** 回复里的 <人物> / <外貌变化> → 本楼 ops（按楼层重放，不写基线）。 */
function applyCharacterBlocks(id) {
    if (getData().options.charAutoBlocks === false) return 0;
    const c = ctx();
    const msg = c?.chat?.[Number(id)];
    if (!msg || msg.is_system) return 0;
    const floor = Number(id);
    const base = chatBaseEntries();
    const locked = lockedCharNames(getData().characters || {}, base);
    const prior = chatTimeline().stateAt(floor - 1);
    const known = new Set(prior.map(entry => entry.name));
    const built = buildCharOpsIfEnabled(String(msg.mes || ''), { enabled: getData().options.charAutoBlocks !== false, locked, known });
    if (built.logs.length) console.info('[智库] 角色块：' + built.logs.join('；'));
    const swipe = Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
    const existing = msg.extra?.[CHAR_OPS_KEY];
    if (existing && Number(existing.swipe) === swipe && sameCharOps(existing.ops, built.ops)) return built.ops.length;
    const payload = messageOpsPayload(built.ops, swipe);
    msg.extra ||= {};
    if (payload) msg.extra[CHAR_OPS_KEY] = payload;
    else delete msg.extra[CHAR_OPS_KEY];
    try { void c.saveChat?.(); } catch (error) { console.warn('[智库] 保存角色块失败', error); }
    invalidateCharState();
    if (built.ops.length && getData().options.charBlockToast !== false) {
        const text = built.ops.map(op => op.kind === 'new' ? `新建角色 ${op.name}` : `${op.name} 外貌变化`).join(' / ');
        toastr.info('智库：' + text, '角色档案', { timeOut: 3000 });
    }
    return built.ops.length;
}

function stripOpsEverywhere(name) {
    const c = ctx();
    const removed = stripOpsForName(c?.chat || [], name);
    if (removed) { try { void c?.saveChat?.(); } catch (error) { /* ignore */ } invalidateCharState(); }
    return removed;
}
function saveChatEntry(entry, oldName, { reason = '手动' } = {}) {
    const name = String(entry?.name || '').trim();
    if (!name) return false;
    const old = String(oldName || name);
    const base = chatBaseEntries();
    const previous = base.find(item => item.name === old) || null;
    // 先把这个名字在各楼层的 ops 收成字段级历史，再清掉 ops；这样手动值不会被重放覆盖，历史也还在。
    const absorbed = historyFromOps(chatTimeline(), old, ctx()?.chat || []);
    const next = normalizeChatEntry({ ...entry, name, source: 'manual' });
    if (!next) return false;
    next.history = capHistory([...(previous?.history || []), ...absorbed, manualHistoryRecord(next, reason)]);
    const index = base.findIndex(item => item.name === old);
    const dup = base.findIndex(item => item.name === name);
    if (index >= 0) base[index] = next;
    else if (dup >= 0) base[dup] = next;
    else base.push(next);
    writeChatBase(base);
    stripOpsEverywhere(old);
    if (old !== name) stripOpsEverywhere(name);
    return true;
}
function deleteChatEntry(name) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    const base = chatBaseEntries();
    const entry = base.find(item => item.name === clean);
    if (entry) {
        const absorbed = historyFromOps(chatTimeline(), clean, ctx()?.chat || []);
        entry.history = capHistory([...(entry.history || []), ...absorbed, manualHistoryRecord(entry, '手动删除')]);
    }
    writeChatBase(base.filter(item => item.name !== clean));
    stripOpsEverywhere(clean);
    return true;
}
function chatEntryRollback(name, index) {
    const entry = chatLatest().find(item => item.name === name) || chatBaseEntries().find(item => item.name === name);
    const record = entry?.history?.[Number(index)];
    if (!record) return false;
    if (record.field === 'new') return deleteChatEntry(entry.name);
    const patch = {
        name: entry.name,
        aliases: entry.aliases,
        appearance: entry.appearance,
        nl: entry.nl,
        outfitMode: entry.outfitMode,
        outfitModeExplicit: entry.outfitModeExplicit,
        outfits: entry.outfits,
        outfitId: entry.outfitId,
    };
    if (record.field === 'appearance' || record.field === 'manual') patch.appearance = pairsFromTags(record.from);
    else if (record.field === 'nl') patch.nl = record.from;
    else if (record.field === 'outfit') {
        if (record.from === '跟剧情') {
            patch.outfitMode = 'story';
            patch.outfitModeExplicit = true;
        } else {
            const id = 'o_rollback';
            patch.outfits = [{ id, name: '固定着装', tags: pairsFromTags(String(record.from || '').replace(/^固定：/, '')) }];
            patch.outfitId = id;
            patch.outfitMode = 'fixed';
            patch.outfitModeExplicit = true;
        }
    }
    return saveChatEntry(patch, entry.name, { reason: '手动回滚' });
}
function promoteChatEntry(name) {
    const entry = chatLatest().find(item => item.name === name);
    if (!entry) return false;
    const global = globalFromChatEntry(entry);
    if (!global) return false;
    const d = getData();
    d.characters ||= {};
    const key = 'free:' + M.uid('');
    d.characters[key] = { ...global, key, kind: 'free', name: uniqueName(global.name) };
    commit();
    deleteChatEntry(entry.name);
    return true;
}
function copyGlobalToChat(key) {
    const character = getData().characters?.[key];
    if (!character) return false;
    const entry = entryFromGlobal(ensureAliases(character));
    if (!entry) return false;
    const base = chatBaseEntries();
    const index = base.findIndex(item => item.name === entry.name);
    if (index >= 0) base[index] = entry; else base.push(entry);
    writeChatBase(base);
    stripOpsEverywhere(entry.name);
    return true;
}

/** 把一条 JSON 标记解析成计划（每个角色的最终 caption、nl、charRef、size）；不是 JSON 返回 null。 */
function markerPlanFor(text, meta = {}) {
    const payload = parseMarkerJson(text);
    if (!payload) return null;
    const floor = Number.isInteger(meta?.msgId) ? meta.msgId : ((ctx()?.chat?.length ?? 0) - 1);
    const pos = Number.isFinite(meta?.pos) ? meta.pos : undefined;
    const cast = currentCast();
    const globals = allChars();
    // 本聊天条目先与同名全局角色做字段级合并（外貌/描述/服装为空时回落全局，别名并集），$名字$ 展开与 JSON 查库都用合并结果。
    const chatEntries = mergeChatEntriesWithGlobals(chatStateAt(floor, pos), globals);
    const chatIndex = buildCharacterIndex([], [], chatEntries);
    const globalIndex = buildCharacterIndex(cast, globals, []);
    const lookup = name => {
        const key = String(name ?? '').trim().toLowerCase();
        const found = chatIndex.get(key) || globalIndex.get(key);
        if (!found) return null;
        const rawApp = typeof canonLookTags === 'function' ? canonLookTags(found, tagText(found.appearance)) : tagText(found.appearance);
        const rawOut = found.outfitMode === 'fixed' ? tagText(currentOutfitOf(found)?.tags) : '';
        const rawNsfw = String(found.nsfwBody || '').trim();
        return {
            tags: applyNai45RoleWeight(fixedTagsOf(found)),
            appearanceTags: applyNai45RoleWeight(rawApp),
            outfitTags: applyNai45RoleWeight(rawOut),
            nl: String(found.nl || '').trim(),
            uc: String(found.negative || '').trim(),
            nsfwBody: applyNai45RoleWeight(rawNsfw),
            charRef: String(found.charRef || ''),
        };
    };
    const expand = value => expandCharacterRefs(value, {
        chatEntries,
        cast,
        characters: globals,
        enabled: true,
        log: message => console.info(message),
    });
    return buildMarkerPlan(payload, { lookup, expand });
}
function planMarker(text, meta) { return markerPlanFor(text, meta); }

/**
 * 标记里的 $名字$：本楼的本聊天档案优先，其次出场全局角色，最后其余全局角色。
 * meta.pos 是标记在消息里的起始位置，用来只应用它之前的 <外貌变化>。
 * JSON 标记原样交给 generate（generate 里再解析），记录里存可读的 base + captions。
 */
function expandMarkerPrompt(text, meta = {}) {
    const plan = markerPlanFor(text, meta);
    if (plan) return { text: String(text), record: plan.recordPrompt };
    const floor = Number.isInteger(meta?.msgId) ? meta.msgId : ((ctx()?.chat?.length ?? 0) - 1);
    const pos = Number.isFinite(meta?.pos) ? meta.pos : undefined;
    const globals = allChars();
    return expandCharacterRefs(text, {
        chatEntries: mergeChatEntriesWithGlobals(chatStateAt(floor, pos), globals),
        cast: currentCast(),
        characters: globals,
        enabled: getData().options.markerCharExpand !== false,
        log: message => console.info(message),
    });
}

/** 世界书宏 {{zhiku_characters}} 的内容：本聊天角色（与全局同名条目字段级合并）+ 出场全局角色（锁定的标出来）。 */
function characterMacroText() {
    const base = chatBaseEntries();
    return chatMacroText(chatLatest(), currentCast(), {
        locked: lockedCharNames(getData().characters || {}, base),
        globals: allChars(),
    });
}

return { avatarUrl, lookTags, descOfFull, stCards, allChars, mergedChatEntries, expandMarkerPrompt, planMarker, characterMacroText, chatBaseEntries, writeChatBase, chatStateAt, chatLatest, chatLockedNames, applyCharacterBlocks, invalidateCharState, saveChatEntry, deleteChatEntry, chatEntryRollback, promoteChatEntry, copyGlobalToChat, stPersonas, currentPersonaKey, getChar, saveChar, descOf, sideKicks, addSideKick, deleteChar, chatId, currentCast, removeFromCast, setCastOn, tagText, currentOutfit, fixedTags, canSplit, chatRoleScale, buildChatPrompt, previewCast, generateForMessage, insertImage, parsePairs, freeChars, saveCharacterPost, outfitFromPost, characterPayload, importZhihuijiCharacters, copyLook, wardrobe, findOutfit, giveOutfit, deleteOutfit };
})();

// ───── ui.js ─────
// Marker-triggered generation and prompt-only filtering. No chat LLM request.
// 智库插进楼层的图片（<img class="pc-chat-img"> / alt="画师库生成"）也不发给聊天 AI
const CHAT_IMG_PATTERN='<img\\b[^>]*(?:pc-chat-img|画师库生成)[^>]*>';
const MARKER_REGEX_ID = '72c57f73-46af-46ac-a28e-bf31b131332a';
const MARKER_DISPLAY_ID = '6ba93a8e-cabb-494c-a7e8-6c9dfcf5fb80';
const CHAR_BLOCK_DISPLAY_ID = 'a7c1d9b4-2f5e-4c6a-9d31-8b0f4e2a5c77';
const CHAR_BLOCK_RE_SOURCE = '[<＜](?:人物|外貌变化)[>＞][\\s\\S]*?[<＜][/／](?:人物|外貌变化)[>＞]';
function guardChatScroll(doc = globalThis.document) {
    try {
        const chat = doc?.getElementById?.('chat');
        if (!chat || typeof chat.getBoundingClientRect !== 'function') return;
        if (chat.scrollHeight - chat.scrollTop - chat.clientHeight < 8) return; // 本来就在最底下：不动
        const top0 = chat.getBoundingClientRect().top;
        const list = [...chat.querySelectorAll(':scope > .mes')];
        const anchor = list.find(m => m.getBoundingClientRect().bottom > top0 + 10);
        if (!anchor) return;
        const mesid = anchor.getAttribute('mesid');
        const off = anchor.getBoundingClientRect().top - top0;
        const token = {};
        guardChatScroll._cur = token;
        let quit = false;
        const stop = () => { quit = true; };
        for (const ev of ['wheel', 'touchmove', 'keydown', 'mousedown']) {
            chat.addEventListener(ev, stop, { passive: true, once: true });
        }
        const find = () => chat.querySelector(`:scope > .mes[mesid="${mesid}"]`);
        const fix = () => {
            if (quit || guardChatScroll._cur !== token) return;
            const m = find();
            if (!m) return;
            const d = (m.getBoundingClientRect().top - chat.getBoundingClientRect().top) - off;
            if (Math.abs(d) > 1) chat.scrollTop += d;
        };
        if (typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(fix);
        for (const t of [0, 60, 300, 800, 1500, 2500, 4000]) setTimeout(fix, t);
        let ro = null, mo = null;
        try {
            if (typeof globalThis.ResizeObserver === 'function') {
                ro = new ResizeObserver(fix);
                for (const m of chat.querySelectorAll(':scope > .mes')) ro.observe(m);
            }
        } catch { ro = null; }
        try {
            if (typeof globalThis.MutationObserver === 'function') {
                mo = new MutationObserver(() => {
                    fix();
                    try { for (const m of chat.querySelectorAll(':scope > .mes')) ro?.observe(m); } catch {}
                });
                mo.observe(chat, { childList: true, subtree: true });
            }
        } catch { mo = null; }
        setTimeout(() => {
            ro?.disconnect();
            mo?.disconnect();
            if (guardChatScroll._cur === token) guardChatScroll._cur = null;
        }, 5000);
    } catch { /* 钉不住就算了，不影响改楼层 */ }
}
function escapeMarker(value) { return value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); }
function markerPattern(start, end) { return escapeMarker(start) + '[\\s\\S]*?' + escapeMarker(end); }
const THINK_BLOCK_RE = /<\s*(think[\w-]*|thoughts?|reasoning|reason|cot|inner[_-]?thoughts?|analysis|plann?ing|plans?|思考|思维链?|推理|规划)(?:\s[^>]*)?>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi;
function markerSkipRanges(text) {
    const t = String(text || ''), out = [];
    for (const m of t.matchAll(THINK_BLOCK_RE)) out.push([m.index, m.index + m[0].length]);
    for (const m of t.matchAll(/```[\s\S]*?(?:```|$)/g)) out.push([m.index, m.index + m[0].length]);
    for (const m of t.matchAll(/`[^`\n]+`/g)) out.push([m.index, m.index + m[0].length]);
    return out;
}
function isPlaceholderPrompt(p) {
    const t = String(p || '').replace(/[\s.。…·•_\-—~～,，、]+/g, '');
    return !t || /^(x{2,}|tags?|prompts?|提示词|标签|内容|英文标签|英文提示词|tag内容)$/i.test(t);
}
function parseImageMarkers(text, start, end) {
    if (!start || !end) return [];
    const result=[], src=String(text || ''), skip=markerSkipRanges(src);
    const regex=new RegExp(escapeMarker(start)+'([\\s\\S]*?)'+escapeMarker(end),'g');
    for (const m of src.matchAll(regex)) {
        const prompt=m[1].trim();
        if (!prompt || isPlaceholderPrompt(prompt)) continue;
        if (skip.some(([a, b]) => m.index >= a && m.index < b)) continue;
        result.push({raw:m[0],prompt,index:m.index});
    }
    return result;
}
function createMarkerController({context,getData,generate,upload,notify,expandPrompt,getStreamingText,document:doc=globalThis.document}) {
    let queue=Promise.resolve(), stopped=false;
    const pending=new WeakMap(), failed=new WeakMap();
    // 这次刚生成出来的记录：只自动展开一次，重新打开聊天时仍按收起显示
    const freshResults=new Set();
    const imageBindings=new WeakSet(), overlays=new Set(), holds=new Set();
    function settings() {
        const opts=getData().options;
        const old=context().extensionSettings['st-chatu8'] || {};
        return {
            start: String(opts.imageStartTag ?? old.startTag ?? 'image###'),
            end: String(opts.imageEndTag ?? old.endTag ?? '###'),
            auto: opts.markerAuto !== false,
            // 生成完自动展开结果图（关掉就退回「点一下才展开」）
            expand: opts.markerResultExpand !== false,
            // 流式预生成：回复还在流、标记一成型就先发生图请求
            stream: opts.markerStream !== false,
        };
    }
    function syncRegex() {
        const c=context(), {start,end}=settings();
        const block='(?:'+CHAR_BLOCK_RE_SOURCE+')';
        const rule={id:MARKER_REGEX_ID,scriptName:'智库 · 生图标记不发送',findRegex:'/'+(start&&end?'(?:'+markerPattern(start,end)+')|':'')+block+'|'+CHAT_IMG_PATTERN+'/g',replaceString:'',trimStrings:[],placement:[1,2],disabled:false,markdownOnly:false,promptOnly:true,runOnEdit:false,substituteRegex:0,minDepth:null,maxDepth:null};
        const rules=c.extensionSettings.regex ||= [];
        const display={...rule,id:MARKER_DISPLAY_ID,scriptName:'智库 · 生图标记折叠',findRegex:start&&end?'/'+escapeMarker(start)+'(?!\\s*'+escapeMarker(end)+')[\\s\\S]*?'+escapeMarker(end)+'/g':'/(?!)/g',markdownOnly:true,promptOnly:false,replaceString:'<div class="pc-marker-slot"><details><summary>图片提示词</summary></details><button type="button" class="pc-marker-generate">生成图片</button></div>'};
        const charBlock={...rule,id:CHAR_BLOCK_DISPLAY_ID,scriptName:'智库 · 角色档案折叠',findRegex:'/'+block+'/g',markdownOnly:true,promptOnly:false,replaceString:'<div class="pc-marker-slot pc-char-slot"><details><summary>角色档案</summary><pre>$&</pre></details></div>'};
        let changed=false;
        for(const item of [rule,display,charBlock]) {
            const index=rules.findIndex(r=>r.id===item.id);
            if(index>=0 && JSON.stringify(rules[index])===JSON.stringify(item))continue;
            if(index<0)rules.push(item);else rules[index]=item;
            changed=true;
        }
        if(changed)c.saveSettingsDebounced();
    }
    /**
     * 取出流式阶段的成果并删掉它（只能取一次）。
     * 先按「聊天|楼层|记录键」精确找；流式文本与落地文本偶尔会有细微出入（剥离思考块、多一个空格、
     * 标记位置或楼层下标挪了），这时退一步按标记原文 / 提示词内容匹配，别让已经生成好的图白扔。
     */
    function takePregen(id,msg,token){
        if(!pregen.size)return null;
        const chatId=chatKey(context()),floor=Number(id),slot=pregenSlot(chatId,floor,msg,token);
        let hitKey=pregen.has(slot)?slot:null;
        if(!hitKey){
            for(const [k,entry] of pregen){
                if(entry.chat===chatId&&entry.floor===floor&&(entry.raw===token.raw||entry.token?.prompt===token.prompt)){hitKey=k;break;}
            }
        }
        if(!hitKey){
            for(const [k,entry] of pregen){
                if(entry.chat===chatId&&Math.abs(entry.floor-floor)<=1&&(entry.raw===token.raw||entry.token?.prompt===token.prompt)){hitKey=k;break;}
            }
        }
        if(!hitKey)return null;
        const entry=pregen.get(hitKey);
        pregen.delete(hitKey);
        return entry;
    }
    function state(msg,token){return pending.get(msg)?.get(recordKey(msg,token))?.state;}
    function label(msg,token,record){return state(msg,token)|| (failed.get(msg)?.has(recordKey(msg,token))?'重试生成':record?.url?'重新生成':'生成图片');}
    function decorate(id) {
        if(!doc || stopped)return;
        const cfg=settings(),msg=context().chat?.[id];
        if(!msg)return;
        const hasQs=typeof doc.querySelector==='function';
        const mesNode=hasQs?doc.querySelector(`.mes[mesid="${Number(id)}"] .mes_text`):null;
        if(hasQs&&!mesNode)return;
        decorateImages(id,msg,mesNode);
        const slots=mesNode?mesNode.querySelectorAll(':is(.pc-marker-slot,.custom-pc-marker-slot)'):doc.querySelectorAll(`.mes[mesid="${Number(id)}"] .mes_text :is(.pc-marker-slot,.custom-pc-marker-slot)`);
        if(!slots.length)return;
        const tokens=parseImageMarkers(msg.mes,cfg.start,cfg.end);
        slots.forEach((slot,index)=>{
            slot.classList.add('pc-marker-slot');
            const token=tokens[index];if(!token)return;
            const key=recordKey(msg,token);
            const record=msg.extra?.zhikuImages?.[key];
            const vsCount=Array.isArray(record?.versions)?record.versions.length:0;
            const ready=token.raw+'|'+(record?.url||'')+'|'+vsCount;
            if(slot.dataset.pcReady===ready) {
                const b=slot.querySelector('button');if(b){b.disabled=!!state(msg,token);b.textContent=label(msg,token,record);}
                if(record?.url&&cfg.expand&&freshResults.delete(key)){
                    const w=slot.querySelector('.pc-result-collapse');
                    if(w){w.open=true;const h=w.querySelector('summary');if(h)h.textContent='图片 · 点击收起';}
                }
                slot._pcSync?.();
                return;
            }
            slot.dataset.pcReady=ready;
            slot.replaceChildren();
            const makeEl=(tag,cls,text)=>{const e=doc.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;if(tag==='button')e.type='button';return e;};
            const button=makeEl('button','pc-marker-generate');button.title='点击生成，长按编辑提示词';
            button.disabled=!!state(msg,token);button.textContent=label(msg,token,record);
            button.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();if(button._pcHeld)return;void process(Number(id),{manual:true,tokenIndex:index});});
            const edit=()=>editPrompt(id,msg,token,index);
            bindHold(button,edit);
            slot.classList.add('pc-slot-c');
            const menu=makeEl('div','pc-c-menu');menu.hidden=true;
            const more=makeEl('button','pc-c-more','···');more.title='更多：重画、修改提示词、删掉';
            more.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();menu.hidden=!menu.hidden;more.classList.toggle('on',!menu.hidden);});
            const menuItem=(text,hint,fn,cls)=>{const b=makeEl('button','pc-c-item'+(cls?' '+cls:'')),t=makeEl('span','',text),h=makeEl('small','',hint||'');b.append(t,h);b.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();if(!b.disabled)fn(b,t);});return b;};
            const redo=menuItem(record?.url?'重画':'生成图片',record?.url?'同一段提示词再画一次':'',()=>{menu.hidden=true;more.classList.remove('on');void process(Number(id),{manual:true,tokenIndex:index});});
            const editBtn=menuItem('修改提示词','查看或编辑提示词后重画',()=>{menu.hidden=true;more.classList.remove('on');edit();});
            let armed=0;
            const dropBtn=menuItem('删掉这张','连标记一起删',async(b,t)=>{
                if(!armed){t.textContent='再点一次删掉';armed=setTimeout(()=>{armed=0;t.textContent='删掉这张';},3000);holds.add(armed);return;}
                clearTimeout(armed);holds.delete(armed);armed=0;b.disabled=true;t.textContent='删除中…';
                try{await deleteMarkerAndResult(Number(id),msg,token);}catch(e){notify(e?.message||String(e),'error');b.disabled=false;t.textContent='删掉这张';}
            },'pc-c-del');
            if(record?.url){
                button.classList.add('pc-c-hidden');
                const wrapper=makeEl('details','pc-result-collapse');
                const header=makeEl('summary');
                const frame=makeEl('div','pc-c-frame');
                const status=makeEl('div','pc-c-status');status.hidden=true;
                const img=makeEl('img','pc-result-image');img.src=record.url;img.alt='生成图片';img.loading='lazy';img.decoding='async';
                frame.append(img,more,status);
                const vs=Array.isArray(record.versions)?record.versions:[];
                if(vs.length>1){
                    const cur=Math.max(0,vs.findIndex(v=>v.url===record.url));
                    const dots=makeEl('div','pc-c-dots');
                    vs.forEach((v,vi)=>{
                        const dot=makeEl('button','pc-c-dot'+(vi===cur?' on':''));
                        dot.title=`第 ${vi+1}/${vs.length} 版`;
                        dot.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();if(vi!==cur)void switchVersion(Number(id),msg,token,vi);});
                        dots.append(dot);
                    });
                    frame.append(dots);
                    let sx=null,sy=0;
                    img.addEventListener('pointerdown',e=>{sx=e.clientX;sy=e.clientY;});
                    img.addEventListener('pointerup',e=>{if(sx==null)return;const dx=e.clientX-sx,dy=e.clientY-sy;sx=null;if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.5){const to=cur+(dx<0?1:-1);if(vs[to]){img._pcHeld=true;setTimeout(()=>{img._pcHeld=false;},400);void switchVersion(Number(id),msg,token,to);}}});
                }
                wrapper.append(header,frame);
                const folded=makeEl('button','pc-c-folded');
                const foldItem=menuItem('收起图片','',()=>{wrapper.open=!wrapper.open;syncOpen();menu.hidden=true;more.classList.remove('on');});
                const syncOpen=()=>{
                    const isOpen=!!wrapper.open;
                    header.textContent=isOpen?'图片 · 点击收起':'图片 · 点击展开';
                    folded.hidden=isOpen;
                    folded.textContent=vs.length>1?`图片已收起（${vs.length} 版） · 点开`:'图片已收起 · 点开';
                    if(foldItem.firstChild)foldItem.firstChild.textContent=isOpen?'收起图片':'展开图片';
                    if(!isOpen&&!menu.hidden){menu.hidden=true;more.classList.remove('on');}
                };
                folded.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();wrapper.open=true;syncOpen();});
                const fresh=freshResults.delete(key),autoOpen=cfg.expand&&fresh;
                if(autoOpen)wrapper.open=true;
                syncOpen();
                wrapper.addEventListener('toggle',syncOpen);
                img.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();if(!img._pcHeld)preview(id,msg,token,index,record);});
                bindHold(img,edit);
                menu.append(redo,editBtn,foldItem,dropBtn);
                slot.append(button,wrapper,folded,menu);
                slot._pcSync=()=>{const busy=!!button.disabled;status.hidden=!busy;status.textContent=button.textContent;redo.disabled=editBtn.disabled=dropBtn.disabled=busy;syncOpen();};
                slot._pcSync();
            }else{
                const row=makeEl('div','pc-c-row');
                row.append(makeEl('span','pc-c-title','生图标记'),button,more);
                menu.append(editBtn,dropBtn);
                slot.append(row,menu);
                slot._pcSync=()=>{editBtn.disabled=dropBtn.disabled=!!button.disabled;};
                slot._pcSync();
            }

        });
    }
    function recordKey(msg,token){return String(msg.swipe_id??0)+':'+token.index+':'+token.raw;}

    // ───────── 流式预生成 ─────────
    // 回复还在流的时候标记就已经完整出现，这里先把这张图生成掉；
    // 等消息真正落地时，process() 发现这条记录已在手上，就直接复用，不再等。
    // 按「聊天|楼层|标记」存，不按消息对象：宿主落地时可能换掉那个对象，按对象存会对不上、白生成一次。
    const pregen=new Map();          // "chat|floor|swipe:index:raw" -> {state,job,token,image,prompt,error}
    // 本轮生成已派发过的去重集合（takePregen 取走后不删，只在 pregenReset / stop 时清空，防止尾随流式事件重复生图）
    const pregenSeen=new Set();
    function pregenSlot(chat,floor,msg,token){return chat+'|'+floor+'|'+recordKey(msg,token);}
    function pregenSeenKey(chat,token){return chat+'|'+String(token?.prompt||'');}
    /** 剥离推理模型的思考与规划块（<think_xxx>/<thinking>/<thought>/<reasoning>/<plan>/<planning>/<思考> 等），避免误预生成思考草稿里的标记。 */
    function stripThinking(text){
        if(!text||typeof text!=='string')return '';
        let cleaned=text.replace(/<\s*(think[\w-]*|thoughts?|reasoning|reason|cot|inner[_-]?thoughts?|analysis|plann?ing|plans?|思考|思维链?|推理|规划)(?:\s[^>]*)?>[\s\S]*?<\/\s*\1\s*>/gi,'');
        const closeMatch=cleaned.match(/<\/\s*(?:think[\w-]*|thoughts?|reasoning|reason|cot|inner[_-]?thoughts?|analysis|plann?ing|plans?|思考|思维链?|推理|规划)\s*>/i);
        if(closeMatch&&closeMatch.index!==undefined)cleaned=cleaned.slice(closeMatch.index+closeMatch[0].length);
        const openMatch=cleaned.match(/<\s*(?:think[\w-]*|thoughts?|reasoning|reason|cot|inner[_-]?thoughts?|analysis|plann?ing|plans?|思考|思维链?|推理|规划)(?:\s[^>]*)?>/i);
        if(openMatch&&openMatch.index!==undefined)cleaned=cleaned.slice(0,openMatch.index);
        return cleaned;
    }
    /** 流式文本里已经闭合的标记（未闭合的不管：那时提示词还没写完） */
    function closedMarkers(text,cfg){return parseImageMarkers(stripThinking(text),cfg.start,cfg.end);}
    function streamBuffer(){return typeof getStreamingText==='function'?String(getStreamingText()||''):'';}
    function pregenReset(){pregen.clear();pregenSeen.clear();}
    /** 没人来取（生成被打断、消息没落地）的结果不会一直堆着：超过 8 条就丢最早的「已经跑完的」那些，在跑的留着 */
    function pregenPrune(){
        if(pregen.size<=8)return;
        for(const [slot,entry] of pregen){
            if(pregen.size<=8)break;
            if(!entry.job)pregen.delete(slot);
        }
    }
    async function pregenSweep(streamText){
        if(stopped)return 0;
        const cfg=settings();
        if(!cfg.auto||!cfg.stream)return 0;
        const hasExplicit=typeof streamText==='string'&&streamText.length>0;
        const text=hasExplicit?streamText:streamBuffer();
        if(!text.includes(cfg.start))return 0;
        const c=context(),chat=c.chat||[];
        // 流式阶段这条助手消息有时还没进 chat：它会落在 chat.length 这个位置，先按占位对象算好键，
        // 等它真正出现时记录键（swipe 0 + 标记下标 + 标记原文）与楼层都对得上，图不会白生成。
        let floor=chat.length-1,msg=chat[floor];
        if(msg&&msg.is_system)return 0;
        if(!msg||msg.is_user){
            const generating=hasExplicit||c.is_send_press||c.generating||c.streamingProcessor?.isStreaming;
            if(!generating)return 0;
            floor=chat.length;msg={swipe_id:0,mes:''};
        }
        const tokens=closedMarkers(text,cfg);
        if(!tokens.length)return 0;
        const chatId=chatKey(c);
        let fired=0;
        for(const token of tokens){
            const key=recordKey(msg,token),slot=pregenSlot(chatId,floor,msg,token),seenKey=pregenSeenKey(chatId,token);
            if(pregen.has(slot)||pregenSeen.has(seenKey))continue;
            // 同聊天同楼层已按相同提示词发起过预生成也跳过（避免思考块长度变化导致 index 偏移重复请求）
            let dup=false;
            for(const existing of pregen.values()){
                if(existing.chat===chatId&&Math.abs(existing.floor-floor)<=1&&(existing.raw===token.raw||existing.token?.prompt===token.prompt)){dup=true;break;}
            }
            if(dup)continue;
            if(msg.extra?.zhikuImages?.[key])continue;
            if(failed.get(msg)?.has(key))continue;
            pregenSeen.add(seenKey);
            const entry={state:'预生成中…',job:null,token,raw:token.raw,key,floor,chat:chatId};
            pregen.set(slot,entry);
            entry.job=queue.then(async()=>{
                if(stopped)return 0;
                entry.state='生成中…';
                notify('流式预生成：已发送生图请求…','info');
                const meta={msgId:floor,key,swipe:msg.swipe_id,pos:token.index};
                const resolved=typeof expandPrompt==='function'?expandPrompt(token.prompt,meta):token.prompt;
                const prompt=resolved&&typeof resolved==='object'&&resolved.text!==undefined?String(resolved.text):String(resolved??token.prompt);
                const recordPrompt=resolved&&typeof resolved==='object'&&resolved.record!==undefined?String(resolved.record):prompt;
                entry.prompt=recordPrompt;
                entry.image=await generate(prompt,meta);
                if(!stopped)notify('流式预生成：图片已生成，等待消息落地插入','success');
                return 1;
            }).catch(error=>{
                entry.error=error?.message||String(error);
                if(!stopped)notify('流式预生成失败：'+entry.error,'error');
                return 0;
            }).finally(()=>{entry.job=null;});
            queue=entry.job.catch(()=>{});
            pregenPrune();
            fired++;
        }
        return fired;
    }
    function bindHold(el,action){
        let timer=null,start=null;
        const cancel=()=>{if(timer!==null){clearTimeout(timer);holds.delete(timer);timer=null;}};
        el.addEventListener('pointerdown',ev=>{if(ev.button!=null&&ev.button!==0)return;cancel();el._pcHeld=false;start=[ev.clientX,ev.clientY];timer=setTimeout(()=>{holds.delete(timer);timer=null;el._pcHeld=true;if(!stopped)action();},500);holds.add(timer);});
        el.addEventListener('pointermove',ev=>{if(start&&Math.hypot(ev.clientX-start[0],ev.clientY-start[1])>10)cancel();});
        for(const name of ['pointerup','pointercancel','pointerleave'])el.addEventListener(name,cancel);
        el.addEventListener('contextmenu',ev=>{ev.preventDefault();ev.stopPropagation();cancel();el._pcHeld=true;action();});
    }
    function dialog(){const back=doc.createElement('div'),box=doc.createElement('div'),close=doc.createElement('button');back.className='pc-image-preview';box.className='pc-image-dialog';close.type='button';close.textContent='关闭';box.append(close);back.append(box);doc.body.append(back);overlays.add(back);const dismiss=()=>{back.remove();overlays.delete(back);};close.onclick=dismiss;back.onclick=e=>{if(e.target===back)dismiss();};return {box,dismiss};}
    async function deleteResult(id,msg,token){
        if(pending.has(msg))throw new Error('请等本楼生成结束');
        if(context().chat?.[id]!==msg)throw new Error('聊天已变化，请重新操作');
        const records=msg.extra?.zhikuImages,key=recordKey(msg,token),old=records?.[key];
        if(!old)return;
        records[key]={deleted:true};
        try{await context().saveChat();}catch(e){records[key]=old;throw e;}
        decorate(id);
    }
    async function switchVersion(id,msg,token,verIdx){
        if(pending.has(msg))return;
        if(context().chat?.[id]!==msg)return;
        const records=msg.extra?.zhikuImages,key=recordKey(msg,token),rec=records?.[key];
        const vs=Array.isArray(rec?.versions)?rec.versions:[];
        const target=vs[verIdx];
        if(!target?.url)return;
        const prevUrl=rec.url,prevPrompt=rec.prompt;
        rec.url=target.url;if(target.prompt!=null)rec.prompt=target.prompt;
        freshResults.add(key);
        try{await context().saveChat();}catch(e){freshResults.delete(key);rec.url=prevUrl;rec.prompt=prevPrompt;notify(e?.message||String(e),'error');return;}
        decorate(id);
    }
    async function deleteMarkerAndResult(id,msg,token){
        if(pending.has(msg))throw new Error('请等本楼生成结束');
        if(context().chat?.[id]!==msg)throw new Error('聊天已变化，请重新操作');
        const source=String(msg.mes||''),swipe=msg.swipe_id;
        let cut=token.index;
        if(source.slice(cut,cut+token.raw.length)!==token.raw)cut=source.indexOf(token.raw);
        if(cut<0)throw new Error('找不到对应的生图标记');
        const next=(source.slice(0,cut)+source.slice(cut+token.raw.length)).replace(/\n{3,}/g,'\n\n');
        const swipes=Array.isArray(msg.swipes)&&Number.isInteger(swipe)?msg.swipes:null,oldSwipe=swipes?.[swipe];
        const records=msg.extra?.zhikuImages,key=recordKey(msg,token),oldRec=records?.[key];
        msg.mes=next;if(swipes)swipes[swipe]=next;
        if(records&&oldRec)delete records[key];
        try{
            await context().saveChat();
            guardChatScroll(doc);
            context().updateMessageBlock(id,msg);
            decorate(id);
        }catch(e){
            msg.mes=source;if(swipes)swipes[swipe]=oldSwipe;
            if(records&&oldRec)records[key]=oldRec;
            throw e;
        }
    }
    function openImageViewer(src, actions = []) {
        const back=doc.createElement('div'),stage=doc.createElement('div'),img=doc.createElement('img'),bar=doc.createElement('div');
        back.className='pc-image-preview pc-lightbox';
        stage.className='pc-lightbox-stage';
        img.src=src;img.className='pc-lightbox-img';img.alt='预览图片';img.draggable=false;
        bar.className='pc-lightbox-bar';
        let scale=1,tx=0,ty=0,dragging=false,dragStart=null,lastTap=0;
        const pointers=new Map();let pinchStart=null;
        const zoomLabel=doc.createElement('button');zoomLabel.type='button';zoomLabel.className='pc-lb-btn';zoomLabel.title='点击重置缩放';
        const sync=()=>{
            if(scale<=1.01){scale=1;tx=0;ty=0;}
            img.style.transform=`translate3d(${tx}px,${ty}px,0) scale(${scale})`;
            stage.style.cursor=scale>1?(dragging?'grabbing':'grab'):'zoom-in';
            zoomLabel.textContent=Math.round(scale*100)+'%';
        };
        const setScale=(next,cx,cy)=>{
            const clamped=Math.min(5,Math.max(1,Math.round(next*100)/100));
            if(clamped===1){scale=1;tx=0;ty=0;sync();return;}
            if(cx!=null&&cy!=null&&typeof stage.getBoundingClientRect==='function'){
                const rect=stage.getBoundingClientRect();
                const ox=cx-(rect.left+rect.width/2),oy=cy-(rect.top+rect.height/2);
                const ratio=clamped/scale;
                tx=ox-(ox-tx)*ratio;ty=oy-(oy-ty)*ratio;
            }
            scale=clamped;sync();
        };
        const mkBtn=(text,fn,cls='')=>{const b=doc.createElement('button');b.type='button';b.className='pc-lb-btn'+(cls?' '+cls:'');b.textContent=text;b.onclick=fn;return b;};
        const dismiss=()=>{
            if(typeof doc.removeEventListener==='function')doc.removeEventListener('keydown',onKey);
            back.remove();overlays.delete(back);
        };
        const onKey=e=>{
            if(e.key==='Escape')dismiss();
            else if(e.key==='+'||e.key==='=')setScale(scale*1.25);
            else if(e.key==='-')setScale(scale/1.25);
            else if(e.key==='0')setScale(1);
        };
        if(typeof doc.addEventListener==='function')doc.addEventListener('keydown',onKey);
        zoomLabel.onclick=()=>setScale(1);
        const zoomOut=mkBtn('－',()=>setScale(scale/1.3));
        const zoomIn=mkBtn('＋',()=>setScale(scale*1.3));
        const download=doc.createElement('a');download.href=src;download.download='image.png';download.textContent='下载';download.className='pc-lb-btn';
        const close=mkBtn('关闭',dismiss,'pc-lb-close');
        bar.append(zoomOut,zoomLabel,zoomIn,download);
        for(const act of actions){
            bar.append(mkBtn(act.label,()=>act.onClick(dismiss),act.cls||''));
        }
        bar.append(close);
        stage.append(img);
        back.append(stage,bar);
        doc.body.append(back);
        overlays.add(back);
        sync();
        // 滚轮缩放
        stage.addEventListener('wheel',e=>{e.preventDefault();setScale(scale*(e.deltaY<0?1.2:1/1.2),e.clientX,e.clientY);},{passive:false});
        // 双击放大 / 还原
        stage.addEventListener('dblclick',e=>{e.preventDefault();setScale(scale>1.2?1:2.2,e.clientX,e.clientY);});
        // 点击空白处关闭
        stage.addEventListener('click',e=>{if(e.target===stage&&scale<=1)dismiss();});
        // 指针拖拽平移 & 双指捏合缩放
        stage.addEventListener('pointerdown',e=>{
            if(e.button!=null&&e.button!==0)return;
            pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
            if(pointers.size===2){
                const pts=[...pointers.values()];
                pinchStart={dist:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),scale,cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
                dragging=false;
                return;
            }
            // 移动端双击检测
            const now=Date.now();
            if(e.pointerType==='touch'&&now-lastTap<300){lastTap=0;setScale(scale>1.2?1:2.2,e.clientX,e.clientY);return;}
            lastTap=now;
            if(scale>1){
                dragging=true;
                dragStart={x:e.clientX-tx,y:e.clientY-ty};
                stage.setPointerCapture?.(e.pointerId);
                sync();
            }
        });
        stage.addEventListener('pointermove',e=>{
            if(!pointers.has(e.pointerId))return;
            pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
            if(pointers.size===2&&pinchStart){
                const pts=[...pointers.values()];
                const dist=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
                if(pinchStart.dist>0)setScale(pinchStart.scale*(dist/pinchStart.dist),pinchStart.cx,pinchStart.cy);
                return;
            }
            if(dragging&&dragStart&&scale>1){
                tx=e.clientX-dragStart.x;ty=e.clientY-dragStart.y;
                sync();
            }
        });
        const endPtr=e=>{
            pointers.delete(e.pointerId);
            if(pointers.size<2)pinchStart=null;
            if(dragging){dragging=false;dragStart=null;sync();}
        };
        for(const ev of ['pointerup','pointercancel'])stage.addEventListener(ev,endPtr);
        return {dismiss};
    }
    function preview(id,msg,token,index,record){
        openImageViewer(record.url,[
            {label:'编辑 / 重新生成',onClick:dismiss=>{dismiss();editPrompt(id,msg,token,index);}},
            {label:'删除图片',cls:'pc-lb-danger',onClick:async dismiss=>{try{await deleteResult(id,msg,token);dismiss();}catch(e){notify(e.message,'error');}}},
        ]);
    }
    function editPrompt(id,msg,token,index){
        const source=msg.mes,swipe=msg.swipe_id,{box,dismiss}=dialog();
        box.classList.add('pc-c-panel');
        const close=box.firstChild;
        if(close&&close.tagName==='BUTTON'){close.className='pc-c-close';close.textContent='收起';}
        const mk=(tag,cls,text)=>{const e=doc.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;if(tag==='button')e.type='button';return e;};
        const head=mk('div','pc-c-head','修改提示词');
        const labelEl=mk('div','pc-c-label','提示词内容');
        const input=doc.createElement('textarea');input.value=token.prompt;input.rows=6;input.spellcheck=false;
        const record=msg.extra?.zhikuImages?.[recordKey(msg,token)];if(record?.prompt)input.value=record.prompt;
        const send=mk('button','pc-c-btn','按这个出图');
        const remove=mk('button','pc-c-btn danger','仅删图片');
        send.onclick=async()=>{
            if(pending.has(msg))return;
            if(context().chat?.[id]!==msg||msg.mes!==source||msg.swipe_id!==swipe){notify('消息已变化，请重新打开编辑','info');return;}
            const prompt=input.value.trim();if(!prompt)return;
            dismiss();await process(id,{manual:true,tokenIndex:index,promptOverride:prompt});
        };
        remove.disabled=!record?.url;
        remove.onclick=async()=>{try{await deleteResult(id,msg,token);dismiss();}catch(e){notify(e.message,'error');}};
        const acts=mk('div','pc-c-actions');
        if(record?.url)acts.append(remove);
        acts.append(send);
        box.append(head,labelEl,input,acts);
    }
    function decorateImages(id,msg,scope) {
        const imgs=scope?scope.querySelectorAll('img:is(.pc-chat-img,.custom-pc-chat-img)'):doc.querySelectorAll(`.mes[mesid="${Number(id)}"] .mes_text img:is(.pc-chat-img,.custom-pc-chat-img)`);
        for(const img of imgs) {
            img.classList.add('pc-chat-img');
            if(imageBindings.has(img))continue;
            imageBindings.add(img);
            const bar=doc.createElement('div');bar.className='pc-image-actions';
            const view=doc.createElement('button'),remove=doc.createElement('button');
            view.type=remove.type='button';view.textContent='查看';remove.textContent='删除图片';
            const open=()=>openImageViewer(img.src);
            view.onclick=open;img.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();open();});
            remove.onclick=async()=>{
                if(pending.has(msg)){notify('请等本楼生成结束后再删除图片','info');return;}
                if(context().chat?.[id]!==msg)return;
                const source=String(msg.mes),swipe=msg.swipe_id;
                const tags=[...source.matchAll(/<img\b[^>]*>/g)];
                const tag=tags.find(m=>{const holder=doc.createElement('div');holder.innerHTML=m[0];const el=holder.firstElementChild;return el?.getAttribute('src')===img.getAttribute('src') && /(?:^| )pc-chat-img(?: |$)/.test(el.className);});
                if(!tag)return;
                let raw='';try{raw=decodeURIComponent(img.getAttribute('data-pc-marker')||'');}catch{}
                const next=source.slice(0,tag.index)+raw+source.slice(tag.index+tag[0].length);
                const swipes=Array.isArray(msg.swipes)&&Number.isInteger(swipe)?msg.swipes:null,oldSwipe=swipes?.[swipe];
                msg.mes=next;if(swipes)swipes[swipe]=next;
                try {await context().saveChat();guardChatScroll(doc);context().updateMessageBlock(id,msg);decorate(id);}
                catch(e){msg.mes=source;if(swipes)swipes[swipe]=oldSwipe;notify(e.message||String(e),'error');}
            };
            img.addEventListener('contextmenu',e=>{e.preventDefault();bar.hidden=false;remove.focus();});
            bar.append(view,remove);
            let raw='';try{raw=decodeURIComponent(img.getAttribute('data-pc-marker')||'');}catch{}
            if(raw){const details=doc.createElement('details'),summary=doc.createElement('summary'),pre=doc.createElement('pre');summary.textContent='图片提示词';pre.textContent=parseImageMarkers(raw,settings().start,settings().end)[0]?.prompt||raw;details.append(summary,pre);bar.prepend(details);}
            img.after(bar);
        }
    }
    function decorateAll() { if(doc)for(const el of doc.querySelectorAll('.mes[mesid]'))decorate(Number(el.getAttribute('mesid'))); }
    function refresh() {
        if(!doc || stopped)return;
        const cfg=settings();
        for(const el of doc.querySelectorAll('.mes[mesid]')) {
            const id=Number(el.getAttribute('mesid')),msg=context().chat?.[id];
            if(msg && parseImageMarkers(msg.mes,cfg.start,cfg.end).length)context().updateMessageBlock(id,msg);
        }
        decorateAll();
    }
    const chatKey=c=>String(c.getCurrentChatId?.() ?? c.chatId ?? '')+'|'+String(c.characterId ?? '')+'|'+String(c.groupId ?? '');
    async function process(id,{manual=false,tokenIndex=null,promptOverride=null}={}) {
        const c=context(),msg=c.chat?.[id],cfg=settings();
        if(stopped||!msg||msg.is_system||(!manual&&(!cfg.auto||msg.is_user)))return 0;
        const source=String(msg.mes||''),swipe=msg.swipe_id,chat=chatKey(c),all=parseImageMarkers(source,cfg.start,cfg.end);
        if(manual&&tokenIndex===null&&all.length>1){notify('请点击具体提示词旁的生成按钮，一次只生成所选图片','info');decorate(id);return 0;}
        const selected=tokenIndex===null?all:all.filter((_,i)=>i===tokenIndex);
        if(!selected.length){if(manual)notify('没有完整生图标记','info');return 0;}
        const jobs=selected.map(token=>{
            const key=recordKey(msg,token);let map=pending.get(msg);
            if(map?.has(key))return map.get(key).job;
            if(!manual&&(msg.extra?.zhikuImages?.[key]||failed.get(msg)?.has(key)))return Promise.resolve(0);
            if(!map){map=new Map();pending.set(msg,map);}
            const entry={state:'排队中…',job:null};map.set(key,entry);
            const current=()=>!stopped&&chatKey(context())===chat&&context().chat?.[id]===msg&&msg.swipe_id===swipe&&String(msg.mes||'')===source;
            // 流式阶段已经生成过的：等它落地就直接上传写记录，省掉整段等待。
            const ready=takePregen(id,msg,token);
            const job=(ready?.job||ready?.image||ready?.error?Promise.resolve(0):queue).then(async()=>{
                if(!current())return 0;
                entry.state=ready?.image!==undefined?'保存中…':'生成中…';decorate(id);
                try {
                    // $名字$ / JSON 标记在发给 NovelAI 之前处理（带上本楼楼层号与本标记在消息里的起始位置：本聊天库按楼层重放，<外貌变化> 按位置生效）；消息原文不动。
                    // expandPrompt 可以返回字符串，也可以返回 { text, record }（JSON 标记用：text 是原 JSON，record 是可读提示词）。
                    const rawPrompt=promptOverride??msg.extra?.zhikuImages?.[key]?.prompt??token.prompt;
                    const markerMeta={msgId:Number(id),key,swipe,pos:token.index};
                    const resolved=typeof expandPrompt==='function'?expandPrompt(rawPrompt,markerMeta):rawPrompt;
                    const prompt=resolved&&typeof resolved==='object'&&resolved.text!==undefined?String(resolved.text):String(resolved??rawPrompt);
                    const recordPrompt=resolved&&typeof resolved==='object'&&resolved.record!==undefined?String(resolved.record):prompt;
                    // 流式阶段已经出好的图直接用；没有（还在跑就等它跑完，失败了或用户改过提示词就重来）才请求。
                    if(ready?.job)await ready.job.catch(()=>{});
                    const reuse=ready?.image!==undefined&&!promptOverride;
                    if(!reuse)notify('已发送生图请求，正在生成…','info');
                    const image=reuse?ready.image:await generate(prompt,markerMeta);
                    if(!current())return 0;
                    entry.state='保存中…';decorate(id);
                    const {url}=await upload(image,'marker_'+Date.now());if(!current())return 0;
                    if(!url)throw new Error('图片上传未返回地址');
                    const hadExtra=!!msg.extra;msg.extra ||= {};const hadRecords=!!msg.extra.zhikuImages,records=msg.extra.zhikuImages ||= {},old=records[key];
                    const prevVersions=Array.isArray(old?.versions)?old.versions.slice():(old?.url?[{url:old.url,prompt:old.prompt||'',at:0}]:[]);
                    const nextVersions=[...prevVersions.filter(v=>v?.url&&v.url!==String(url)),{url:String(url),prompt:recordPrompt,at:Date.now()}].slice(-10);
                    freshResults.add(key);records[key]={url:String(url),prompt:recordPrompt,versions:nextVersions};
                    try{await c.saveChat();}catch(e){freshResults.delete(key);if(old)records[key]=old;else delete records[key];if(!hadRecords&&!Object.keys(records).length)delete msg.extra.zhikuImages;if(!hadExtra&&!Object.keys(msg.extra).length)delete msg.extra;throw e;}
                    failed.get(msg)?.delete(key);
                    notify(reuse?'已插入流式预生成图片':'图片生成完成','success');
                    return 1;
                }catch(e){let errors=failed.get(msg);if(!errors){errors=new Set();failed.set(msg,errors);}errors.add(key);notify(e.message||String(e),'error');return 0;}
            }).finally(()=>{map.delete(key);if(!map.size)pending.delete(msg);if(current())decorate(id);});
            entry.job=job;queue=job.catch(()=>{});return job;
        });
        decorate(id);return (await Promise.all(jobs)).reduce((a,b)=>a+b,0);
    }
    return {settings,syncRegex,process,decorate,decorateAll,refresh,pregenSweep,pregenReset,
        stop(){stopped=true;freshResults.clear();pregenReset();for(const timer of holds)clearTimeout(timer);holds.clear();for(const el of overlays)el.remove();overlays.clear();if(doc)doc.querySelectorAll('.pc-image-actions').forEach(el=>el.remove());},
        idle(){return queue;}};
}

const __mod_marker=createMarkerController({
        context:()=>SillyTavern.getContext(),getData:__mod_store.getData,expandPrompt:(prompt,meta)=>__mod_chars.expandMarkerPrompt(prompt,meta),getStreamingText:()=>{const c=SillyTavern.getContext();const live=c.streamingProcessor?.messageText;if(typeof live==="string"&&live)return live;const chat=DOC.getElementById("chat");let node=chat?.lastElementChild;while(node&&!(node.classList?.contains("mes")&&node.hasAttribute("mesid")))node=node.previousElementSibling;const body=node?.querySelector(".mes_text");if(!body)return "";if(!body.querySelector(".pc-marker-slot,.pc-image-actions"))return body.textContent||"";const clone=body.cloneNode(true);clone.querySelectorAll(".pc-marker-slot,.pc-image-actions").forEach(el=>el.remove());return clone.textContent||"";},document:DOC,
        generate:async (prompt,meta)=>{
            const d=__mod_store.getData();
            const plan=__mod_chars.planMarker(prompt,meta);
            const base=plan?plan.base:prompt;
            const {positive,negative}=__mod_engine.composeStudio({pos:__mod_model.mergeTags(d.active?__mod_model.ticketString(d,d.active):'',base),neg:[d.active?__mod_model.ticketNeg(d,d.active):'',d.options.chatNegative||''].filter(Boolean).join(', ')});
            let finalPositive=positive;
            let finalNegative=negative;
            let chars=plan?plan.characters.map(entry=>({prompt:entry.caption,uc:entry.uc||'',...(entry.center?{center:entry.center}:{}) })):[];
            let width;
            let height;
            if(plan){
                const nai=__mod_nai.settings();
                if(String(nai.novelaimode)==='nai-diffusion-3'||nai.naiMode==='tavern'){
                    finalPositive=__mod_model.mergeTags(positive,...chars.map(entry=>entry.prompt));
                    finalNegative=__mod_model.mergeTags(negative,...chars.map(entry=>entry.uc).filter(Boolean));
                    chars=[];
                }
                const swapped=swapSizeForOrientation(plan.size,Number(nai.novelai_width),Number(nai.novelai_height));
                if(swapped.width){ width=swapped.width; height=swapped.height; }
            }
            const bound=[...new Set([...__mod_chars.currentCast().filter(x=>x.on).map(x=>x.char.charRef),...(plan?plan.charRefs:[])].filter(id=>id&&d.charRefGroups?.[id]))];
            const image=await __mod_engine.generateFull({positive:finalPositive,negative:finalNegative,chars,width,height,director:bound.length?await __mod_engine.charRefs(bound):undefined});
            __mod_engine.afterChatImage();
            return image;
        },
        upload:__mod_store.uploadImage,notify:(message,level)=>{const t=P.toastr||window.toastr||globalThis.toastr;const lv=level||'info';console.info('[智库 · 标记生图]',lv,message);if(t&&typeof t[lv]==='function'){t[lv](message,'智库 · 标记生图',{timeOut:lv==='error'?6000:3500});}else{const el=DOC.createElement('div');el.textContent='智库 · '+message;el.style.cssText='position:fixed;top:16px;right:16px;z-index:45000;padding:10px 14px;border-radius:8px;background:rgba(20,24,34,.92);color:#fff;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,.35);pointer-events:none';pcMount(el);setTimeout(()=>el.remove(),3500);}}
    });
let pcManualUpdate = null;
const __mod_ui = (() => {
/**
 * 画师库界面：生图 / 画师库 / 氛围 / 共享 / 设置，切换画师串的抽屉，批量生成例图。
 */
const saveSettingsDebounced = __shim.saveSettingsDebounced;
const { getData, commit, onChange, imgUrl, fileToDataUrl, deleteImageFile, urlToDataUrl, shrinkDataUrl, replaceData, uploadImage } = __mod_store;
const M = __mod_model;
const E = __mod_engine;
const L = __mod_lobby;
const T = __mod_translate;
const N = __mod_nai;
const C = __mod_chars;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $q = (sel, root = document) => root.querySelector(sel);

const ui = {
    view: 'studio',          // studio | book | vibe | lobby | batch | artist | group
    detailId: null,
    backTo: 'book',
    bookTab: 'groups',       // groups | artists
    bookFilter: 'all',       // all | fav | <collectionId>
    search: '',
    strOpen: {},
    studio: { loaded: false, pos: '', neg: '', lastExtra: '', prompt: '', promptEn: '', transErr: '', expand: true, scene: '', sceneOn: true, sceneEn: '', sceneSrc: '', sceneExpand: false, sceneBusy: false, busy: false, result: null, sent: null, open: {} },
    naiTest: null,
    setOpen: {},
    castTab: 'char', castSearch: '', castTop: 'chars', wardFilter: 'all', wardSearch: '', outfit: null, charKey: '', charBusy: '', addText: { app: '', out: '' },
    showKey: false,
    lobby: { sort: 'new', tag: '', tag2: '', kind: '', q: '', items: [], total: 0, loading: false, error: '', tags: [], mine: false },
    batch: { text: '', rating: 'sfw', shot: 'random', skipExisting: true, sharePrompt: false, state: null },
    sample: { rating: 'sfw', shots: new Set(['random']) },
    selecting: false, picked: new Set(),
    busyRefs: new Set(),
};

let root = null;

// ═════════════════════ 小组件 ═════════════════════

const seal = (txt = '', cls = '') => `<span class="pc-seal ${cls}" aria-hidden="true">${esc(txt)}</span>`;
const notch = () => `<div class="pc-notch" aria-hidden="true"><i></i><i></i></div>`;
const label = t => `<div class="pc-label">${esc(t)}</div>`;
function thumb(img, { cls = '', showNsfw = false } = {}) {
    if (!img) return `<div class="pc-thumb pc-thumb-empty ${cls}"></div>`;
    const hide = img.nsfw && !showNsfw;
    return `<div class="pc-thumb ${cls} ${hide ? 'pc-nsfw-hide' : ''}" data-act="viewimg" data-src="${esc(imgUrl(img))}">
        ${hide ? '<span class="pc-nsfw-note">NSFW · 点开</span>' : `<img src="${esc(imgUrl(img))}" loading="lazy" alt="">`}
        <span class="pc-tag-mini">${img.nsfw ? 'NSFW' : 'SFW'}</span></div>`;
}
const refAttr = ref => `data-type="${ref.type}" data-id="${esc(ref.id)}"`;

function settingsST() { return N.settings(); }
const zSettings = () => { try { return SillyTavern.getContext().extensionSettings['st-chatu8'] || null; } catch { return null; } };

// ═════════════════════ 外框 ═════════════════════

function openWindow(view) {
    if (!view && !N.isReady()) view = 'settings';
    if (!root) {
        root = DOC.createElement('div');
        root.id = 'pc-root';
        root.className = 'pc-overlay';
        pcMount(root);
        root.addEventListener('click', onClick);
        root.addEventListener('input', onInput);
        root.addEventListener('change', onChangeEv);
        root.addEventListener('pointerdown', onPointerDown);
        root.addEventListener('keydown', ev => {
            // 电脑：回车加、Shift+回车换行；手机（触屏）：回车就是换行，点「加」才加
            const touch = P.matchMedia?.('(pointer: coarse)').matches;
            const m = ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && !touch && ev.target.dataset?.enter?.match(/^addpair-(\w+)$/);
            if (m) { ev.preventDefault(); charAction('addpair', { dataset: { where: m[1] } }); }
        });
        for (const t of ['pointerup', 'pointercancel', 'pointermove', 'scroll']) root.addEventListener(t, cancelLongPress, true);
        root.addEventListener('contextmenu', ev => { if (ev.target.closest?.('[data-lp]')) ev.preventDefault(); });
        root.addEventListener('toggle', ev => {
            const f = ev.target.closest?.('[data-fold]'); if (f) ui.studio.open[f.dataset.fold] = f.open;
            const g = ev.target.closest?.('[data-sfold]'); if (g) ui.setOpen[g.dataset.sfold] = g.open;
        }, true);
        onChange(() => { if (root?.classList.contains('open')) render(); });
    }
    if (view) ui.view = view;
    root.classList.add('open');
    DOC.body.classList.add('pc-lock');
    render();
    void refreshQuota(false);
    if (ui.view === 'lobby' && !ui.lobby.items.length) loadLobby();
}
function closeWindow() {
    root?.classList.remove('open');
    DOC.body.classList.remove('pc-lock');
}

const uiQuota = { state: 'idle', label: '', note: '', at: 0 };
function quotaBadgeText() {
    if (!N.isReady()) return '未配置 Key';
    if (uiQuota.state === 'loading') return '额度查询中…';
    if (uiQuota.state === 'ok' && uiQuota.label) return uiQuota.label + ' ↻';
    return '查额度 ↻';
}
function syncQuotaBadge() {
    const el = root?.querySelector('#pc-quota-badge');
    if (!el) return;
    el.textContent = quotaBadgeText();
    el.title = uiQuota.note ? `${uiQuota.note}（点击重试）` : '点击刷新剩余额度';
}
async function refreshQuota(force = false) {
    if (!N.isReady()) { uiQuota.state = 'idle'; uiQuota.label = ''; uiQuota.note = '请先在设置中填写 Key'; syncQuotaBadge(); return; }
    if (!force && uiQuota.state === 'ok' && Date.now() - uiQuota.at < 30000) { syncQuotaBadge(); return; }
    if (uiQuota.state === 'loading') return;
    uiQuota.state = 'loading'; uiQuota.note = ''; syncQuotaBadge();
    const res = await N.fetchQuota();
    if (res.ok) {
        uiQuota.state = 'ok'; uiQuota.label = res.label; uiQuota.note = res.detail || ''; uiQuota.at = Date.now();
    } else {
        uiQuota.state = 'err'; uiQuota.label = ''; uiQuota.note = res.note || '查询失败';
    }
    syncQuotaBadge();
}
const pcHist = createHistoryStore({ idb: P.indexedDB || globalThis.indexedDB, maxItems: 2000 });
void pcHist.load().then(() => { if (ui.view === 'studio' && root?.isConnected) render(); });
function render() {
    if (!root) return;
    const d = getData();
    const body = root.querySelector('.pc-body');
    const scroll = body ? body.scrollTop : 0;
    const navs = [['studio', '生图'], ['comic', '漫画'], ['book', '画师库'], ['vibe', '氛围'], ['cast', '角色'], ['lobby', '共享']];
    const mainView = ['artist', 'group', 'batch'].includes(ui.view) ? 'book' : ['charedit', 'outfit', 'chatlib', 'charhist'].includes(ui.view) ? 'cast' : ui.view;
    root.innerHTML = `
    <div class="pc-shell">
      <header class="pc-head">
        <div class="pc-head-card">
          <div>
            <div class="pc-title">智库</div>
            <button type="button" id="pc-quota-badge" data-act="refreshquota" title="${esc(uiQuota.note ? uiQuota.note + '（点击重试）' : '点击刷新剩余额度')}" style="margin-top:2px;padding:1px 7px;border-radius:999px;border:1px solid var(--pc-dash,rgba(128,128,128,.35));background:transparent;color:var(--pc-ink-soft,inherit);font-size:11px;line-height:1.5;cursor:pointer">${esc(quotaBadgeText())}</button>
          </div>
          <button class="pc-head-ticket" title="正文生图用的画师串，点一下切换" data-act="switcher">
            <small class="pc-head-lab">正文画师串${d.oneShot ? ' · 只用一次' : ''}</small>
            <span>${esc(M.ticketName(d, d.active) || '没选，点这里')}</span><b class="pc-head-caret">▾</b>
          </button>
          <button class="pc-icon-btn ${ui.view === 'settings' ? 'on' : ''}" data-act="nav" data-view="settings" aria-label="设置">${SYM.gear}</button>
          <button class="pc-icon-btn" data-act="close" aria-label="关闭">${ICON.close}</button>
        </div>
        <nav class="pc-nav"><span class="pc-nav-ind" aria-hidden="true"></span>${navs.map(([k, t]) => `<button class="pc-pill ${mainView === k ? 'on' : ''}" data-act="nav" data-view="${k}">${t}</button>`).join('')}</nav>
      </header>
      <main class="pc-body"><div class="pc-page ${pageAnim(mainView)}">${VIEWS[ui.view]?.(d) || ''}</div></main>
    </div>`;
    const nb = root.querySelector('.pc-body');
    if (nb) nb.scrollTop = scroll;
    // 导航底色从上一个位置滑过来
    const ind = root.querySelector('.pc-nav-ind'), on = root.querySelector('.pc-nav .pc-pill.on');
    if (ind && on) {
        const to = { left: on.offsetLeft, width: on.offsetWidth };
        const from = render.ind || to;
        ind.style.transition = 'none'; ind.style.left = from.left + 'px'; ind.style.width = from.width + 'px';
        ind.style.opacity = ui.view === 'settings' ? '0' : '1';
        requestAnimationFrame(() => { ind.style.transition = ''; ind.style.left = to.left + 'px'; ind.style.width = to.width + 'px'; });
        render.ind = to;
    }
    // 切换画师串时盖个章
    if (ui.stamp) { root.querySelectorAll('.pc-use.on').forEach(b => b.classList.add('stamp')); ui.stamp = false; }
}

/** 换页动画：只在页面真的换了时才动 */
const NAV_ORDER = ['studio', 'book', 'vibe', 'cast', 'lobby', 'settings'];
const SUB_VIEWS = ['artist', 'group', 'batch', 'charedit', 'outfit'];
function pageAnim(mainView) {
    const prev = pageAnim.last;
    pageAnim.last = ui.view;
    if (!prev || prev === ui.view) return '';
    if (SUB_VIEWS.includes(ui.view) && !SUB_VIEWS.includes(prev)) return 'push';
    if (SUB_VIEWS.includes(prev) && !SUB_VIEWS.includes(ui.view)) return 'pop';
    if (SUB_VIEWS.includes(prev) && SUB_VIEWS.includes(ui.view)) return 'push';
    return NAV_ORDER.indexOf(ui.view) > NAV_ORDER.indexOf(prev) ? 'from-right' : 'from-left';
}

// ═════════════════════ 生图台 ═════════════════════

const SIZE_PRESETS = [[832, 1216, '竖 832×1216'], [1216, 832, '横 1216×832'], [1024, 1024, '方 1024×1024'], [1024, 1536, '大竖 1024×1536'], [1536, 1024, '大横 1536×1024'], [512, 768, '小竖 512×768']];

/** 生图页第一次打开：读上次的内容；没有就用当前画师串 */
function loadStudio() {
    const st = ui.studio;
    if (st.loaded) return;
    const d = getData();
    const saved = d.studio || {};
    st.pos = saved.pos ?? (d.active ? M.ticketString(d, d.active) : '');
    st.neg = saved.neg ?? '';
    st.lastExtra = saved.lastExtra || '';
    st.lastNeg = saved.lastNeg || '';
    st.scene = saved.scene || '';
    st.sceneOn = saved.sceneOn !== false;
    st.sceneEn = saved.sceneEn || '';
    st.sceneSrc = saved.sceneSrc || '';
    st.sceneExpand = !!saved.sceneExpand;
    st.loaded = true;
}
function saveStudio() {
    const d = getData();
    const st = ui.studio;
    d.studio = { pos: st.pos, neg: st.neg, lastExtra: st.lastExtra, lastNeg: st.lastNeg || '', scene: st.scene || '', sceneOn: st.sceneOn !== false, sceneEn: st.sceneEn || '', sceneSrc: st.sceneSrc || '', sceneExpand: !!st.sceneExpand };
    commit({ silent: true });
}
function applyArtistToStudio(ref) {
    const d = getData();
    const st = ui.studio;
    const t = M.resolveTicket(d, ref);
    if (!t) return;
    st.pos = M.replaceArtists(st.pos, M.ticketString(d, ref), st.lastExtra);
    st.lastExtra = t.type === 'group' ? (t.item.extra || '') : '';
    const neg = M.ticketNeg(d, ref);
    const drop = new Set(M.tokenize(st.lastNeg || '').map(x => x.text.toLowerCase()));
    st.neg = M.mergeTags(neg, M.tokenize(st.neg).filter(x => !drop.has(x.text.toLowerCase())).map(x => x.raw || x.text).join(', '));
    st.lastNeg = neg;
    saveStudio();
}
/** 固定提示词：有中文的先让 AI 转成标签，转过一次就记住，中文改了才重新转 */
function pcV5Zh() { try { const n = N.settings(); return String(n.novelaimode || '').includes('nai-diffusion-5') && String(n.v5Chinese) !== 'false'; } catch { return false; } }
function sceneZh() { return !pcV5Zh() && T.hasChinese(ui.studio.scene || ''); }
function sceneReady() { const st = ui.studio; return !sceneZh() || !!(String(st.sceneEn || '').trim() && st.sceneSrc === String(st.scene || '').trim()); }
function sceneStateText() { return sceneReady() ? '有中文，实际发的是下面 AI 转好的英文标签。' : ui.studio.sceneEn ? '中文改过了：生成时会先用 AI 重新转成标签。' : '有中文，NovelAI 看不懂：生成时会先用 AI 转成标签，转一次就记住。'; }
function sceneTags() {
    const st = ui.studio;
    if (st.sceneOn === false || !String(st.scene || '').trim()) return '';
    if (!sceneZh()) return st.scene;
    return sceneReady() ? st.sceneEn : '';
}
async function translateScene() {
    const st = ui.studio;
    st.sceneBusy = true; render();
    try {
        st.sceneEn = await T.translateToTags(st.scene, { expand: !!st.sceneExpand });
        st.sceneSrc = String(st.scene || '').trim();
        saveStudio();
    } finally { st.sceneBusy = false; }
}
function studioParts() { return { pos: ui.studio.pos, neg: ui.studio.neg, scene: sceneTags() }; }
function previewHtml(s) {
    const c = E.composeStudio(studioParts(), s);
    const wait = ui.studio.sceneOn !== false && String(ui.studio.scene || '').trim() && !sceneReady();
    return { pos: esc(c.positive) + (wait ? '<br><i class="pc-dim">＋ 固定提示词（有中文，生成时先转成标签，放在质量词前面）</i>' : ''), neg: esc(c.negative), aqt: c.aqt, ucp: c.ucp };
}

function ucpOptions(s) {
    const v5 = String(s.novelaimode || '').includes('nai-diffusion-5');
    const o = [['', '不加'], ['custom', '自定义'], ...normalizeUcpPresets(s.UCP_presets).map(p => [UCP_PRESET_PREFIX + p.id, '预设 · ' + p.name]), ['Heavy', '重（Heavy）'], ['Light', '轻（Light）']];
    if (v5 || ['nai-diffusion-3', 'nai-diffusion-4-5-full'].includes(s.novelaimode)) o.push(['Human Focus', '人物（Human Focus）']);
    if (v5 || s.novelaimode === 'nai-diffusion-4-5-full') o.push(['Furry Focus', '兽人（Furry Focus）']);
    return o;
}

/** 折叠栏：标题旁边显示现在的内容 */
function fold(key, title, summary, body) {
    const open = ui.studio.open[key];
    return `<details class="pc-fold" data-fold="${key}" ${open ? 'open' : ''}><summary><b>${esc(title)}</b><i>${esc(summary)}</i></summary><div class="pc-fold-in">${body}</div></details>`;
}

function paramFields(s, { withSize = false } = {}) {
    const w = Number(s.novelai_width) || 832, h = Number(s.novelai_height) || 1216;
    return `<div class="pc-grid4">
        ${withSize ? `<label class="pc-field span4"><span>尺寸</span>
          <select data-st="size">${SIZE_PRESETS.map(([pw, ph, t]) => `<option value="${pw}x${ph}" ${pw === w && ph === h ? 'selected' : ''}>${t}</option>`).join('')}
          ${SIZE_PRESETS.some(([pw, ph]) => pw === w && ph === h) ? '' : `<option selected value="${w}x${h}">自定义 ${w}×${h}</option>`}</select></label>` : ''}
        <label class="pc-field span2"><span>步数</span><input type="number" data-st="novelai_steps" value="${esc(s.novelai_steps)}"></label>
        <label class="pc-field span2"><span>种子（0 = 随机）</span><input type="number" data-st="novelai_seed" value="${esc(s.novelai_seed)}"></label>
        <label class="pc-field span4"><span>采样器</span><select data-st="novelai_sampler">${N.SAMPLERS.map(([v, t]) => `<option value="${v}" ${v === s.novelai_sampler ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="pc-field span2"><span>噪声表</span><select data-st="Schedule">${N.SCHEDULES.map(([v, t]) => `<option value="${v}" ${v === s.Schedule ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="pc-field span2"><span>CFG 修正（一般 0）</span><input type="number" step="0.01" data-st="cfg_rescale" value="${esc(s.cfg_rescale)}"></label>
      </div>
      <label class="pc-switch"><input type="checkbox" data-st-check="nai3Variety" ${String(s.nai3Variety) === 'true' ? 'checked' : ''}><span></span>多样性加强（Variety+）<small>画面更多变化，偶尔会乱</small></label>`;
}

/** 没写 artist: 的画师名：开头一串名字（遇到普通词就停），加上画师库里已有的名字 */
function guessBareArtists(d, text) {
    const GENERAL = /^(\d+(boy|girl|other)s?|solo|male|female|nsfw|sfw|rating:.*|year \d{4}|\d{4}|newest|oldest|recent|early|mid|late|masterpiece|absurdres|highres|lowres|very aesthetic|aesthetic|no text|artist collaboration|.*quality.*|ultra[ -_]?detailed)$/i;
    const nameLike = t => !/\s/.test(t) || /^[^\s()]+ \((?!medium|style)[^()]+\)$/i.test(t);
    const out = [];
    let lead = true;
    for (const t of M.tokenize(text)) {
        if (t.isArtist) continue;
        const name = t.text.trim();
        const known = !!M.findArtistByTag(d, 'artist:' + name);
        if (lead && (GENERAL.test(name) || !nameLike(name))) lead = false;
        if ((lead || known) && !GENERAL.test(name) && !out.includes(name)) out.push(name);
    }
    return out;
}
function addArtistPrefix(text, names) {
    let s = String(text || '');
    for (const n of names) {
        const e = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        s = s.replace(new RegExp('(^|[,{\\[]|::)(\\s*)(' + e + ')(?=\\s*(?:,|::|[}\\]]|$))', 'g'), '$1$2artist:$3');
    }
    return s;
}

const ctx = () => P.SillyTavern?.getContext?.() || {};
const COMIC_FONT_SIZES = { xs: 'clamp(7px,2.2cqw,10px)', sm: 'clamp(8px,2.7cqw,12px)', md: 'clamp(10px,3.3cqw,14.5px)', lg: 'clamp(12px,4cqw,17px)', off: '' };
function comicOpts(d = getData()) {
    const o = d.options.comic ||= {};
    return {
        monochrome: o.monochrome !== false,
        pages: String(o.pages || 'auto'),
        panels: String(o.panels || '3-4'),
        size: String(o.size || '832x1216'),
        bubble: String(o.bubble || 'overlay'),
        fontSize: String(o.fontSize || 'sm'),
        styleRef: String(o.styleRef || ''),
        extraReq: String(o.extraReq || ''),
    };
}
function comicStyleOptions(d) {
    const groups = Object.values(d.groups || {}).map(g => ({ val: 'group:' + g.id, name: g.name || '未命名画师组', kind: '画师组' }));
    const artists = Object.values(d.artists || {}).map(a => ({ val: 'artist:' + a.id, name: String(a.tag || '').replace(/^artist:/, ''), kind: '单画师' }));
    return { groups, artists };
}
function resolveComicStyle(d, co) {
    if (co.styleRef) {
        const [type, id] = co.styleRef.split(':');
        if (type && id && M.resolveTicket(d, { type, id })) {
            return { str: M.ticketString(d, { type, id }), neg: M.ticketNeg(d, { type, id }) };
        }
    }
    return { str: d.active ? M.ticketString(d, d.active) : '', neg: d.active ? M.ticketNeg(d, d.active) : '' };
}
/** 汇总当前楼层的全部角色完整外貌（本聊天实时档案优先 + 全局出场角色），喂给分镜 AI */
function buildComicCastText(mesId) {
    const lines = [];
    const seen = new Set();
    const add = (name, aliases, look, outfit, nl) => {
        const cleanName = String(name || '').trim();
        if (!cleanName) return;
        const key = cleanName.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        const aliasTxt = Array.isArray(aliases) && aliases.length ? `（别名：${aliases.join('、')}）` : '';
        const tags = [look, outfit].map(x => String(x || '').trim()).filter(Boolean).join(', ');
        const desc = [tags, nl ? `自然语言外貌：${nl}` : ''].filter(Boolean).join('；') || '（未登记外貌，请严格按正文描写）';
        lines.push(`- ${cleanName}${aliasTxt}：${desc}`);
    };
    try {
        const globals = C.allChars?.() || [];
        const byName = new Map(globals.map(ch => [String(ch.name || '').trim(), ch]));
        const floorEntries = C.chatStateAt?.(mesId) || [];
        for (const entry of floorEntries) {
            const g = byName.get(String(entry.name || '').trim());
            const look = C.tagText?.(entry.appearance) || (g ? C.lookTags?.(g) : '');
            const outfit = entry.outfitMode === 'fixed' ? (C.tagText?.(entry.outfit) || (g ? C.tagText?.(C.currentOutfit?.(g)?.tags) : '')) : '';
            add(entry.name, entry.aliases, look, outfit, entry.nl || g?.nl || '');
        }
        for (const item of C.currentCast?.() || []) {
            const ch = item?.char;
            if (!ch) continue;
            if (!item.on && !(ch.appearance || []).length && !ch.canonOn) continue;
            const look = C.lookTags?.(ch) || C.tagText?.(ch.appearance);
            const outfit = ch.outfitMode === 'fixed' ? C.tagText?.(C.currentOutfit?.(ch)?.tags) : '';
            add(ch.name, ch.aliases, look, outfit, ch.nl || '');
        }
    } catch (e) { console.warn('[智库 · 漫画] 读取角色资料失败', e); }
    return lines.join('\n');
}
function viewComic(d) {
    const co = comicOpts(d);
    const { groups, artists } = comicStyleOptions(d);
    const chat = ctx()?.chat || [];
    const drawnFloors = chat.filter(m => m?.extra?.zhikuComic?.pages?.length).length;
    const tavernWarn = N.settings().naiMode === 'tavern'
        ? '<div class="pc-banwarn pc-mt-s">⚠ 当前为「用酒馆里的 key」，不支持分角色定位（会自动降级合并到主提示词）；推荐改成「填我的 key」或第三方站点以获得最佳漫画台分格效果。</div>'
        : '';
    return `
    <section class="pc-card pc-pad">
      <div class="pc-row-between"><h2 class="pc-h2" style="margin:0">漫画（核心版）</h2><button class="pc-btn dark" data-act="opencomicbook">📖 翻看本聊天漫画书${drawnFloors ? `（${drawnFloors} 楼）` : ''}</button></div>
      <div class="pc-dim small pc-mt-s">在聊天任意一楼点右上角 📖「画成漫画」，会先剥离状态栏与思考块、带入本聊天和全局角色完整外貌，按漫画台 @page/@panel/@character 协议逐页分角色出图（若该楼已自带 &lt;image&gt;@page…&lt;/image&gt; 则直接画）；不修改正文，不注入酒馆预设。</div>
      ${tavernWarn}
    </section>
    <section class="pc-card pc-pad pc-mt">
      <b>漫画画面与分镜设置</b>
      <div class="pc-seg pc-mt-s">
        <button class="${co.monochrome ? 'on' : ''}" data-act="comicopt" data-k="monochrome" data-v="1">黑白网点日漫</button>
        <button class="${!co.monochrome ? 'on' : ''}" data-act="comicopt" data-k="monochrome" data-v="0">彩色漫画</button>
      </div>
      <div class="pc-grid2 pc-mt-s" style="gap:8px">
        <label class="pc-field"><span>每楼画几页</span><select class="pc-input" data-comicopt="pages">
          ${[['auto', '自动（按剧情长短 1~5 页）'], ['1', '1 页'], ['2', '2 页'], ['3', '3 页'], ['4', '4 页'], ['6', '6 页'], ['8', '8 页']].map(([v, t]) => `<option value="${v}" ${co.pages === v ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
        <label class="pc-field"><span>每页几格</span><select class="pc-input" data-comicopt="panels">
          ${[['1-2', '1–2 格（大格精细）'], ['3-4', '3–4 格（推荐）'], ['5-6', '5–6 格（紧凑）']].map(([v, t]) => `<option value="${v}" ${co.panels === v ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
        <label class="pc-field"><span>页面尺寸（跨页自动横图）</span><select class="pc-input" data-comicopt="size">
          ${[['832x1216', '竖页 832×1216（推荐）'], ['1216x832', '横页 1216×832'], ['1024x1024', '方页 1024×1024']].map(([v, t]) => `<option value="${v}" ${co.size === v ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
        <label class="pc-field"><span>对白显示</span><select class="pc-input" data-comicopt="bubble">
          ${[['overlay', '插件本地叠字（推荐，无乱码）'], ['off', '不要对白（纯画面）']].map(([v, t]) => `<option value="${v}" ${co.bubble === v ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
        <label class="pc-field"><span>叠字字号</span><select class="pc-input" data-comicopt="fontSize">
          ${[['xs', '特小'], ['sm', '小（默认）'], ['md', '中'], ['lg', '大']].map(([v, t]) => `<option value="${v}" ${co.fontSize === v ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
      </div>
      <label class="pc-field pc-mt-s"><span>漫画画风（默认跟正文画师串）</span><select class="pc-input" data-comicopt="styleRef">
        <option value="">跟正文画师串走</option>
        ${groups.length ? `<optgroup label="画师组">${groups.map(g => `<option value="${esc(g.val)}" ${co.styleRef === g.val ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</optgroup>` : ''}
        ${artists.length ? `<optgroup label="单个画师">${artists.map(a => `<option value="${esc(a.val)}" ${co.styleRef === a.val ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</optgroup>` : ''}
      </select></label>
      <label class="pc-field pc-mt-s"><span>给 AI 的额外改编要求（可空）</span><textarea class="pc-textarea small" data-comicopt="extraReq" placeholder="比如：多用人物面部特写、情感细腻、留白多一点…">${esc(co.extraReq)}</textarea></label>
    </section>
    <div style="height:24px"></div>`;
}

const comicBusyFloors = new Set();
async function adaptFloorToComic(mesId, { onlyPageIdx = null, forceReadapt = false, resumeOnly = false } = {}) {
    const c = ctx(), msg = c?.chat?.[mesId];
    if (!msg || msg.is_system) { toastr.warning('这一楼不能画成漫画', '漫画'); return; }
    if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '漫画'); return; }
    if (comicBusyFloors.has(mesId)) { toastr.info('这一楼正在生成漫画，请稍等', '漫画'); return; }
    const d = getData(), co = comicOpts(d);
    const markerCfg = __mod_marker.settings?.() || {};
    comicBusyFloors.add(mesId);
    renderFloorComic(mesId, onlyPageIdx != null ? `准备重画第 ${onlyPageIdx + 1} 页…` : resumeOnly ? '继续绘制未完成页…' : '改编分镜中…');
    try {
        let store = msg.extra?.zhikuComic;
        const needAdapt = !resumeOnly && (onlyPageIdx == null ? (forceReadapt || !store?.pages?.length) : !store?.pages?.[onlyPageIdx]);
        if (needAdapt) {
            let pages = [];
            const nativeBlocks = !forceReadapt ? extractComicBlocks(msg.mes) : [];
            if (nativeBlocks.length) {
                pages = nativeBlocks
                    .map((b, i) => parseComicSectionPage(b.inner, { plan: b.plan, id: `pg_${i + 1}` }))
                    .filter(p => p.ok);
            }
            if (!pages.length) {
                const story = extractComicStory(msg.mes, { startTag: markerCfg.start, endTag: markerCfg.end }).slice(0, 12000);
                if (!story.trim()) throw new Error('这一楼去掉状态栏和思考块后没有可用的正文内容');
                const cast = buildComicCastText(mesId);
                let before = '';
                for (let i = mesId - 1; i >= 0; i--) {
                    const pm = c.chat?.[i];
                    if (!pm || pm.is_system) continue;
                    const prevPages = pm.extra?.zhikuComic?.pages;
                    if (prevPages?.length && prevPages[prevPages.length - 1]?.raw) {
                        before = prevPages[prevPages.length - 1].raw;
                        break;
                    }
                    const prevStory = extractComicStory(pm.mes, { startTag: markerCfg.start, endTag: markerCfg.end });
                    if (prevStory) { before = `上一楼（${pm.name || (pm.is_user ? 'User' : 'Char')}）：${prevStory.slice(-1200)}`; break; }
                }
                const { system, user } = buildComicAdaptRequest(story, {
                    pages: co.pages,
                    panels: co.panels,
                    cast,
                    before,
                    monochrome: co.monochrome,
                    extra: co.extraReq,
                });
                toastr.info('正在让 AI 改编漫画台分镜…', '智库 · 漫画', { timeOut: 3000 });
                const want = Number(co.pages) || 5;
                const raw = await T.askLLM(system, user, { maxTokens: Math.min(12000, 2600 + 1600 * want), temperature: 0.45 });
                // 先通过完整格式与逐页校验，失败直接抛错，绝不覆盖旧漫画页
                pages = parseComicAdaptOutput(raw);
            }
            if (!pages.length) throw new Error('未能解析出有效的漫画页，已保留原有漫画，请重试');
            msg.extra ||= {};
            store = msg.extra.zhikuComic = {
                pages: pages.map(p => ({ ...p, url: '', error: '', monochrome: co.monochrome })),
                collapsed: false,
                hideText: false,
                at: Date.now(),
            };
            await c.saveChat();
        }
        if (!store?.pages?.length) throw new Error('这一楼还没有漫画分镜');
        const style = resolveComicStyle(d, co);
        const [defW, defH] = String(co.size || '832x1216').split('x').map(Number);
        const { aqt } = E.extras();
        const splitOk = !!C.canSplit?.();
        const indices = onlyPageIdx != null
            ? [onlyPageIdx]
            : store.pages.map((p, i) => (resumeOnly && p.url ? -1 : i)).filter(i => i >= 0);
        if (!indices.length) {
            toastr.info('这一楼的所有漫画页都已经画好了', '智库 · 漫画', { timeOut: 1800 });
            return;
        }
        let drawnNow = 0;
        for (const idx of indices) {
            const pg = store.pages[idx];
            if (!pg) continue;
            renderFloorComic(mesId, `正在绘制第 ${idx + 1} / ${store.pages.length} 页…`);
            const mono = onlyPageIdx != null ? co.monochrome : (pg.monochrome ?? co.monochrome);
            const expandOne = text => {
                if (!String(text || '').includes('$')) return String(text || '');
                const r = C.expandMarkerPrompt(text, { msgId: mesId });
                return typeof r === 'string' ? r : (r?.text || String(text || ''));
            };
            const req = buildComicGenRequest(pg, {
                stylePrompt: style.str,
                styleNeg: style.neg,
                extraNeg: d.options.chatNegative || '',
                aqt,
                monochrome: mono,
                overlayText: co.bubble !== 'off',
                width: defW || 832,
                height: defH || 1216,
                canSplit: splitOk,
                expand: expandOne,
            });
            try {
                const imgData = await E.generateFull(req);
                const { url } = await __mod_store.uploadImage(imgData, `comic_${mesId}_${idx}_${Date.now()}`);
                pg.url = url;
                pg.error = '';
                pg.monochrome = mono;
                pg.sent = { positive: req.positive, negative: req.negative, chars: req.chars, size: `${req.width}×${req.height}` };
                drawnNow++;
                await c.saveChat();
                renderFloorComic(mesId);
            } catch (pageErr) {
                pg.error = pageErr?.message || String(pageErr);
                await c.saveChat();
                throw new Error(`第 ${idx + 1} 页绘制失败（${pg.error}），已暂停剩余页面并保留已画好的页，点「继续画未完成」即可断点续画`);
            }
        }
        toastr.success(`漫画绘制完成（${drawnNow} 页）`, '智库 · 漫画', { timeOut: 2500 });
    } catch (e) {
        toastr.error(e?.message || String(e), '画成漫画失败', { timeOut: 7000 });
        renderFloorComic(mesId, '', e?.message || String(e));
    } finally {
        comicBusyFloors.delete(mesId);
        renderFloorComic(mesId);
    }
}

function openComicPageEditor(mesId, pageIdx) {
    const c = ctx(), msg = c?.chat?.[mesId], store = msg?.extra?.zhikuComic, pg = store?.pages?.[pageIdx];
    if (!pg) return;
    let tab = 'prompt';
    let draft = pg.raw || pg.prompt || '';
    const box = modal(`<div class="pc-comic-work">
      <h3 class="pc-h3">第 ${pageIdx + 1} / ${store.pages.length} 页</h3>
      <div class="pc-hint">${pg.sent ? `上次出图：${esc(pg.sent.size || '')} · ${pg.sent.chars?.length || 0} 个分角色` : '这一页还没出过图'}</div>
      <div class="pc-seg pc-mt-s">
        <button class="on" data-cwtab="prompt">本页分镜</button>
        <button data-cwtab="plan">分镜规划</button>
        <button data-cwtab="sent">实际发送</button>
      </div>
      <textarea class="pc-textarea mono pc-mt-s" data-cwtext></textarea>
      <div class="pc-hint" data-cwmsg></div>
      <div class="pc-actions wrap pc-mt-s">
        <button class="pc-btn dark" data-cw="redraw">保存并重画这页</button>
        <button class="pc-btn" data-cw="save">仅保存</button>
        <button class="pc-btn" data-cw="close">关闭</button>
      </div>
    </div>`);
    const ta = box.querySelector('[data-cwtext]');
    const say = m => { box.querySelector('[data-cwmsg]').textContent = m; };
    const formatSent = () => {
        if (!pg.sent) return '（还没有发过生图请求，画完一次后即可查看）';
        const charsTxt = (pg.sent.chars || []).map((ch, i) => `【分角色 ${i + 1}】${ch.center ? ` (${ch.center.x},${ch.center.y})` : ''}\n${ch.prompt}${ch.uc ? `\n不要：${ch.uc}` : ''}`).join('\n\n');
        return `【主正面】\n${pg.sent.positive || ''}\n\n【负面】\n${pg.sent.negative || ''}${charsTxt ? '\n\n' + charsTxt : ''}`;
    };
    const drawTab = () => {
        ta.readOnly = tab !== 'prompt';
        ta.value = tab === 'prompt' ? draft : tab === 'plan' ? (pg.plan || '（这一页没有分镜规划）') : formatSent();
        box.querySelectorAll('[data-cwtab]').forEach(b => b.classList.toggle('on', b.dataset.cwtab === tab));
    };
    ta.addEventListener('input', () => { if (tab === 'prompt') draft = ta.value; });
    box.addEventListener('click', async ev => {
        const tb = ev.target.closest('[data-cwtab]');
        if (tb) { tab = tb.dataset.cwtab; drawTab(); return; }
        const act = ev.target.closest('[data-cw]')?.dataset.cw;
        if (!act) return;
        if (act === 'close') { box.closeModal(); return; }
        const trimmed = draft.trim();
        if (!trimmed) { say('内容不能为空'); return; }
        if (/^s*@(?:page|position)/i.test(trimmed)) {
            const parsed = parseComicSectionPage(trimmed, { plan: pg.plan, id: pg.id });
            if (!parsed.ok) { say('分段格式有误：' + parsed.reason); return; }
            Object.assign(pg, parsed, { url: pg.url, monochrome: pg.monochrome, sent: pg.sent });
        } else {
            pg.raw = '';
            pg.prompt = trimmed;
            pg.visual = trimmed;
        }
        await c.saveChat();
        renderFloorComic(mesId);
        box.closeModal();
        if (act === 'redraw') void adaptFloorToComic(mesId, { onlyPageIdx: pageIdx });
    });
    drawTab();
}

function renderFloorComic(mesId, statusText = '', errorText = '') {
    const mes = DOC.querySelector(`#chat .mes[mesid="${Number(mesId)}"] .mes_text`);
    const msg = ctx()?.chat?.[mesId];
    if (!mes || !msg) return;
    let host = mes.querySelector('.pc-comic-host');
    const store = msg.extra?.zhikuComic;
    if (!store?.pages?.length && !statusText && !errorText) { host?.remove(); return; }
    if (!host) { host = DOC.createElement('div'); host.className = 'pc-comic-host'; mes.appendChild(host); }
    const co = comicOpts();
    if (errorText && !store?.pages?.length) {
        host.innerHTML = `<div class="pc-comic-wrap"><div class="pc-comic-err">漫画改编失败：${esc(errorText)}<div class="pc-comic-btns" style="margin-top:6px"><button type="button" data-cm="retry">再试一次</button><button type="button" data-cm="dismiss">关闭</button></div></div></div>`;
        host.onclick = ev => {
            const act = ev.target.closest('[data-cm]')?.dataset.cm;
            if (act === 'retry') void adaptFloorToComic(mesId);
            if (act === 'dismiss') host.remove();
        };
        return;
    }
    if (store?.collapsed && !statusText) {
        host.innerHTML = `<div class="pc-comic-wrap" style="padding:6px 10px"><button type="button" class="pc-comic-fold" data-cm="expand">📖 漫画 · ${store.pages.length} 页（点开）</button></div>`;
        host.onclick = async ev => {
            if (!ev.target.closest('[data-cm="expand"]')) return;
            store.collapsed = false;
            await ctx().saveChat();
            renderFloorComic(mesId);
        };
        return;
    }
    const pages = store?.pages || [];
    const pendingCount = pages.filter(p => !p.url).length;
    const showBubble = co.bubble !== 'off' && !store?.hideText;
    const fs = COMIC_FONT_SIZES[co.fontSize] || COMIC_FONT_SIZES.sm;
    host.innerHTML = `<div class="pc-comic-wrap">
      <div class="pc-comic-head"><b>📖 漫画${pages.length ? ` · ${pages.length} 页` : ''}${statusText ? ` · ${esc(statusText)}` : ''}</b>
        <div class="pc-comic-btns">
          ${pendingCount && !comicBusyFloors.has(mesId) ? `<button type="button" data-cm="resume">▶ 继续画未完成（${pendingCount}）</button>` : ''}
          <button type="button" data-cm="book">漫画书</button>
          <button type="button" data-cm="toggletext">${store?.hideText ? '显示对白' : '隐藏对白'}</button>
          <button type="button" data-cm="readapt" ${comicBusyFloors.has(mesId) ? 'disabled' : ''}>重编这楼</button>
          <button type="button" data-cm="collapse">收起</button>
          <button type="button" class="danger" data-cm="del">删掉漫画</button>
        </div>
      </div>
      ${errorText ? `<div class="pc-comic-err" style="margin-bottom:8px">${esc(errorText)}</div>` : ''}
      <div class="pc-comic-pages">${pages.map((pg, i) => `<div class="pc-comic-page" data-cpg="${i}">
        ${pg.url ? `<div class="pc-comic-art"><img src="${esc(pg.url)}" loading="lazy" alt="第 ${i + 1} 页">${renderComicBubblesHtml(pg, { esc, fontSize: fs, vertical: false, show: showBubble })}</div>`
            : `<div style="padding:28px 20px;color:#ccc;font-size:13px;line-height:1.6;text-align:center">第 ${i + 1} 页${pg.error ? '绘制失败：' + esc(pg.error) : '等待绘制…'}<div style="margin-top:8px"><button type="button" data-cm="redraw" data-pi="${i}" style="padding:4px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;cursor:pointer;font-size:12px">${pg.error ? '重试这一页' : '绘制这一页'}</button></div></div>`}
        <div class="pc-comic-bar" hidden>
          <button type="button" data-cm="redraw" data-pi="${i}">重画这页</button>
          <button type="button" data-cm="editpg" data-pi="${i}">分镜 / 实际发送</button>
          ${pg.url ? `<button type="button" data-cm="zoom" data-pi="${i}">放大看</button>` : ''}
        </div>
      </div>`).join('')}</div>
    </div>`;
    host.onclick = async ev => {
        const btn = ev.target.closest('[data-cm]');
        if (btn) {
            ev.stopPropagation();
            const act = btn.dataset.cm, pi = Number(btn.dataset.pi);
            if (act === 'book') openComicBook(mesId);
            else if (act === 'resume') void adaptFloorToComic(mesId, { resumeOnly: true });
            else if (act === 'toggletext' && store) { store.hideText = !store.hideText; await ctx().saveChat(); renderFloorComic(mesId); }
            else if (act === 'collapse' && store) { store.collapsed = true; await ctx().saveChat(); renderFloorComic(mesId); }
            else if (act === 'readapt') { if (await confirmBox('重新让 AI 改编并绘制这一楼的漫画？')) void adaptFloorToComic(mesId, { forceReadapt: true }); }
            else if (act === 'del') { if (await confirmBox('删掉这一楼的漫画？')) { delete msg.extra.zhikuComic; await ctx().saveChat(); renderFloorComic(mesId); } }
            else if (act === 'redraw') void adaptFloorToComic(mesId, { onlyPageIdx: pi });
            else if (act === 'zoom' && store?.pages?.[pi]?.url) openViewer(store.pages[pi].url, store.pages.map(p => p.url).filter(Boolean));
            else if (act === 'editpg' && store?.pages?.[pi]) openComicPageEditor(mesId, pi);
            return;
        }
        const pgBox = ev.target.closest('.pc-comic-page');
        if (pgBox) {
            const bar = pgBox.querySelector('.pc-comic-bar');
            if (bar) bar.hidden = !bar.hidden;
        }
    };
}

function openComicBook(startFloor = null) {
    DOC.getElementById('pc-cbook')?.remove();
    const chat = ctx()?.chat || [];
    const co = comicOpts();
    const fs = COMIC_FONT_SIZES[co.fontSize] || COMIC_FONT_SIZES.sm;
    let showToc = false, hideText = false, spreadMode = false, zoomScale = 1;
    const collect = () => {
        const list = [];
        chat.forEach((m, fid) => {
            if (!m?.extra?.zhikuComic?.pages?.length) return;
            m.extra.zhikuComic.pages.forEach((pg, pidx) => {
                if (pg.url) list.push({ fid, pidx, pg, name: m.name || ('第 ' + (fid + 1) + ' 楼') });
            });
        });
        return list;
    };
    let items = collect();
    let cur = startFloor != null ? Math.max(0, items.findIndex(x => x.fid === startFloor)) : 0;
    if (!items.length) showToc = true;
    const el = DOC.createElement('div');
    el.id = 'pc-cbook';
    el.className = 'pc-cbook';
    const step = () => (spreadMode ? 2 : 1);
    const loadImg = url => new Promise((res, rej) => {
        const im = new Image();
        im.crossOrigin = 'anonymous';
        im.onload = () => res(im);
        im.onerror = () => rej(new Error('图片加载失败'));
        im.src = url;
    });
    const downloadNow = async () => {
        const aItem = items[cur];
        if (!aItem) return;
        const bItem = spreadMode ? items[cur + 1] : null;
        try {
            if (!bItem) {
                const a = DOC.createElement('a');
                a.href = aItem.pg.url;
                a.download = `漫画_第${aItem.fid + 1}楼_P${aItem.pidx + 1}.png`;
                DOC.body.appendChild(a); a.click(); a.remove();
                return;
            }
            const [leftIm, rightIm] = await Promise.all([loadImg(aItem.pg.url), loadImg(bItem.pg.url)]);
            const gap = 8;
            const h = Math.max(leftIm.naturalHeight || 1216, rightIm.naturalHeight || 1216);
            const lw = Math.round((leftIm.naturalWidth || 832) * (h / (leftIm.naturalHeight || 1216)));
            const rw = Math.round((rightIm.naturalWidth || 832) * (h / (rightIm.naturalHeight || 1216)));
            const canvas = DOC.createElement('canvas');
            canvas.width = lw + rw + gap;
            canvas.height = h;
            const g = canvas.getContext('2d');
            g.fillStyle = '#141210';
            g.fillRect(0, 0, canvas.width, canvas.height);
            g.drawImage(leftIm, 0, 0, lw, h);
            g.drawImage(rightIm, lw + gap, 0, rw, h);
            const a = DOC.createElement('a');
            a.href = canvas.toDataURL('image/png');
            a.download = `漫画双页_${cur + 1}-${cur + 2}.png`;
            DOC.body.appendChild(a); a.click(); a.remove();
            toastr.success('双页拼图已开始下载', '智库 · 漫画', { timeOut: 1800 });
        } catch (err) {
            toastr.error(err?.message || '下载失败', '智库 · 漫画');
        }
    };
    const renderPageCard = item => `<div class="pc-comic-page" style="max-height:80vh"><div class="pc-comic-art"><img src="${esc(item.pg.url)}" style="max-height:78vh">${renderComicBubblesHtml(item.pg, { esc, fontSize: fs, vertical: false, show: co.bubble !== 'off' && !hideText })}</div></div>`;
    const draw = () => {
        items = collect();
        if (cur >= items.length) cur = Math.max(0, items.length - 1);
        if (spreadMode && cur % 2 === 1 && cur > 0) cur--;
        const now = items[cur];
        const next = spreadMode ? items[cur + 1] : null;
        const pageLabel = now && !showToc
            ? (next ? ` · 第 ${cur + 1}–${cur + 2} / ${items.length} 页（双页）` : ` · 第 ${now.fid + 1} 楼 P${now.pidx + 1}（${cur + 1}/${items.length}）`)
            : '';
        el.innerHTML = `
          <div class="pc-cbook-top">
            <b>📖 漫画书${pageLabel}</b>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" data-cb="toc">${showToc ? '回正文' : '目录'}</button>
              ${!showToc && now ? `<button type="button" data-cb="spread">${spreadMode ? '单页' : '双页摊开'}</button><button type="button" data-cb="text">${hideText ? '显对白' : '藏对白'}</button><button type="button" data-cb="dl">${next ? '下载双页' : '下载'}</button><button type="button" data-cb="zoom">全屏看</button>` : ''}
              <button type="button" data-cb="close">关闭</button>
            </div>
          </div>
          <div class="pc-cbook-stage">
            ${showToc ? `<div class="pc-cbook-toc">${chat.map((m, fid) => {
                if (!m || m.is_system || m.is_user) return '';
                const allPg = m.extra?.zhikuComic?.pages || [];
                const cnt = allPg.filter(p => p.url).length;
                const todo = allPg.length - cnt;
                const snippet = extractComicStory(m.mes || '').slice(0, 38);
                return `<div class="pc-cbook-row">
                  <div style="min-width:0;flex:1"><b>第 ${fid + 1} 楼 · ${esc(m.name || '')}</b><div style="font-size:12px;opacity:.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(snippet)}</div></div>
                  <div style="display:flex;gap:6px">
                    ${cnt ? `<button type="button" data-cb="jump" data-fid="${fid}">翻看（${cnt} 页）</button>` : ''}
                    ${todo > 0 ? `<button type="button" data-cb="resumefloor" data-fid="${fid}">续画（${todo}）</button>` : (!cnt ? `<button type="button" data-cb="drawfloor" data-fid="${fid}">画成漫画</button>` : '')}
                  </div>
                </div>`;
            }).join('') || '<div style="opacity:.7">当前聊天还没有角色回复</div>'}</div>`
            : now ? (spreadMode && next
                ? `<div class="pc-cbook-spread" style="transform:scale(${zoomScale})">${renderPageCard(now)}${renderPageCard(next)}</div>`
                : `<div class="pc-cbook-single" style="transform:scale(${zoomScale})">${renderPageCard(now)}</div>`)
            : '<div style="opacity:.7">还没有画好的漫画页，点右上角「目录」挑一楼来画吧。</div>'}
          </div>
          ${!showToc && now ? `<div class="pc-cbook-foot">
            ${items.length > 1 ? `<button type="button" data-cb="prev" ${cur <= 0 ? 'disabled' : ''}>‹ 上一${spreadMode ? '摊' : '页'}</button><span>${next ? `${cur + 1}–${cur + 2}` : cur + 1} / ${items.length}</span><button type="button" data-cb="next" ${cur + step() >= items.length ? 'disabled' : ''}>下一${spreadMode ? '摊' : '页'} ›</button>` : ''}
            <button type="button" data-cb="zout" ${zoomScale <= 0.5 ? 'disabled' : ''}>−</button>
            <button type="button" data-cb="zreset">${Math.round(zoomScale * 100)}%</button>
            <button type="button" data-cb="zin" ${zoomScale >= 2.5 ? 'disabled' : ''}>＋</button>
          </div>` : ''}`;
    };
    el.addEventListener('click', ev => {
        const b = ev.target.closest('[data-cb]');
        if (!b) return;
        const act = b.dataset.cb;
        if (act === 'close') { el.remove(); return; }
        if (act === 'toc') { showToc = !showToc; draw(); return; }
        if (act === 'text') { hideText = !hideText; draw(); return; }
        if (act === 'spread') { spreadMode = !spreadMode; zoomScale = 1; draw(); return; }
        if (act === 'zin') { zoomScale = Math.min(2.5, Math.round((zoomScale + 0.25) * 100) / 100); draw(); return; }
        if (act === 'zout') { zoomScale = Math.max(0.5, Math.round((zoomScale - 0.25) * 100) / 100); draw(); return; }
        if (act === 'zreset') { zoomScale = 1; draw(); return; }
        if (act === 'dl') { void downloadNow(); return; }
        if (act === 'prev' && cur > 0) { cur = Math.max(0, cur - step()); zoomScale = 1; draw(); return; }
        if (act === 'next' && cur + step() < items.length) { cur = Math.min(items.length - 1, cur + step()); zoomScale = 1; draw(); return; }
        if (act === 'zoom' && items[cur]) { openViewer(items[cur].pg.url, items.map(x => x.pg.url)); return; }
        if (act === 'jump') {
            const fid = Number(b.dataset.fid);
            const idx = items.findIndex(x => x.fid === fid);
            if (idx >= 0) cur = idx;
            showToc = false; zoomScale = 1; draw(); return;
        }
        if (act === 'drawfloor' || act === 'resumefloor') {
            const fid = Number(b.dataset.fid);
            el.remove();
            void adaptFloorToComic(fid, { resumeOnly: act === 'resumefloor' });
        }
    });
    pcMount(el);
    draw();
}

function viewStudio(d) {
    const s = settingsST();
    loadStudio();
    const st = ui.studio;
    const w = Number(s.novelai_width) || 832, h = Number(s.novelai_height) || 1216;
    const pv = previewHtml(s);
    const ucpVal = String(s.UCP_novelai ?? '');
    const owner = M.findTicketForString(d, st.pos);
    const nArtists = M.parseArtistString(st.pos).members.length;
    const nOther = M.tokenize(st.pos).filter(t => !t.isArtist).length;
    const sizeBtn = (pw, ph, t) => `<button class="pc-pill ${pw === w && ph === h ? 'on' : ''}" data-act="studiosize" data-size="${pw}x${ph}">${t}</button>`;
    const modelName = (N.MODELS.find(m => m[0] === s.novelaimode) || [0, s.novelaimode])[1];
    return `
    ${!N.isReady() ? `<section class="pc-card pc-pad pc-warn-card"><b>还没填 NovelAI key</b><div class="pc-hint">填好才能生图。</div><button class="pc-btn dark pc-mt-s" data-act="nav" data-view="settings">去填</button></section>` : ''}
    <section class="pc-card pc-pad ${!N.isReady() ? 'pc-mt' : ''}">
      <div class="pc-row-between"><h2 class="pc-h2" style="margin:0">生成图片</h2><span class="pc-dim small">${esc(modelName)}</span></div>
      <div class="pc-row-between" style="margin-top:10px"><span class="pc-label" style="margin:0">正面提示词</span><span class="pc-dim small">画师串就是这一整段</span></div>
      <div class="pc-artline">
        ${(() => { const cv = owner && M.ticketCover(d, owner); return cv ? `<img class="pc-artcover" src="${esc(imgUrl(cv))}" alt="看例图" data-act="viewticket" data-type="${owner.type}" data-id="${esc(owner.id)}">` : seal(); })()}
        <div class="pc-grow"><b>${owner ? esc(M.ticketName(d, owner)) : (st.pos.trim() ? '这串还没存进画师库' : '还没写')}</b><small>${[nArtists ? nArtists + ' 位画师' : '没有 artist: 画师', nOther ? nOther + ' 个别的词' : ''].filter(Boolean).join(' · ')}${owner && M.ticketCover(d, owner) ? ' · 点图看大图' : ''}</small></div>
        ${!owner && st.pos.trim() ? '<button class="pc-pill dashed" data-act="saveartist">存</button>' : ''}
        <button class="pc-pill dashed" data-act="pickartist">换画师</button>
      </div>
      ${(() => { const bare = guessBareArtists(d, st.pos); return bare.length ? `<div class="pc-bare" style="margin-top:8px"><div class="pc-row-between"><span class="pc-dim small">没写 artist: 的画师名 · 点名字单个补</span><button class="pc-pill tiny on" data-act="addprefix">全部补上</button></div><div class="pc-chips wrap">${bare.map(n => `<button class="pc-pill dashed tiny" data-act="addprefix" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div></div>` : ''; })()}
      <textarea id="pc-pos" class="pc-textarea mono big" data-bind="studio.pos" placeholder="artist:xxx, 1boy, solo, black hair, sitting, rain …">${esc(st.pos)}</textarea>
      <div id="pc-pos-ban">${banWarn(d, st.pos)}</div>
      <label class="pc-label" for="pc-neg">负面提示词</label>
      <textarea id="pc-neg" class="pc-textarea small mono" data-bind="studio.neg" placeholder="不想出现的东西，比如 1girl, text">${esc(st.neg)}</textarea>
      <div class="pc-row-between" style="margin-top:10px">
        <div class="pc-chips" style="margin:0">${sizeBtn(832, 1216, '竖')}${sizeBtn(1216, 832, '横')}${sizeBtn(1024, 1024, '方')}</div>
        <label class="pc-cfg">CFG <input type="number" step="0.1" data-st="nai3Scale" value="${esc(s.nai3Scale)}"></label>
      </div>
    </section>
    <button class="pc-btn dark big pc-mt" data-act="generate" ${st.busy ? 'disabled' : ''}>${seal()}${st.busy ? '<span class="pc-busy">生成中</span>' : '生成'}</button>
    ${st.result ? `
    <section class="pc-card pc-mt pc-result">
      <img src="${esc(st.result)}" alt="生成结果" data-act="viewimg" data-src="${esc(st.result)}">
      <div class="pc-actions wrap">
        <button class="pc-btn" data-act="saveresult">存为例图</button>
        <button class="pc-btn" data-act="inpaint">局部重绘</button>
        <button class="pc-btn" data-act="insertresult">插到聊天最后一楼</button>
        <a class="pc-btn" href="${esc(st.result)}" download="piaoce_${Date.now()}.png">下载</a>
        <button class="pc-btn danger" data-act="clearresult">删掉</button>
      </div>
      ${st.sent ? `<details class="pc-details pc-sent-box"><summary>这张图实际发出去的内容（${esc(st.sent.size)} · 种子 ${esc(st.sent.seed)}）</summary>
        <div class="pc-label">正面</div><p class="pc-quote small mono">${esc(st.sent.prompt)}</p>
        <div class="pc-label">负面</div><p class="pc-quote small mono">${esc(st.sent.negative)}</p></details>` : ''}
    </section>` : ''}

    ${fold('scene', '固定提示词', st.sceneOn === false ? '不发送' : !String(st.scene || '').trim() ? '跟着发送 · 还没写' : !sceneReady() ? '跟着发送 · 生成时转成标签' : `跟着发送 · ${M.tokenize(sceneTags()).length} 个词`, `
      ${String(N.settings().novelaimode || '').includes('nai-diffusion-5') ? `<label class="pc-switch"><input type="checkbox" data-st-check="v5Chinese" ${String(N.settings().v5Chinese) !== 'false' ? 'checked' : ''}><span></span>V5 直接看中文<small>V5 能直接理解中文，正面和固定提示词里的中文原样发过去，不再调用翻译 AI；关掉就照旧先转成英文标签</small></label>` : ''}
      <label class="pc-switch"><input type="checkbox" data-scene-on ${st.sceneOn !== false ? 'checked' : ''}><span></span>每次生成都带上<small>接在正面提示词后面、质量词前面一起发。不改你的正面提示词，也不进画师串。</small></label>
      <textarea id="pc-scene" class="pc-textarea small" data-bind="studio.scene" placeholder="中文英文都行。比如：坐在窗边喝咖啡，外面下雨 / 1boy, sitting, window, rain">${esc(st.scene || '')}</textarea>
      <div id="pc-scene-ai" ${sceneZh() ? '' : 'hidden'}>
        <div class="pc-dim small pc-mt-s" id="pc-scene-state">${sceneStateText()}</div>
        <div class="pc-row-between pc-mt-s"><span class="pc-dim small">用哪个 AI 转</span></div>${apiChips(true)}
        <label class="pc-switch"><input type="checkbox" data-bind-check="studio.sceneExpand" ${st.sceneExpand ? 'checked' : ''}><span></span>让 AI 补全细节<small>外貌、衣服、动作、场景、光线、构图都写全。关掉就只翻译你写的。</small></label>
        <button class="pc-btn" data-act="scenetrans" ${st.sceneBusy ? 'disabled' : ''}>${st.sceneBusy ? '<span class="pc-busy">转换中</span>' : sceneReady() ? '重新转换' : '现在转换'}</button>
        ${st.sceneEn ? `<label class="pc-label">AI 转好的（实际发这段，可以直接改）</label>
        <textarea class="pc-textarea small mono" data-bind="studio.sceneEn">${esc(st.sceneEn)}</textarea>` : ''}
      </div>`)}
    ${fold('history', '历史生图（独立本地存储）', pcHist.count() ? `已存 ${pcHist.count()} 条 · 不占主存档` : '还没有记录', `
      <div class="pc-hint" style="margin-top:0">历史生图独立存在浏览器 IndexedDB 中（最多 2000 条），不会撑大画师库主存档。</div>
      ${pcHist.count() ? `<div class="pc-actions wrap pc-mt-s"><button class="pc-pill dashed tiny danger" data-act="histclear">清空历史</button></div>
      <div class="pc-grid2 pc-mt-s">${pcHist.all().slice(0, 30).map(h => `<article class="pc-ticket" style="padding-bottom:8px">
        <div class="pc-ticket-img"><img src="${esc(h.image)}" loading="lazy" alt="" data-act="viewimg" data-src="${esc(h.image)}"></div>
        <div class="pc-ticket-text"><small>${esc(h.size || '')}${h.seed ? ' · ' + esc(String(h.seed)) : ''}</small></div>
        <div class="pc-actions wrap" style="padding:0 8px"><button class="pc-pill dashed tiny" data-act="histuse" data-id="${esc(h.id)}">复用提示词</button><button class="pc-pill dashed tiny danger" data-act="histdel" data-id="${esc(h.id)}">删</button></div>
      </article>`).join('')}</div>` : '<div class="pc-dim small pc-mt-s">在生图页生成图片后会自动记录在这里。</div>'}
    `)}
    ${fold('extra', '自动加的词', `质量词 ${pv.aqt ? '开' : '关'} · 负面预设 ${(ucpOptions(s).find(o => o[0] === ucpVal) || [0, '自定义'])[1].replace(/（.*）/, '')}`, `
      <label class="pc-switch"><input type="checkbox" data-aqt ${String(s.AQT_novelai ?? '') !== '' ? 'checked' : ''}><span></span>质量词（加在正面最后）<small>${pv.aqt ? esc(pv.aqt) : '现在不加'}</small></label>
      <label class="pc-field"><span>负面预设（加在负面最前面）</span>
        <select data-st="UCP_novelai">${ucpOptions(s).map(([v, t]) => `<option value="${esc(v)}" ${v === ucpVal ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${(() => {
        const up = findUcpPreset(s.UCP_presets, ucpVal);
        if (ucpVal === 'custom' || up) {
          const val = up ? up.text : (s.UCP_custom || '');
          return `<textarea class="pc-textarea small mono" data-ucp-custom placeholder="自己写的固定负面，比如 lowres, bad hands, watermark, text">${esc(val)}</textarea>
          <div class="pc-actions wrap pc-mt-s">
            <button class="pc-pill tiny on" data-act="ucp-saveas">${up ? '另存为新预设' : '另存为预设'}</button>
            ${up ? '<button class="pc-pill tiny" data-act="ucp-rename">改名</button><button class="pc-pill tiny danger" data-act="ucp-del">删除预设</button>' : ''}
          </div>
          <div class="pc-hint">每次出图都加在负面最前面：生图页、聊天标记出图、例图、试穿都带上。${up ? '修改当前预设会自动保存。' : ''}</div>`;
        }
        return pv.ucp ? `<p class="pc-quote small mono">${esc(pv.ucp)}</p><div class="pc-actions wrap pc-mt-s"><button class="pc-pill tiny" data-act="ucp-saveas">另存为自定义预设</button></div>` : '';
      })()}`)}
    ${fold('params', '更多参数', `步数 ${s.novelai_steps} · 种子 ${Number(s.novelai_seed) > 0 ? s.novelai_seed : '随机'} · ${w}×${h}`, paramFields(s, { withSize: true }))}
    ${fold('preview', '将会发送的内容', '正面 + 固定提示词 + 质量词，负面预设 + 负面', `
      <div class="pc-label" style="margin-top:0">正面</div><p class="pc-quote small mono" id="pc-pv-pos">${pv.pos || '（空）'}</p>
      <div class="pc-label">负面</div><p class="pc-quote small mono" id="pc-pv-neg">${pv.neg || '（空）'}</p>`)}`;
}

// ═════════════════════ 票册 ═════════════════════

const SYM = {
    swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 6h14M5 12h14M5 18h14"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};
/** 画师串里拉黑的画师标红 */
function markStr(d, str) {
    // 没有拉黑的画师就原样显示，写法不变
    if (!M.tokenize(str).some(t => t.isArtist && M.banInfo(d, t.text))) return esc(str);
    const out = [];
    for (const t of M.tokenize(str)) {
        const raw = t.raw || (Math.abs(t.weight - 1) < 0.001 ? t.text : `${M.fmtWeight(t.weight)}::${t.text}::`);
        const ban = t.isArtist && M.banInfo(d, t.text);
        out.push(ban ? `<mark class="pc-ban" title="${esc(ban.note || '拉黑的画师')}">${esc(raw)}</mark>` : esc(raw));
    }
    return out.join(', ');
}
function banWarn(d, str) {
    const list = M.bannedIn(d, str);
    if (!list.length) return '';
    return `<div class="pc-banwarn">⚠ 有拉黑的画师：${list.map(b => `<b>${esc(b.tag.replace(/^artist:/, ''))}</b>${b.note ? `（${esc(b.note)}）` : ''}`).join('、')}</div>`;
}
const useBtn = (d, ref) => `<button class="pc-use ${M.sameRef(ref, d.active) ? 'on' : ''}" data-act="use" ${refAttr(ref)} aria-label="${M.sameRef(ref, d.active) ? '正在用' : '用这个'}">${M.sameRef(ref, d.active) ? SYM.check : SYM.swap}</button>`;
const itemOf = (d, ref) => ref.type === 'group' ? d.groups[ref.id] : d.artists[ref.id];
/** 标签（原来叫收藏夹）：「收藏」放最前 */
function tagChips(d, ref, { small = false } = {}) {
    const it = itemOf(d, ref);
    const cls = small ? 'pc-pill tiny' : 'pc-pill';
    return `<button class="${cls} ${it.fav ? 'on' : 'dashed'}" data-act="fav" ${refAttr(ref)}>收藏</button>`
        + Object.values(d.collections).map(c => `<button class="${cls} ${it.collections?.includes(c.id) ? 'on' : 'dashed'}" data-act="togglecol" ${refAttr(ref)} data-col="${c.id}">${esc(c.name)}</button>`).join('')
        + `<button class="${cls} dashed" data-act="newcol" ${refAttr(ref)}>＋${small ? '' : ' 新标签'}</button>`;
}

function bookList(d) {
    const q = ui.search.trim().toLowerCase();
    const groups = ui.bookTab === 'groups';
    let list = groups ? Object.values(d.groups) : Object.values(d.artists);
    if (ui.bookFilter === 'fav') list = list.filter(x => x.fav);
    else if (ui.bookFilter !== 'all') list = list.filter(x => x.collections?.includes(ui.bookFilter));
    const text = x => groups ? x.name + ' ' + x.note + ' ' + M.ticketString(d, { type: 'group', id: x.id }) : x.tag + ' ' + x.note;
    if (q) list = list.filter(x => text(x).toLowerCase().includes(q));
    if (groups) list.sort((a, b) => (b.usedAt || b.createdAt) - (a.usedAt || a.createdAt));
    else list.sort((a, b) => a.tag.localeCompare(b.tag));
    return list.map(x => ({ type: groups ? 'group' : 'artist', id: x.id }));
}

const PC_TRASH_DAYS = 7;
function pcTrash(d) { return Array.isArray(d.options.trash) ? d.options.trash : (d.options.trash = []); }
function pcTrashPut(d, refs) {
    const out = [];
    for (const r of refs) {
        const it = r.type === 'group' ? d.groups[r.id] : d.artists[r.id];
        if (!it) continue;
        const groups = r.type === 'artist'
            ? Object.values(d.groups).flatMap(g => (g.members || []).filter(m => m.artistId === r.id).map(m => ({ gid: g.id, weight: m.weight ?? 1 })))
            : [];
        const e = { tid: M.uid('tr_'), type: r.type, item: structuredClone(it), groups, at: Date.now() };
        pcTrash(d).unshift(e);
        out.push(e.tid);
    }
    return out;
}
function pcTrashRestore(d, tids) {
    const list = pcTrash(d);
    let n = 0;
    for (const tid of tids) {
        const i = list.findIndex(e => e.tid === tid);
        if (i < 0) continue;
        const e = list[i];
        list.splice(i, 1);
        if (e.type === 'artist') {
            const exist = M.findArtistByTag(d, e.item.tag);
            let id;
            if (exist) {
                id = exist.id;
                const have = new Set((exist.images || []).map(x => x.path));
                for (const im of e.item.images || []) if (!have.has(im.path)) (exist.images ||= []).push(im);
                if (!exist.note && e.item.note) exist.note = e.item.note;
            } else {
                id = M.uid('a_');
                d.artists[id] = { ...structuredClone(e.item), id };
            }
            for (const g of e.groups || []) {
                const grp = d.groups[g.gid];
                if (grp && !grp.members.some(m => m.artistId === id)) grp.members.push({ artistId: id, weight: g.weight ?? 1 });
            }
        } else {
            const id = M.uid('g_'), g = { ...structuredClone(e.item), id };
            g.members = (g.members || []).filter(m => d.artists[m.artistId]);
            d.groups[id] = g;
        }
        n++;
    }
    return n;
}
function pcTrashPurge(d, only = null) {
    const list = pcTrash(d), cut = Date.now() - PC_TRASH_DAYS * 864e5;
    const drop = list.filter(e => only ? only.includes(e.tid) : e.at < cut);
    if (!drop.length) return 0;
    d.options.trash = list.filter(e => !drop.includes(e));
    const live = new Set([...Object.values(d.artists), ...Object.values(d.groups), ...d.options.trash.map(e => e.item)].flatMap(x => (x.images || []).map(i => i.path)));
    for (const e of drop) for (const i of e.item.images || []) if (i.path && !live.has(i.path)) deleteImageFile(i.path);
    return drop.length;
}
function pcUndoBar(text, onUndo) {
    DOC.getElementById('pc-undobar')?.remove();
    const el = DOC.createElement('div');
    el.id = 'pc-undobar';
    el.setAttribute('style', 'position:fixed;left:12px;right:12px;bottom:max(18px,env(safe-area-inset-bottom));z-index:2147483646;display:flex;align-items:center;gap:10px;max-width:520px;margin:0 auto;padding:10px 14px;border-radius:14px;background:#3a2e26;color:#f4efe4;font-size:14px;box-shadow:0 6px 20px rgba(0,0,0,.25);box-sizing:border-box');
    el.innerHTML = `<span style="flex:1">${esc(text)}</span><button type="button" style="font:inherit;border:0;border-radius:999px;padding:4px 14px;background:#f4efe4;color:#3a2e26;cursor:pointer">撤销</button>`;
    el.querySelector('button').addEventListener('click', ev => { ev.stopPropagation(); el.remove(); onUndo(); });
    pcMount(el);
    setTimeout(() => el.remove(), 9000);
}
function pcUndoDelete(tids, what) {
    pcUndoBar(`删掉了 ${what} · 回收站里 ${PC_TRASH_DAYS} 天内能放回`, () => {
        const n = pcTrashRestore(getData(), tids);
        commit(); render();
        toastr.success(`放回了 ${n} 个`, '智库', { timeOut: 1800 });
    });
}
function pcBookSeg(d) {
    const n = pcTrash(d).length;
    const bs = n ? ' style="flex:1;min-width:0;white-space:nowrap;padding-left:4px;padding-right:4px"' : '';
    return `<div class="pc-seg pc-mt-s"${n ? ' style="display:flex;flex-wrap:nowrap"' : ''}>
      <button${bs} class="${ui.bookTab === 'groups' ? 'on' : ''}" data-act="booktab" data-tab="groups">画师组 · ${Object.keys(d.groups).length}</button>
      <button${bs} class="${ui.bookTab === 'artists' ? 'on' : ''}" data-act="booktab" data-tab="artists">单个画师 · ${Object.keys(d.artists).length}</button>
      ${n || ui.bookTab === 'trash' ? `<button${bs || ' style="flex:1;min-width:0;white-space:nowrap;padding-left:4px;padding-right:4px"'} class="${ui.bookTab === 'trash' ? 'on' : ''}" data-act="booktab" data-tab="trash">回收站 · ${n}</button>` : ''}
    </div>`;
}
function pcTrashView(d) {
    if (pcTrashPurge(d)) commit({ silent: true });
    const list = pcTrash(d);
    const fmt = t => { const x = new Date(t); return `${x.getMonth() + 1}/${x.getDate()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
    const left = e => Math.max(1, Math.ceil((e.at + PC_TRASH_DAYS * 864e5 - Date.now()) / 864e5));
    const row = e => {
        const name = e.type === 'group' ? e.item.name || '没起名的画师组' : String(e.item.tag || '').replace(/^artist:/, '');
        const n = (e.item.images || []).length;
        return `<div class="pc-li" style="display:flex;gap:10px;align-items:center">
          <div class="pc-grow" style="min-width:0"><b class="mono" style="word-break:break-all">${esc(name)}</b>
            <div class="pc-dim small">${e.type === 'group' ? '画师组' : '画师'} · 删于 ${fmt(e.at)} · 还剩 ${left(e)} 天${n ? ` · ${n} 张例图` : ''}</div></div>
          <button class="pc-pill tiny on" data-act="trashrestore" data-t="${esc(e.tid)}">放回</button>
          <button class="pc-pill tiny dashed danger" data-act="trashpurge" data-t="${esc(e.tid)}">彻底删</button></div>`;
    };
    return `${pcBookSeg(d)}
    <section class="pc-card pc-pad pc-mt-s"><div class="pc-dim small" style="margin:0">删掉的画师和画师组先放在这里，例图也先留着，${PC_TRASH_DAYS} 天后自动清掉。放回后会回到原来的画师组里。</div>
    ${list.length ? `<div class="pc-actions wrap pc-mt-s"><button class="pc-pill dashed tiny" data-act="trashrestoreall">全部放回</button><button class="pc-pill tiny danger" data-act="trashempty">清空回收站</button></div>` : ''}</section>
    <div class="pc-mt-s">${list.map(row).join('') || empty('回收站是空的', '删掉的画师和画师组会先放在这里。')}</div>
    <div style="height:24px"></div>`;
}
function viewBook(d) {
    if (ui.bookTab === 'trash') return pcTrashView(d);
    const cols = Object.values(d.collections);
    const view = d.options.bookView || 'grid';
    const refs = bookList(d);
    const emptyTxt = ui.bookTab === 'groups' ? empty('还没有画师组', '点右上角「＋」，粘贴一串画师就行。') : empty('还没有单个画师', '添加画师组时，组里的每位画师会自动出现在这里。');
    return `
    <div class="pc-toprow">
      <label class="pc-search"><span class="pc-sr">搜索</span>${ICON.search}<input data-bind="search" value="${esc(ui.search)}" placeholder="搜画师名、备注"></label>
      <div class="pc-vt"><button class="${view === 'grid' ? 'on' : ''}" data-act="bookview" data-v="grid" aria-label="网格">${SYM.grid}</button><button class="${view === 'list' ? 'on' : ''}" data-act="bookview" data-v="list" aria-label="列表">${SYM.list}</button></div>
      <button class="pc-add" data-act="register" aria-label="添加">＋</button>
    </div>
    ${pcBookSeg(d)}
    <div class="pc-chips">
      ${[['all', '全部'], ['fav', '收藏'], ...cols.map(c => [c.id, c.name])].map(([k, t]) => `<button class="pc-pill ${ui.bookFilter === k ? 'on' : 'dashed'}" data-act="bookfilter" data-f="${esc(k)}" ${d.collections[k] ? `data-lp="col" data-col="${esc(k)}"` : ''}>${esc(t)}</button>`).join('')}
      <button class="pc-pill dashed" data-act="newcol">＋</button>
      <button class="pc-pill ${ui.selecting ? 'on' : 'dashed'}" data-act="selmode">${ui.selecting ? '退出多选' : '多选'}</button>
    </div>
    ${cols.length && !ui.selecting ? '<div class="pc-tip">长按标签可以改名或删除</div>' : ''}
    ${ui.selecting ? `<div class="pc-selbar"><span>已选 ${ui.picked.size} 个</span><button class="pc-pill dashed tiny" data-act="selall">全选</button><button class="pc-pill dashed tiny" data-act="selempty">选没例图的</button>
      <button class="pc-pill dashed tiny" data-act="seltag" ${ui.picked.size ? '' : 'disabled'}>加标签</button>
      ${ui.bookTab === 'artists' ? `<button class="pc-pill dashed tiny danger" data-act="selban" ${ui.picked.size ? '' : 'disabled'}>拉黑</button>` : ''}
      <button class="pc-pill tiny danger-solid" data-act="seldel" ${ui.picked.size ? '' : 'disabled'}>删除</button></div>` : ''}
    ${(() => {
        const n = Math.max(40, Number(ui.bookShow) || 40), shown = refs.slice(0, n);
        return (view === 'grid' ? `<div class="pc-grid2 pc-mt-s">${shown.map(r => ticketCard(d, r)).join('') || emptyTxt}</div>`
            : `<div class="pc-mt-s">${shown.map(r => listCard(d, r)).join('') || emptyTxt}</div>`)
            + (refs.length > n ? `<div class="pc-center pc-mt-s"><button class="pc-pill dashed" id="pc-bookmore" data-act="bookmore">再显示 ${Math.min(40, refs.length - n)} 个 · 共 ${refs.length} 个</button></div>`
                : (refs.length > 40 ? `<div class="pc-dim small pc-center pc-mt-s">全部 ${refs.length} 个都在这里了</div>` : ''));
    })()}
    <div class="pc-center pc-mt"><button class="pc-pill dashed" data-act="nav" data-view="batch">批量生成例图</button></div>
    <div style="height:24px"></div>`;
}

function empty(t, s) { return `<div class="pc-empty span2"><b>${esc(t)}</b><span>${esc(s)}</span></div>`; }

function coverHtml(d, ref) {
    const c = M.ticketCover(d, ref);
    if (!c) return '<span>还没有例图</span>';
    return `<img src="${esc(imgUrl(c))}" loading="lazy" alt="">`;
}
function subLine(d, ref) {
    const it = itemOf(d, ref);
    if (ref.type === 'group') return it.members.map(m => d.artists[m.artistId]?.tag.replace(/^artist:/, '')).filter(Boolean).slice(0, 3).join(' · ') + (it.members.length > 3 ? ` 等 ${it.members.length} 位` : '');
    return it.note || (it.images.length ? `${it.images.length} 张例图` : '单个画师');
}

function ticketCard(d, ref) {
    const isActive = M.sameRef(ref, d.active);
    const name = M.ticketName(d, ref);
    const it = itemOf(d, ref);
    const banned = ref.type === 'artist' ? !!M.banInfo(d, it.tag) : M.groupBanned(d, it).length > 0;
    return `<article class="pc-ticket ${isActive ? 'active' : ''} ${banned ? 'banned' : ''}" data-act="${ui.selecting ? 'selpick' : 'open'}" data-lp="ticket" ${refAttr(ref)}>${ui.selecting ? `<span class="pc-selbox ${ui.picked.has(ref.id) ? 'on' : ''}">${ui.picked.has(ref.id) ? '✓' : ''}</span>` : ''}
      <div class="pc-ticket-img">${coverHtml(d, ref)}</div>
      ${ui.selecting ? '' : useBtn(d, ref)}${banned ? `<span class="pc-banbadge">${ref.type === 'artist' ? '黑名单' : '含黑名单画师'}</span>` : ''}
      <div class="pc-ticket-text"><b>${esc(name)}</b><small>${esc(subLine(d, ref))}</small></div>
    </article>`;
}

function listCard(d, ref) {
    const it = itemOf(d, ref);
    const isActive = M.sameRef(ref, d.active);
    const imgs = (it.images || []).slice(0, 6);
    return `<article class="pc-li ${isActive ? 'active' : ''}">
      <div class="pc-row-between">${ui.selecting ? `<button class="pc-selbox static ${ui.picked.has(ref.id) ? 'on' : ''}" data-act="selpick" ${refAttr(ref)}>${ui.picked.has(ref.id) ? '✓' : ''}</button>` : ''}<button class="pc-li-name pc-grow" data-act="open" ${refAttr(ref)}>${esc(M.ticketName(d, ref))} ›</button>${ui.selecting ? '' : useBtn(d, ref)}</div>
      ${(() => { const full = M.ticketString(d, ref); const key = ref.type + ':' + ref.id; const long = full.length > 110; const open = !!ui.strOpen[key]; return `<div class="pc-li-str mono ${long && !open ? 'clamp' : ''}">${markStr(d, full)}</div>${long ? `<button class="pc-strtoggle" data-act="strtoggle" data-key="${esc(key)}">${open ? '收起' : `展开全部 · ${M.tokenize(full).length} 个词`}</button>` : ''}`; })()}
      ${imgs.length ? `<div class="pc-li-imgs">${imgs.map(i => `<img src="${esc(imgUrl(i))}" loading="lazy" alt="" data-act="viewimg" data-src="${esc(imgUrl(i))}">`).join('')}</div>` : ''}
      <div class="pc-chips wrap">${tagChips(d, ref, { small: true })}</div>
      <textarea class="pc-textarea tiny" ${ref.type === 'group' ? `data-bind-group="${it.id}" data-field="note"` : `data-bind-artist="${it.id}"`} placeholder="写点备注…">${esc(it.note)}</textarea>
    </article>`;
}

/** 长按卡片弹出的面板 */
function openTicketSheet(ref) {
    const d = getData();
    if (!itemOf(d, ref)) return;
    const openedAt = Date.now();
    DOC.querySelector('.pc-sheet-backdrop')?.remove();
    const back = DOC.createElement('div');
    back.className = 'pc-sheet-backdrop fresh'; setTimeout(() => back.classList.remove('fresh'), 400);
    pcMount(back);
    const draw = () => {
        const it = itemOf(getData(), ref);
        if (!it) { back.remove(); return; }
        const imgs = it.images;
        back.innerHTML = `<section class="pc-sheet" role="dialog">
          <div class="pc-sheet-grip" aria-hidden="true"></div>
          <div class="pc-row-between"><h3 class="pc-h3" style="margin:0">${esc(M.ticketName(d, ref))}</h3><button class="pc-pill dashed tiny" data-sa="full">⤢ 整页</button></div>
          <div class="pc-dim small mono" style="word-break:break-all">${markStr(d, M.ticketString(d, ref))}</div>
          <div class="pc-hscroll pc-mt-s">${imgs.map(i => `<img class="pc-sheet-img" src="${esc(imgUrl(i))}" alt="">`).join('')}<button class="pc-sheet-img add" data-sa="sample">${ui.busyRefs.has(ref.id) ? '<span class="pc-busy">生成中</span>' : '＋<br>生成'}</button></div>
          ${label('标签')}<div class="pc-chips wrap" data-sheet-tags>${tagChips(d, ref)}</div>
          ${label('备注')}<textarea class="pc-textarea small" data-sa-note placeholder="适合什么题材…">${esc(it.note)}</textarea>
          <div class="pc-actions wrap"><button class="pc-btn danger" data-act="delete" ${refAttr(ref)}>删除</button>${ref.type === 'artist' && !M.banInfo(d, it.tag) ? `<button class="pc-btn" data-act="ban" data-tag="${esc(it.tag)}">拉黑</button>` : ''}<button class="pc-btn" data-sa="share">分享</button><button class="pc-btn dark" data-sa="use">${M.sameRef(ref, d.active) ? '正在用' : '用这串'}</button></div>
        </section>`;
    };
    draw();
    back.addEventListener('input', ev => { if (ev.target.matches('[data-sa-note]')) { itemOf(getData(), ref).note = ev.target.value; commit({ silent: true }); } });
    back.addEventListener('click', async ev => {
        if (ev.target === back) { if (Date.now() - openedAt > 400) { back.remove(); render(); } return; }
        const act = ev.target.closest('[data-act]');
        if (act) { await onClick({ target: act, stopPropagation() {} }, true); draw(); return; }
        const el = ev.target.closest('[data-sa]');
        if (!el) return;
        try {
            switch (el.dataset.sa) {
                case 'full': back.remove(); d.options.detailMode = 'full'; ui.backTo = 'book'; ui.view = ref.type; ui.detailId = ref.id; commit({ silent: true }); render(); break;
                case 'use': E.setActive(ref); back.remove(); toastr.success(`已切换到：${M.ticketName(d, ref)}`, '智库', { timeOut: 1800 }); break;
                case 'share': back.remove(); await shareToLobby(ref); break;
                case 'sample': if (!ui.busyRefs.has(ref.id)) openSamplePicker(ref, draw); break;
            }
        } catch (e) { toastr.error(e.message, '智库'); }
    });
}

/** 长按标签：改名 / 删除 */
async function tagMenu(colId) {
    const d = getData();
    const c = d.collections[colId];
    if (!c) return;
    const i = await chooseBox(`标签「${c.name}」`, ['改名', '删除这个标签']);
    if (i === 0) {
        const name = await promptText('新名字', c.name);
        if (name) { c.name = name.slice(0, 20); commit(); }
    } else if (i === 1) {
        if (!(await confirmBox(`删除标签「${c.name}」？画师和画师组不会被删。`))) return;
        delete d.collections[c.id];
        for (const x of [...Object.values(d.groups), ...Object.values(d.artists)]) x.collections = (x.collections || []).filter(y => y !== c.id);
        if (ui.bookFilter === c.id) ui.bookFilter = 'all';
        commit();
    }
}

function galleryHtml(d, ref) {
    const it = itemOf(d, ref);
    const busy = ui.busyRefs.has(ref.id);
    const order = { head: 0, bust: 1, full: 2, random: 3 };
    const imgs = [...it.images].sort((a, b) => (order[M.shotOf(d, a)] ?? 9) - (order[M.shotOf(d, b)] ?? 9));
    return `<div class="pc-gallery">${imgs.map(i => { const sh = M.shotOf(d, i); const tip = [i.character ? '角色：' + i.character : '', i.prompt || ''].filter(Boolean).join('\n'); return `<div class="pc-gal-item shot-${sh}" ${tip ? `title="${esc(tip)}"` : ''}>${thumb(i, { showNsfw: true })}<span class="pc-shot">${i.nsfw ? 'NSFW ' : ''}${(M.SHOTS[sh] || M.SHOTS.random).name}</span><button class="pc-thumb-del" data-act="delimg" ${refAttr(ref)} data-img="${i.id}" aria-label="删除这张例图">×</button></div>`; }).join('')}
      <button class="pc-gal-add" data-act="sample" ${refAttr(ref)} ${busy ? 'disabled' : ''}><b>＋</b>${busy ? '<span class="pc-busy">生成中</span>' : '生成例图'}</button>
      <label class="pc-gal-add"><b>↑</b>上传<input type="file" accept="image/*" multiple data-upload="${it.id}" data-type="${ref.type}" hidden></label></div>
`;
}

function detailHead(d, ref, titleHtml) {
    return `<div class="pc-dhead"><button class="pc-round" data-act="back" aria-label="返回">‹</button>${titleHtml}
      <button class="pc-pill dashed tiny" data-act="tosheet" ${refAttr(ref)}>⤡ 面板</button>${useBtn(d, ref)}</div>`;
}
/** 例图：SFW/NSFW × 头像/胸像/立绘/随机 */
function sampleChooser(scope) {
    const o = scope === 'batch' ? ui.batch : ui.sample;
    const ratings = scope === 'batch' ? [['sfw', 'SFW'], ['nsfw', 'NSFW'], ['both', '两种']] : [['sfw', 'SFW'], ['nsfw', 'NSFW']];
    const shots = [
        ...Object.entries(M.SHOTS).map(([k, v]) => [k, k === 'random' ? '随机构图' : `${v.name} ${v.ratio}`]),
        ['all', '三种都要'],
    ];
    return `<div class="pc-chips wrap">${ratings.map(([k, t]) => `<button class="pc-pill tiny ${o.rating === k ? 'on' : 'dashed'} ${k === 'nsfw' ? 'nsfw' : ''}" data-act="pickrating" data-scope="${scope}" data-v="${k}">${t}</button>`).join('')}</div>
      <div class="pc-chips wrap">${shots.map(([k, t]) => `<button class="pc-pill tiny ${o.shot === k ? 'on' : 'dashed'}" data-act="pickshot" data-scope="${scope}" data-v="${k}">${t}</button>`).join('')}</div>`;
}
/** 生成例图：先弹小面板选 SFW/NSFW 和构图，角色与构图由 AI 从 Danbooru 随机抽取 */
function openSamplePicker(ref, redraw) {
    const d = getData();
    DOC.querySelector('.pc-sp-back')?.remove();
    const back = DOC.createElement('div');
    back.className = 'pc-sheet-backdrop pc-sp-back fresh'; setTimeout(() => back.classList.remove('fresh'), 400);
    const openedAt = Date.now();
    const shapes = { head: [20, 20], bust: [18, 24], full: [13, 24], random: [22, 16] };
    const hasOwnNeg = !!M.ticketNeg(d, ref).trim();
    const draw = () => {
        const n = chosenTemplates('sample').length;
        back.innerHTML = `<section class="pc-sheet pc-sp">
          <div class="pc-sheet-grip" aria-hidden="true"></div>
          <h3 class="pc-h3" style="margin:0">生成例图 · ${esc(M.ticketName(d, ref))}</h3>
          <div class="pc-label">内容</div>
          <div class="pc-seg">${[['sfw', 'SFW'], ['nsfw', 'NSFW']].map(([k, t]) => `<button class="${ui.sample.rating === k ? 'on' : ''}" data-sp="rating" data-v="${k}">${t}</button>`).join('')}</div>
          <div class="pc-label">构图（可以多选）</div>
          <div class="pc-sp-shots">${Object.entries(M.SHOTS).map(([k, v]) => `<button class="${ui.sample.shots.has(k) ? 'on' : ''}" data-sp="shot" data-v="${k}"><i style="width:${shapes[k][0]}px;height:${shapes[k][1]}px;${k === 'random' ? 'border:1.5px dashed currentColor;background:transparent;transform:rotate(-6deg)' : ''}"></i>${v.name}<small>${k === 'random' ? 'AI定' : v.ratio}</small></button>`).join('')}</div>
          <div class="pc-row-between pc-mt-s"><span class="pc-dim small">AI 从 Danbooru 随机抽少女与构图</span><span class="pc-dim small">会生成 ${n} 张</span></div>
          <div class="pc-dim small" style="margin-top:4px">${hasOwnNeg ? '负面词将使用本串专属负面（替换主预设）' : '固定正负面词沿用主预设'}</div>
          <button class="pc-btn dark big pc-mt-s" data-sp="go" ${n ? '' : 'disabled'}>${seal()}${n ? '开始生成' : '先选一种构图'}</button>
        </section>`;
    };
    draw();
    pcMount(back);
    back.addEventListener('click', async ev => {
        if (ev.target === back) { if (Date.now() - openedAt > 400) back.remove(); return; }
        const el = ev.target.closest('[data-sp]');
        if (!el) return;
        const k = el.dataset.sp;
        if (k === 'rating') { ui.sample.rating = el.dataset.v; draw(); }
        if (k === 'shot') { const v = el.dataset.v; if (ui.sample.shots.has(v)) ui.sample.shots.delete(v); else ui.sample.shots.add(v); draw(); }
        if (k === 'go') {
            const tpls = chosenTemplates('sample');
            back.remove();
            ui.busyRefs.add(ref.id); redraw();
            const picked = [];
            try {
                for (const t of tpls) {
                    await E.makeSampleFor(ref, t, { onPlan: p => picked.push(p) });
                    redraw();
                }
                const chars = picked.map(p => p.character).filter(Boolean).join('、');
                const fb = picked.some(p => p.source === 'fallback') ? ' · 内置词池' : '';
                toastr.success(`例图已保存（${tpls.length} 张${chars ? '：' + chars : ''}${fb}）`, '智库', { timeOut: 2800 });
            } catch (e) { toastr.error(e.message, '生成例图失败'); }
            finally { ui.busyRefs.delete(ref.id); redraw(); }
        }
    });
}

/** 选中的组合对应哪些例图规格 id */
function chosenTemplates(scope) {
    const o = scope === 'batch' ? ui.batch : ui.sample;
    const rs = o.rating === 'both' ? ['sfw', 'nsfw'] : [o.rating];
    const ss = scope === 'batch'
        ? (o.shot === 'all' ? ['head', 'bust', 'full'] : [o.shot || 'random'])
        : Object.keys(M.SHOTS).filter(k => o.shots.has(k));
    return rs.flatMap(r => ss.filter(sh => SAMPLE_SHOTS[sh]).map(sh => `${r}_${sh}`));
}

function pcParamCard(ref, it) {
    const s = N.settings(), at = `data-tparam="${ref.type}:${ref.id}"`, v = k => esc(String(it[k] ?? ''));
    const nameOf = (list, x) => (list.find(m => m[0] === x) || [x, x])[1];
    const set = [
        it.model && nameOf(N.MODELS, it.model),
        it.sampler && nameOf(N.SAMPLERS, it.sampler),
        String(it.steps ?? '').trim() && it.steps + ' 步',
        String(it.cfg ?? '').trim() && 'CFG ' + it.cfg,
        String(it.rescale ?? '').trim() && 'Rescale ' + it.rescale,
        it.schedule,
    ].filter(Boolean);
    return `<section class="pc-card pc-pad pc-mt"><details class="pc-fold" ${set.length ? 'open' : ''}><summary><b>出图参数</b><i>${esc(set.length ? set.join(' · ') : '跟设置走')}</i></summary><div class="pc-fold-in">
      <div class="pc-hint" style="margin-top:0">用这串出图时自动套用这些参数（正文插图、例图、生图页都算），不改全局设置。留空则跟全局设置走。</div>
      <label class="pc-field pc-mt-s"><span>模型</span><select class="pc-input" ${at} data-field="model"><option value="">跟设置（${esc(nameOf(N.MODELS, s.novelaimode))}）</option>${N.MODELS.map(([m, t]) => `<option value="${m}" ${it.model === m ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <div class="pc-grid2 pc-mt-s" style="gap:8px">
        <label class="pc-field"><span>采样器</span><select class="pc-input" ${at} data-field="sampler"><option value="">跟设置（${esc(nameOf(N.SAMPLERS, s.novelai_sampler))}）</option>${N.SAMPLERS.map(([m, t]) => `<option value="${m}" ${it.sampler === m ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <label class="pc-field"><span>噪声表</span><select class="pc-input" ${at} data-field="schedule"><option value="">跟设置（${esc(s.Schedule || 'karras')}）</option>${N.SCHEDULES.map(([m, t]) => `<option value="${m}" ${it.schedule === m ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <label class="pc-field"><span>步数</span><input class="pc-input" type="number" min="1" max="50" ${at} data-field="steps" value="${v('steps')}" placeholder="${esc(String(s.novelai_steps))}"></label>
        <label class="pc-field"><span>CFG</span><input class="pc-input" type="number" min="0" max="30" step="0.1" ${at} data-field="cfg" value="${v('cfg')}" placeholder="${esc(String(s.nai3Scale))}"></label>
        <label class="pc-field"><span>Rescale</span><input class="pc-input" type="number" min="0" max="1" step="0.02" ${at} data-field="rescale" value="${v('rescale')}" placeholder="${esc(String(s.cfg_rescale))}"></label>
      </div>
      <div class="pc-actions wrap pc-mt-s"><button class="pc-pill dashed tiny" data-act="tparamnow" data-tp="${ref.type}:${ref.id}">填入当前设置</button>${set.length ? `<button class="pc-pill dashed tiny" data-act="tparamclear" data-tp="${ref.type}:${ref.id}">全部清空</button>` : ''}</div>
    </div></details></section>`;
}
function viewArtist(d) {
    const a = d.artists[ui.detailId];
    if (!a) { ui.view = 'book'; return viewBook(d); }
    const ref = { type: 'artist', id: a.id };
    const groups = M.groupsContaining(d, a.id);
    return `
    ${detailHead(d, ref, `<h2 class="pc-dtitle mono">${esc(a.tag.replace(/^artist:/, ''))}</h2>`)}
    ${M.banInfo(d, a.tag) ? `<div class="pc-card pc-pad pc-mt-s pc-ban-card"><b>已拉黑</b>${M.banInfo(d, a.tag).note ? `：${esc(M.banInfo(d, a.tag).note)}` : ''}<button class="pc-pill dashed tiny" data-act="unban" data-tag="${esc(a.tag)}">取消拉黑</button></div>` : ''}
    ${galleryHtml(d, ref)}
    <section class="pc-card pc-pad pc-mt">
      ${label('画师名（发送的就是这个）')}
      <div class="pc-strrow"><p class="pc-quote small mono">${markStr(d, a.tag)}</p><button class="pc-round dashed" data-act="copytext" data-text="${esc(a.tag)}" aria-label="复制">${SYM.copy}</button></div>
    </section>
    <section class="pc-card pc-pad pc-mt">
      <b>标签</b><div class="pc-chips wrap">${tagChips(d, ref)}</div>
      <b class="pc-block pc-mt-s">备注</b>
      <textarea class="pc-textarea small" data-bind-artist="${a.id}" placeholder="适合什么题材、权重心得…">${esc(a.note)}</textarea>
    </section>
    ${pcParamCard(ref, a)}
    <section class="pc-card pc-pad pc-mt">
      <b>在哪些画师组里</b>
      <div class="pc-chips wrap">${groups.map(g => `<button class="pc-pill gold" data-act="open" data-type="group" data-id="${g.id}">${esc(g.name)} ›</button>`).join('') || '<span class="pc-dim">还不在任何画师组里</span>'}</div>
    </section>
    <div class="pc-center pc-mt"><button class="pc-pill dashed" data-act="share" ${refAttr(ref)}>分享</button></div>
    <div class="pc-center pc-mt">${M.banInfo(d, a.tag) ? '' : `<button class="pc-pill dashed danger" data-act="ban" data-tag="${esc(a.tag)}">拉黑这个画师</button> `}<button class="pc-pill dashed danger" data-act="delete" ${refAttr(ref)}>删除这个画师</button></div>
    <div style="height:24px"></div>`;
}

function viewGroup(d) {
    const g = d.groups[ui.detailId];
    if (!g) { ui.view = 'book'; return viewBook(d); }
    const ref = { type: 'group', id: g.id };
    const str = M.ticketString(d, ref);
    return `
    ${detailHead(d, ref, `<input class="pc-dtitle" data-bind-group="${g.id}" data-field="name" value="${esc(g.name)}" aria-label="画师组名字">`)}
    ${galleryHtml(d, ref)}
    <section class="pc-card pc-pad pc-mt">
      ${label('画师串（发送的就是这一串）')}
      <div class="pc-strrow"><p class="pc-quote small mono">${markStr(d, str)}</p><button class="pc-round dashed" data-act="copytext" data-text="${esc(str)}" aria-label="复制">${SYM.copy}</button></div>
      <label class="pc-field pc-mt-s"><span>负面（选这串时一起换上，可不填）</span><textarea class="pc-textarea small mono" data-bind-group="${g.id}" data-field="neg" placeholder="比如 1girl, text">${esc(g.neg || '')}</textarea></label>
    </section>
    <section class="pc-card pc-pad pc-mt">
      <b>标签</b><div class="pc-chips wrap">${tagChips(d, ref)}</div>
      <b class="pc-block pc-mt-s">备注</b>
      <textarea class="pc-textarea small" data-bind-group="${g.id}" data-field="note" placeholder="适合什么题材、配哪个氛围…">${esc(g.note)}</textarea>
    </section>
    ${pcParamCard(ref, g)}
    <section class="pc-card pc-pad pc-mt">
      <div class="pc-row-between"><b>组里的画师 · ${g.members.length}</b><button class="pc-pill dashed tiny" data-act="addmember" data-id="${g.id}">＋ 加画师</button></div>
      ${g.members.map((m, i) => memberRow(d, g, m, i)).join('')}
      <div class="pc-center pc-mt-s"><button class="pc-pill dashed tiny" data-act="samplemembers" data-id="${g.id}">给每位画师生成例图</button></div>
    </section>
    <details class="pc-fold"><summary><b>更多</b><i>画师后面跟的词 · 整串改写 · 分享</i></summary><div class="pc-fold-in">
      <label class="pc-field"><span>画师后面跟的词（比如年份，可不填）</span><input class="pc-input" data-bind-group="${g.id}" data-field="extra" value="${esc(g.extra)}" placeholder="比如 year 2024"></label>
      <div class="pc-actions wrap"><button class="pc-btn" data-act="editstring" data-id="${g.id}">整串改写</button><button class="pc-btn" data-act="share" ${refAttr(ref)}>分享</button></div>
    </div></details>
    <div class="pc-center pc-mt"><button class="pc-pill dashed danger" data-act="delete" ${refAttr(ref)}>删除这个画师组</button></div>
    <div style="height:24px"></div>`;
}

function memberRow(d, g, m, i) {
    const a = d.artists[m.artistId];
    if (!a) return '';
    const ref = { type: 'artist', id: a.id };
    const cover = a.images.find(x => !x.nsfw) || a.images[0];
    const ban = M.banInfo(d, a.tag);
    return `<div class="pc-mem ${ban ? 'banned' : ''}">
      <button class="pc-mem-av" data-act="open" ${refAttr(ref)}>${cover ? `<img src="${esc(imgUrl(cover))}" alt="">` : ''}</button>
      <button class="pc-mem-name" data-act="open" ${refAttr(ref)}><b class="mono">${esc(a.tag.replace(/^artist:/, ''))}</b><small>${ban ? '黑名单' + (ban.note ? '：' + esc(ban.note) : '') : a.images.length ? a.images.length + ' 张例图' : '还没有例图'}</small></button>
      <div class="pc-stepper">
        <button data-act="weight" data-id="${g.id}" data-i="${i}" data-d="-0.05" aria-label="减权重">−</button>
        <span>${M.fmtWeight(m.weight)}</span>
        <button data-act="weight" data-id="${g.id}" data-i="${i}" data-d="0.05" aria-label="加权重">＋</button>
      </div>
      <button class="pc-x" data-act="rmmember" data-id="${g.id}" data-i="${i}" aria-label="移出这个组">×</button>
    </div>`;
}

// ═════════════════════ 局部重绘 ═════════════════════

/** 在图上涂要重画的地方，写这块画什么，生成后把新图交给 onDone */
function openInpaintEditor(src, { pos = '', neg = '', onDone } = {}) {
    if (N.settings().naiMode === 'tavern') { toastr.warning('「用酒馆里的 key」不能局部重绘，到设置里改成「填我的 key」', '局部重绘'); return; }
    DOC.querySelector('.pc-inpaint')?.remove();
    const box = DOC.createElement('div');
    box.className = 'pc-inpaint pc-modal-backdrop';
    box.innerHTML = `<section class="pc-ip">
      <div class="pc-row-between"><h3 class="pc-h3" style="margin:0">局部重绘</h3><button class="pc-icon-btn" data-ip="close" aria-label="关闭">${ICON.close}</button></div>
      <div class="pc-dim small">用手指涂要重画的地方（红色），其他地方不变。</div>
      <div class="pc-ip-stage"><canvas class="pc-ip-img"></canvas><canvas class="pc-ip-mask"></canvas></div>
      <div class="pc-ip-tools">
        <div class="pc-seg" style="flex:1"><button class="on" data-ip="draw">涂</button><button data-ip="erase">擦</button></div>
        <label class="pc-slider" style="flex:1.4"><span>笔刷</span><input type="range" min="8" max="120" value="40" data-ip-size><b>40</b></label>
        <button class="pc-pill dashed tiny" data-ip="clear">清空</button>
      </div>
      <label class="pc-label">这块要画成什么（写全一点，画师串也带上）</label>
      <textarea class="pc-textarea small mono" data-ip-pos>${esc(pos)}</textarea>
      <label class="pc-label">负面</label>
      <textarea class="pc-textarea tiny mono" data-ip-neg>${esc(neg)}</textarea>
      <label class="pc-slider"><span>改动多少</span><input type="range" min="0.1" max="1" step="0.01" value="0.7" data-ip-str><b>0.70</b></label>
      <div class="pc-hint">越大改得越多。只想修一点点细节用 0.4 左右。</div>
      <button class="pc-btn dark big pc-mt-s" data-ip="go">${seal()}重画涂的地方</button>
    </section>`;
    pcMount(box);
    const imgC = box.querySelector('.pc-ip-img'), maskC = box.querySelector('.pc-ip-mask');
    const img = new Image();
    const data = DOC.createElement('canvas'); // 原图大小的遮罩：白 = 重画
    let mode = 'draw', size = 40, drawing = false, last = null;
    img.onload = () => {
        const W = img.naturalWidth, H = img.naturalHeight;
        for (const c of [imgC, maskC]) { c.width = W; c.height = H; }
        imgC.getContext('2d').drawImage(img, 0, 0);
        data.width = W; data.height = H;
        const dc = data.getContext('2d'); dc.fillStyle = '#000'; dc.fillRect(0, 0, W, H);
    };
    img.src = src;
    const pt = ev => { const r = maskC.getBoundingClientRect(); return { x: (ev.clientX - r.left) * maskC.width / r.width, y: (ev.clientY - r.top) * maskC.height / r.height, k: maskC.width / r.width }; };
    const stroke = (a, b) => {
        const r = size * a.k / 2;
        for (const [ctx, col] of [[maskC.getContext('2d'), 'rgba(220,40,40,.55)'], [data.getContext('2d'), '#fff']]) {
            ctx.save();
            ctx.globalCompositeOperation = mode === 'erase' && ctx.canvas === maskC ? 'destination-out' : 'source-over';
            ctx.strokeStyle = ctx.fillStyle = mode === 'erase' && ctx.canvas === data ? '#000' : col;
            ctx.lineWidth = r * 2; ctx.lineCap = 'round';
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
            ctx.restore();
        }
    };
    maskC.addEventListener('pointerdown', ev => { drawing = true; maskC.setPointerCapture(ev.pointerId); last = pt(ev); stroke(last, last); });
    maskC.addEventListener('pointermove', ev => { if (!drawing) return; const p = pt(ev); stroke(last, p); last = p; });
    for (const t of ['pointerup', 'pointercancel']) maskC.addEventListener(t, () => { drawing = false; });
    box.addEventListener('input', ev => {
        const t = ev.target;
        if (t.matches('[data-ip-size]')) { size = Number(t.value); t.nextElementSibling.textContent = t.value; }
        if (t.matches('[data-ip-str]')) t.nextElementSibling.textContent = Number(t.value).toFixed(2);
    });
    box.addEventListener('click', async ev => {
        const el = ev.target.closest('[data-ip]');
        if (!el) return;
        const k = el.dataset.ip;
        if (k === 'close') box.remove();
        if (k === 'draw' || k === 'erase') { mode = k; box.querySelectorAll('[data-ip="draw"],[data-ip="erase"]').forEach(b => b.classList.toggle('on', b === el)); }
        if (k === 'clear') { maskC.getContext('2d').clearRect(0, 0, maskC.width, maskC.height); const dc = data.getContext('2d'); dc.fillStyle = '#000'; dc.fillRect(0, 0, data.width, data.height); }
        if (k === 'go') {
            const mask = alignMask(data);
            if (!mask) { toastr.warning('先涂一下要重画的地方', '局部重绘'); return; }
            el.disabled = true; el.lastChild.textContent = '重画中…';
            try {
                const out = await E.inpaint({
                    image: imgC.toDataURL('image/png'), mask, width: img.naturalWidth, height: img.naturalHeight,
                    pos: box.querySelector('[data-ip-pos]').value, neg: box.querySelector('[data-ip-neg]').value,
                    strength: Number(box.querySelector('[data-ip-str]').value),
                });
                box.remove();
                onDone?.(out);
                toastr.success('重画好了', '局部重绘');
            } catch (e) {
                toastr.error(e.message, '局部重绘失败', { timeOut: 8000 });
                el.disabled = false; el.lastChild.textContent = '重画涂的地方';
            }
        }
    });
}

/** 遮罩按 8 像素对齐（NovelAI 要这样），没涂就返回 null */
function alignMask(src) {
    const W = src.width, H = src.height;
    const s = src.getContext('2d').getImageData(0, 0, W, H).data;
    const out = DOC.createElement('canvas'); out.width = W; out.height = H;
    const oc = out.getContext('2d');
    oc.fillStyle = '#000'; oc.fillRect(0, 0, W, H); oc.fillStyle = '#fff';
    let any = false;
    for (let by = 0; by < H; by += 8) for (let bx = 0; bx < W; bx += 8) {
        let hit = false;
        for (let y = by; y < Math.min(by + 8, H) && !hit; y++) for (let x = bx; x < Math.min(bx + 8, W); x++) { if (s[(y * W + x) * 4] > 128) { hit = true; break; } }
        if (hit) { oc.fillRect(bx, by, 8, 8); any = true; }
    }
    return any ? out.toDataURL('image/png') : null;
}

// ═════════════════════ 服装设计 ═════════════════════

/** 按剧情给角色设计衣服；设计好的可以存进衣柜、生成展示图 */
function openOutfitDesigner({ mesId = null } = {}) {
    const d = getData();
    const cast = C.currentCast();
    if (!cast.length) { toastr.warning('先打开一张角色卡', '服装设计'); return; }
    const picked = new Set(cast.filter(x => x.on && x.group === 'char').map(x => x.key));
    if (!picked.size) cast.filter(x => x.group === 'char').forEach(x => picked.add(x.key));
    let demand = '', busy = false, results = [], err = '';
    DOC.querySelector('.pc-od-back')?.remove();
    const back = DOC.createElement('div');
    back.className = 'pc-sheet-backdrop pc-od-back fresh'; setTimeout(() => back.classList.remove('fresh'), 400);
    const openedAt = Date.now();
    const draw = () => {
        back.innerHTML = `<section class="pc-sheet pc-od">
          <div class="pc-sheet-grip" aria-hidden="true"></div>
          <div class="pc-row-between"><h3 class="pc-h3" style="margin:0">设计服装</h3><button class="pc-icon-btn small" data-od="close" aria-label="关闭">${ICON.close}</button></div>
          <div class="pc-dim small">AI 读${mesId != null ? `第 ${mesId} 楼和前面` : '最近'}的剧情，给选中的角色设计衣服。</div>
          ${label('给谁设计')}
          <div class="pc-chips wrap">${cast.map(x => `<button class="pc-pill ${picked.has(x.key) ? 'on' : 'dashed'}" data-od="who" data-key="${esc(x.key)}">${esc(x.char.name)}</button>`).join('')}</div>
          ${label('想要什么（可不填，不填就按剧情）')}
          <textarea class="pc-textarea small" data-od-demand placeholder="比如：冬天约会穿的、正式晚宴、两人穿情侣装">${esc(demand)}</textarea>
          <button class="pc-btn dark big pc-mt-s" data-od="go" ${busy || !picked.size ? 'disabled' : ''}>${seal()}${busy ? '<span class="pc-busy">AI 设计中</span>' : results.length ? '再设计一次' : '开始设计'}</button>
          ${err ? `<div class="pc-warn">${esc(err)}</div>` : ''}
          ${results.map((r, i) => `<div class="pc-odres">
            <div class="pc-row-between"><b>${esc(r.owner)} · ${esc(r.name)}</b>${r.saved ? '<span class="pc-dim small">✓ 已存进衣柜</span>' : ''}</div>
            <div class="pc-pairs">${r.tags.map(t => `<span class="pc-pair"><span class="mono" style="padding:6px 10px 6px 12px;font-size:13px">${esc(t.en)}${t.zh ? `<em>${esc(t.zh)}</em>` : ''}</span></span>`).join('')}</div>
            <div class="pc-actions wrap">
              ${r.saved ? '' : `<button class="pc-btn" data-od="save" data-i="${i}">存进衣柜</button><button class="pc-btn" data-od="wear" data-i="${i}">存并固定穿</button>`}
              <button class="pc-btn" data-od="img" data-i="${i}" ${r.busy ? 'disabled' : ''}>${r.busy ? '<span class="pc-busy">生成中</span>' : r.image ? '再生成一张' : '生成展示图'}</button>
            </div>
            ${r.image ? `<img class="pc-outimg" src="${esc(r.image)}" alt="" data-od="view" data-src="${esc(r.image)}">` : ''}
          </div>`).join('')}
        </section>`;
    };
    draw();
    pcMount(back);
    const charOf = r => cast.map(x => x.char).find(c => c.name === r.owner) || cast.map(x => x.char).find(c => r.owner.includes(c.name) || c.name.includes(r.owner));
    const saveOne = (r, wear) => {
        const c = charOf(r);
        if (!c) throw new Error(`找不到角色「${r.owner}」`);
        const o = { id: M.uid('o_'), name: r.name || '新衣服', tags: r.tags };
        c.outfits.push(o);
        if (wear) { c.outfitId = o.id; c.outfitMode = 'fixed'; }
        C.saveChar(c);
        r.saved = true;
        return c;
    };
    back.addEventListener('input', ev => { if (ev.target.matches('[data-od-demand]')) demand = ev.target.value; });
    back.addEventListener('click', async ev => {
        if (ev.target === back) { if (Date.now() - openedAt > 400) back.remove(); return; }
        const el = ev.target.closest('[data-od]');
        if (!el) return;
        buzz();
        const k = el.dataset.od;
        const r = results[Number(el.dataset.i)];
        try {
            if (k === 'close') { back.remove(); if (root?.classList.contains('open')) render(); return; }
            if (k === 'view') { openViewer(el.dataset.src); return; }
            if (k === 'who') { const key = el.dataset.key; if (picked.has(key)) picked.delete(key); else picked.add(key); draw(); return; }
            if (k === 'go') {
                busy = true; err = ''; draw();
                const chat = SillyTavern.getContext().chat || [];
                const upTo = mesId != null ? mesId : chat.length - 1;
                const text = chat.slice(Math.max(0, upTo - 7), upTo + 1).filter(m => !m.is_system).map(m => `${m.name}: ${String(m.mes || '').replace(/<[^>]+>/g, '')}`).join('\n\n');
                const chars = cast.filter(x => picked.has(x.key)).map(x => ({ name: x.char.name, appearance: C.tagText(x.char.appearance) }));
                try { results = await T.designOutfitsFromChat(text, chars, demand.trim()); if (!results.length) err = 'AI 没给出能用的衣服，换个说法再试'; }
                catch (e) { err = e.message; }
                busy = false; draw();
                return;
            }
            if (k === 'save' || k === 'wear') { const c = saveOne(r, k === 'wear'); toastr.success(`已存进${c.name}的衣柜${k === 'wear' ? '，并设为固定穿' : ''}`, '服装设计', { timeOut: 2000 }); draw(); return; }
            if (k === 'img') {
                if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '服装设计'); return; }
                const c = charOf(r);
                r.busy = true; draw();
                try {
                    const pos = M.mergeTags(d.active ? M.ticketString(d, d.active) : '', c ? C.tagText(c.appearance) : '1boy', C.tagText(r.tags), 'solo, full body, standing, looking at viewer, simple background, white background');
                    const { positive, negative } = E.composeStudio({ pos, neg: c?.negative || '' });
                    r.image = await E.generateFull({ positive, negative, width: 768, height: 1344, director: c?.charRef ? await E.charRefs([c.charRef]) : undefined });
                } catch (e) { toastr.error(e.message, '生成失败'); }
                r.busy = false; draw();
            }
        } catch (e) { toastr.error(e.message, '服装设计'); }
    });
}

// ═════════════════════ 角色 ═════════════════════

const sw2 = (on, attrs) => `<label class="pc-switch only"><input type="checkbox" ${attrs} ${on ? 'checked' : ''}><span></span></label>`;
const av = (c, cls = 'pc-av') => { const u = C.avatarUrl(c); return `<span class="${cls}">${u ? `<img src="${esc(u)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`; };

const IMG_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>';
const castTop = () => `<div class="pc-seg"><button class="${ui.castTop !== 'wardrobe' ? 'on' : ''}" data-act="casttop" data-v="chars">角色</button><button class="${ui.castTop === 'wardrobe' ? 'on' : ''}" data-act="casttop" data-v="wardrobe">衣柜 · ${C.wardrobe().length}</button></div>`;

// ───────────── 从穿搭管理器导入（只读它的数据，不改它） ─────────────
const OM_BASE = '/api/plugins/outfit-manager';
const OM_SHARED = '__shared__';
/** 一个分区（User / 某个角色）→ 要导入的衣服列表 */
function omOutfits(part, assets) {
    const accs = Array.isArray(part?.accessories) ? part.accessories : [];
    return (Array.isArray(part?.outfits) ? part.outfits : []).filter(o => o && (o.description || o.imageData || o.name)).map(o => {
        const kits = Array.isArray(o.kits) ? o.kits : [];
        const kit = kits.find(k => k && k.id === o.activeKitId) || kits[0];
        const off = new Set(kit?.disabledAccIds || []);
        const acc = (kit?.accIds || []).filter(id => !off.has(id)).map(id => accs.find(a => a && a.id === id)).filter(Boolean);
        return { id: String(o.id || ''), name: String(o.name || '').trim(), desc: String(o.description || '').trim(), image: omImage(o.imageData, assets), accDescs: acc.map(a => [a.name, a.description].filter(Boolean).join('：')).filter(Boolean) };
    });
}
function omImage(v, assets) {
    v = typeof v === 'string' ? v : '';
    if (!v || v.startsWith('data:')) return v;
    const k = v.startsWith(OM_BASE + '/images/') ? v.slice((OM_BASE + '/images/').length) : '';
    if (k && assets?.[k]) return assets[k];
    return v.startsWith('/') || /^https?:/.test(v) ? v : '';
}
/** 它导出的 .json（完整备份 / 只 User / 单个角色 / 全部角色）→ 分组 */
function omGroupsFromJson(j) {
    if (!j || typeof j !== 'object') throw new Error('不是穿搭管理器导出的文件');
    const assets = j._assets || {};
    const groups = [];
    const add = (label, isUser, part) => { const outfits = omOutfits(part, assets); if (outfits.length) groups.push({ label, isUser, outfits }); };
    if (j.type === 'char') add(String(j.charName || '角色'), false, j);
    else {
        if (j.type !== 'chars_all' && Array.isArray(j.outfits)) add('User', true, j);
        for (const [name, part] of Object.entries(j.chars || {})) add(name === OM_SHARED ? '通用衣柜' : name, false, part);
    }
    if (!groups.length) throw new Error('文件里没有穿搭');
    return groups;
}
/** v2 数据：meta + 分区 → 分组 */
function omGroupsFromParts(meta, getPart) {
    const groups = [];
    const add = (label, isUser, part) => { const outfits = omOutfits(part, {}); if (outfits.length) groups.push({ label, isUser, outfits }); };
    add('User', true, getPart('user:__default__'));
    for (const ci of meta?.charIndex || []) if (ci?.partKey) add(ci.name === OM_SHARED || ci.id === OM_SHARED ? '通用衣柜' : String(ci.name || '角色'), false, getPart(ci.partKey));
    return groups;
}
/** 直接读：先找它的后端，再找浏览器里的 IndexedDB，最后是最老的 localStorage */
async function omReadLocal() {
    try {
        const r = await fetch(OM_BASE + '/partitions/keys', { credentials: 'same-origin' });
        const j = r.ok ? await r.json().catch(() => null) : null;
        if (j?.ok && Array.isArray(j.keys)) {
            const parts = {};
            for (const k of j.keys) {
                const pr = await fetch(OM_BASE + '/partitions/' + encodeURIComponent(k), { credentials: 'same-origin' });
                const pj = pr.ok ? await pr.json().catch(() => null) : null;
                if (pj?.ok && pj.data) parts[k] = pj.data;
            }
            const groups = omGroupsFromParts(parts.meta, k => parts[k]);
            if (groups.length) return groups;
        }
    } catch { /* 没装后端 */ }
    const idb = P.indexedDB || indexedDB;
    try {
        if (idb.databases) { const list = await idb.databases(); if (!list.some(x => x.name === 'outfit_mgr_db')) throw 0; }
        const db = await new Promise((ok, bad) => {
            const req = idb.open('outfit_mgr_db');
            req.onupgradeneeded = e => e.target.transaction.abort(); // 不存在就别新建
            req.onsuccess = () => ok(req.result); req.onerror = () => bad(req.error);
        });
        try {
            if (db.objectStoreNames.contains('data')) {
                const all = await new Promise((ok, bad) => {
                    const st = db.transaction('data', 'readonly').objectStore('data');
                    const out = {}; const cur = st.openCursor();
                    cur.onsuccess = e => { const c = e.target.result; if (c) { out[c.key] = c.value; c.continue(); } else ok(out); };
                    cur.onerror = () => bad(cur.error);
                });
                const groups = all.meta ? omGroupsFromParts(all.meta, k => all[k]) : all.main ? omGroupsFromJson(all.main) : [];
                if (groups.length) return groups;
            }
        } finally { db.close(); }
    } catch { /* 没有 */ }
    try { const raw = (P.localStorage || localStorage).getItem('outfit_mgr_v4'); if (raw) return omGroupsFromJson(JSON.parse(raw)); } catch { /* 没有 */ }
    throw new Error('这个酒馆里没找到穿搭管理器的数据。可以在它里面点「导出」，再选那个 .json 导入');
}
function omDefaultTarget(g, people) {
    if (g.isUser) return C.currentPersonaKey?.() || '';
    return people.find(p => p.name === g.label)?.key || '';
}
function openOmImport() {
    const people = [...C.stCards(), ...C.stPersonas()];
    const box = modal(`<h3 class="pc-h3">从穿搭管理器导入</h3>
      <div class="pc-dim small">只读它的数据，不会改动穿搭管理器。文字描述会用 AI 转成标签。</div>
      <div class="pc-actions wrap pc-mt-s" data-om-src><button class="pc-btn dark" type="button" data-om="local">读这个酒馆里的</button><label class="pc-btn">选导出的 .json<input type="file" accept=".json,application/json" data-om-file hidden></label></div>
      <div data-om-body></div>
      <p class="pc-dim small" data-om-status role="status" aria-live="polite"></p>
      <div class="pc-actions"><button class="pc-btn" type="button" data-om="close">关闭</button><button class="pc-btn dark" type="button" data-om="go" hidden>开始导入</button></div>`);
    box.style.maxHeight = '90dvh'; box.style.overflowY = 'auto';
    const body = box.querySelector('[data-om-body]'), status = box.querySelector('[data-om-status]'), goBtn = box.querySelector('[data-om="go"]');
    let groups = null, running = false, stop = false;
    const say = t => { status.textContent = t; };
    const show = gs => {
        groups = gs;
        const opt = sel => `<option value="" ${!sel ? 'selected' : ''}>只存进衣柜</option>` + people.map(p => `<option value="${esc(p.key)}" ${p.key === sel ? 'selected' : ''}>给${esc(p.name)}${p.kind === 'user' ? '（人设）' : ''}</option>`).join('');
        body.innerHTML = `<div class="pc-mt-s">${gs.map((g, i) => `<div class="pc-om-row"><label class="pc-switch"><input type="checkbox" data-om-on="${i}" checked><span></span><b>${esc(g.label)}</b><i class="pc-dim" style="font-style:normal;font-size:12px">${g.outfits.length} 套</i></label>
          <select class="pc-mini-select" data-om-to="${i}">${opt(omDefaultTarget(g, people))}</select></div>`).join('')}</div>
          <label class="pc-switch"><input type="checkbox" data-om-vision ${T.currentApi ? 'checked' : ''}><span></span>只有图没写描述的，用 AI 看图<small>要能识图的模型</small></label>`;
        goBtn.hidden = false;
        say(`找到 ${gs.reduce((a, g) => a + g.outfits.length, 0)} 套。选好给谁，点「开始导入」。`);
    };
    box.addEventListener('click', async ev => {
        const act = ev.target.closest('[data-om]')?.dataset.om;
        if (act === 'close') { if (running) { stop = true; say('正在停…'); } else box.closeModal(); }
        if (act === 'local' && !running) { say('正在找…'); try { show(await omReadLocal()); } catch (e) { say(e.message); } }
        if (act === 'go' && !running && groups) await run();
    });
    box.querySelector('[data-om-file]').addEventListener('change', async ev => {
        const f = ev.target.files[0]; ev.target.value = '';
        if (!f || running) return;
        try { show(omGroupsFromJson(JSON.parse(await f.text()))); } catch (e) { say('读不了：' + e.message); }
    });
    async function run() {
        const d = getData();
        const vision = !!box.querySelector('[data-om-vision]')?.checked;
        const jobs = [];
        groups.forEach((g, i) => { if (box.querySelector(`[data-om-on="${i}"]`)?.checked) for (const o of g.outfits) jobs.push({ o, to: box.querySelector(`[data-om-to="${i}"]`)?.value || '' }); });
        if (!jobs.length) { say('一组都没选'); return; }
        running = true; stop = false; goBtn.disabled = true;
        box.querySelectorAll('[data-om-src] button, [data-om-src] input, [data-om-on], [data-om-to], [data-om-vision]').forEach(x => { x.disabled = true; });
        const seen = new Set([...C.wardrobe().map(x => x.o.from).filter(Boolean)]);
        let done = 0, skipped = 0, noTags = 0;
        for (let n = 0; n < jobs.length && !stop; n++) {
            const { o, to } = jobs[n];
            const from = 'om:' + o.id;
            if (o.id && seen.has(from)) { skipped++; continue; }
            say(`正在导入 ${n + 1}/${jobs.length}：${o.name || '没名字的穿搭'}`);
            let tags = [], image = '', name = o.name;
            let du = '';
            if (o.image) { try { du = o.image.startsWith('data:') ? o.image : await urlToDataUrl(o.image); } catch { du = ''; } }
            try {
                if (o.desc || o.accDescs.length) tags = await T.outfitFromText(o.name, o.desc, o.accDescs);
                else if (du && vision) { const r = await T.outfitFromImage(await shrinkDataUrl(du, 1024, 0.88)); tags = r.tags; name ||= r.name; }
            } catch (e) { console.warn('[智库] 穿搭管理器导入：转标签失败', e); }
            if (du) { try { image = (await uploadImage(await shrinkDataUrl(du, 768), `outfit_${M.uid('')}`)).path; } catch { image = ''; } }
            if (!tags.length) noTags++;
            const out = { id: M.uid('o_'), name: (name || '导入的穿搭').slice(0, 20), tags, ...(image ? { image } : {}), from, ...(o.desc ? { note: o.desc.slice(0, 2000) } : {}) };
            if (to) { const c = C.getChar(to); if (c) { c.outfits.push(out); if (!c.outfitId) c.outfitId = out.id; C.saveChar(c); } else d.outfits[out.id] = out; }
            else d.outfits[out.id] = out;
            seen.add(from); done++;
            commit({ silent: true });
        }
        running = false; goBtn.disabled = false;
        commit();
        say(`${stop ? '停了。' : '好了。'}导入 ${done} 套${skipped ? `，${skipped} 套以前导过、跳过了` : ''}${noTags ? `，${noTags} 套没转出标签（AI 没接上或只有图），打开改一下` : ''}。`);
        goBtn.hidden = true;
        ui.view = 'cast'; ui.castTop = 'wardrobe'; ui.wardFilter = 'all';
        render();
    }
}

function viewWardrobe(d) {
    const all = C.wardrobe();
    const owners = [...new Map(all.filter(x => x.owner).map(x => [x.owner.key, x.owner])).values()];
    const q = ui.wardSearch.trim().toLowerCase();
    const list = all.filter(x => (ui.wardFilter === 'all' || (ui.wardFilter === 'none' ? !x.owner : x.owner?.key === ui.wardFilter))
        && (!q || (x.o.name + ' ' + C.tagText(x.o.tags) + ' ' + x.o.tags.map(t => t.zh).join(' ')).toLowerCase().includes(q)));
    return `${castTop()}
    <div class="pc-outmake">
      <label class="pc-btn dark">${IMG_ICON} 图片（可多选）<input type="file" accept="image/*" multiple data-wardimg hidden></label>
      <button class="pc-btn" data-act="wardmix">✦ 配饰搭配</button>
      <button class="pc-btn" data-act="wardai">✦ AI 设计</button>
      <button class="pc-btn" data-act="wardnew">＋ 自己写</button>
      <button class="pc-btn" data-act="omimport">从穿搭管理器导入</button>
    </div>
    <label class="pc-search pc-mt-s"><span class="pc-sr">搜索</span>${ICON.search}<input data-bind="wardSearch" value="${esc(ui.wardSearch)}" placeholder="搜衣服名、标签"></label>
    ${ui.wardBatch ? `<div class="pc-card pc-pad pc-mt-s pc-row-between"><span class="pc-dim small">批量读图：${ui.wardBatch.done} / ${ui.wardBatch.total} · 已存 ${ui.wardBatch.saved} 套</span><button class="pc-pill tiny danger" data-act="wardbatchstop">${ui.wardBatch.stop ? '当前张完就停' : '停止'}</button></div>` : ''}
    <div class="pc-row-between pc-mt-s">
      <div class="pc-chips" style="margin:0">${[['all', '全部'], ...owners.map(c => [c.key, c.name]), ['none', '没给谁穿']].map(([k, t]) => `<button class="pc-pill ${ui.wardFilter === k ? 'on' : 'dashed'}" data-act="wardfilter" data-v="${esc(k)}">${esc(t)}</button>`).join('')}</div>
      <button class="pc-pill dashed tiny" data-act="wardfit">${d.options.wardFit === 'contain' ? '展示整张' : '裁成一样高'}</button>
    </div>
    <div class="pc-grid2 pc-mt-s">${list.map(({ o, owner }) => `<article class="pc-ticket" data-act="openoutfit" data-owner="${esc(owner?.key || '')}" data-id="${esc(o.id)}">
        <div class="pc-ticket-img" ${d.options.wardFit === 'contain' ? 'style="aspect-ratio:auto;min-height:120px"' : ''}>${o.image ? `<img src="${esc(o.image.startsWith('data:') ? o.image : '/' + o.image.replace(/^\/+/, ''))}" loading="lazy" alt="" style="${d.options.wardFit === 'contain' ? 'height:auto;object-fit:contain' : 'object-position:top'}">` : '<span>还没有图</span>'}</div>
        <div class="pc-ticket-text"><b>${esc(o.name)}</b><small>${o.tags.length} 个标签</small><span class="pc-state ${owner ? '' : 'todo'}">${owner ? '穿在：' + esc(owner.name) : '还没给谁穿'}</span></div></article>`).join('')
        || empty('衣柜是空的', '点上面「图片」放一张图，AI 会把衣服写成标签；也可以让 AI 设计，或者自己写。')}</div>
    <div style="height:24px"></div>`;
}

/** 一套衣服的页面（新的草稿也用这页） */
function viewOutfit(d) {
    const u = ui.outfit;
    if (!u) { ui.view = 'cast'; return viewCast(d); }
    const hit = u.draft ? null : C.findOutfit(u.owner, u.id);
    if (!u.draft && !hit) { ui.view = 'cast'; return viewCast(d); }
    const o = u.draft ? u : hit.o;
    const owner = hit?.owner || null;
    const img = o.image ? (o.image.startsWith('data:') ? o.image : '/' + o.image.replace(/^\/+/, '')) : '';
    const cast = C.currentCast().filter(x => x.char.kind !== 'user' || true).map(x => x.char);
    const people = [...new Map([...cast, ...Object.values(d.characters)].map(c => [c.key, c])).values()];
    return `
    <div class="pc-dhead"><button class="pc-round" data-act="outback" aria-label="返回">‹</button>
      <input class="pc-dtitle" data-outname value="${esc(o.name)}" placeholder="给这套衣服起个名字"></div>
    <div class="pc-outhero">${img ? `<img src="${esc(img)}" alt="" data-act="viewimg" data-src="${esc(img)}">` : '<span>还没有图</span>'}
      ${u.busy === 'read' ? '<em class="pc-outhero-busy"><span class="pc-busy">AI 正在看图</span></em>' : ''}
      <label class="pc-outhero-btn">换一张<input type="file" accept="image/*" data-outimg hidden></label></div>
    <section class="pc-card pc-pad pc-mt">
      <div class="pc-row-between"><b>${o.tags.length ? `${o.tags.length} 件` : '还没有标签'}</b>${o.tags.length ? `<button class="pc-pill dashed tiny" data-act="copytext" data-text="${esc(C.tagText(o.tags))}">复制整套</button>` : ''}</div>
      ${outfitSections(o.tags, 'ward', { busy: u.busy === 'add', busyKey: u.addKey })}
    </section>
    <section class="pc-card pc-pad pc-mt">
      <b>${owner ? `穿在：${esc(owner.name)}` : u.draft ? '存到哪里' : '给谁穿'}</b>
      <div class="pc-chips wrap">${u.draft ? `<button class="pc-pill ${!u.dest ? 'on' : 'dashed'}" data-act="outdest" data-v="">只存进衣柜</button>` : ''}
        ${people.filter(c => c.key !== owner?.key).map(c => `<button class="pc-pill ${u.dest === c.key ? 'on' : 'dashed'}" data-act="${u.draft ? 'outdest' : 'outgive'}" data-v="${esc(c.key)}">${u.draft ? '给' : ''}${esc(c.name)}${u.draft ? '穿' : ''}</button>`).join('') || '<span class="pc-dim small">「角色」里还没有角色</span>'}</div>
      ${!u.draft ? '<div class="pc-dim small">点名字：复制一份给他，并设为他固定穿的衣服。</div>' : ''}
    </section>
    ${u.draft ? `<button class="pc-btn dark big pc-mt" data-act="outsave" ${o.tags.length ? '' : 'disabled'}>${seal()}保存</button>` : ''}
    <label class="pc-field pc-mt-s"><span>展示图模特</span><select class="pc-input" data-outfitmodel>
      <option value="owner" ${(d.options.outfitModel || 'owner') === 'owner' ? 'selected' : ''}>跟穿的人一样</option>
      <option value="female" ${d.options.outfitModel === 'female' ? 'selected' : ''}>通用女模特</option>
      <option value="male" ${d.options.outfitModel === 'male' ? 'selected' : ''}>通用男模特</option>
      ${people.map(c => `<option value="${esc(c.key)}" ${d.options.outfitModel === c.key ? 'selected' : ''}>指定角色：${esc(c.name)}</option>`).join('')}
    </select></label>
    <button class="pc-btn pc-mt-s wide" data-act="outimggen" ${u.busy ? 'disabled' : ''}>${u.busy === 'gen' ? '<span class="pc-busy">生成中</span>' : u.draft ? '先生成一张看看' : '生成展示图'}</button>
    ${!u.draft ? `<div class="pc-center pc-mt"><button class="pc-pill dashed tiny" data-act="outshare">分享</button> <button class="pc-linkdanger" style="margin:0 0 0 12px" data-act="outdel">删掉这套</button></div>` : ''}
    <div style="height:24px"></div>`;
}

function viewCast(d) {
    if (ui.castTop === 'wardrobe') return viewWardrobe(d);
    const cast = C.currentCast();
    const users = cast.filter(x => x.group === 'user'), chars = cast.filter(x => x.group === 'char');
    const row = x => `<div class="pc-who">
        <button class="pc-who-main" data-act="openchar" data-key="${esc(x.key)}">${av(x.char)}<span class="pc-grow"><b>${esc(x.char.name)}${x.char.kind === 'side' ? '<em class="pc-badge-s">卡里的配角</em>' : ''}</b>
        <small>${x.char.appearance.length ? esc(C.tagText(x.char.appearance)) + ' · ' + (x.char.outfitMode === 'fixed' ? '衣服固定：' + esc(C.currentOutfit(x.char)?.name || '') : '衣服跟剧情') : '还没写外貌，点这里写'}</small></span></button>
        ${sw2(x.on, `data-cast="${esc(x.key)}"`)}</div>`;
    const list = (ui.castTab === 'user' ? C.stPersonas() : ui.castTab === 'free' ? C.freeChars() : C.stCards()).filter(c => !ui.castSearch || c.name.toLowerCase().includes(ui.castSearch.toLowerCase()));
    const card = src => {
        const c = C.getChar(src.key);
        const side = src.kind === 'char' ? C.sideKicks(src.avatar).length : 0;
        if (src.kind === 'free') return `<article class="pc-ticket" data-act="openchar" data-key="${esc(src.key)}">
          <div class="pc-ticket-img">${c.image ? `<img src="${esc(c.image)}" loading="lazy" alt="" onerror="this.remove()">` : '<span>没有图</span>'}</div>
          <div class="pc-ticket-text"><b>${esc(src.name)}</b><span class="pc-state">${C.currentCast().some(x => x.key === src.key) ? '在这次聊天里' : '没绑定角色卡'}</span></div></article>`;
        const ok = c.appearance.length > 0;
        return `<article class="pc-ticket" data-act="openchar" data-key="${esc(src.key)}">
          <div class="pc-ticket-img">${C.avatarUrl(c) ? `<img src="${esc(C.avatarUrl(c))}" loading="lazy" alt="" onerror="this.remove()">` : ''}</div>
          <div class="pc-ticket-text"><b>${esc(src.name)}</b><span class="pc-state ${ok ? '' : 'todo'}">${ok ? '外貌已写' + (side ? ` · ${side} 个配角` : '') : '还没写外貌，点一下写'}</span></div></article>`;
    };
    return `${castTop()}
    <section class="pc-card pc-pad pc-mt">
      <h2 class="pc-h2" style="margin:0">这次聊天</h2>
      <div class="pc-dim small">自动读取当前的角色卡和人设。开着的，聊天里生图时会带上。</div>
      ${users.length ? `<div class="pc-grouplbl">我（user）</div>${users.map(row).join('')}` : ''}
      <div class="pc-grouplbl">角色（char）</div>
      ${chars.map(row).join('') || '<div class="pc-dim small">现在没有打开角色卡</div>'}
      <div class="pc-actions wrap">
        ${chars.length ? `<button class="pc-pill dashed tiny" data-act="addside">＋ 加配角</button>` : ''}
        <button class="pc-pill dashed tiny" data-act="readchatcast" ${ui.charBusy ? 'disabled' : ''}>${ui.charBusy === 'chatcast' ? '<span class="pc-busy">读取中</span>' : '从聊天正文读出人物（近 40 楼）'}</button>
        <button class="pc-pill dashed tiny" data-act="castpreview">看会发送的内容</button>
      </div>
      <label class="pc-switch pc-mt-s"><input type="checkbox" data-pickwi ${d.options.pickWi ? 'checked' : ''}><span></span>读卡 / 读人设前自己挑世界书条目<small>开启后，点「从角色卡读 / 从人设和世界书读」会先弹出世界书条目勾选框</small></label>
      ${chars.length ? '<button class="pc-btn dark pc-mt-s" data-act="outdesign" style="width:100%">✦ 按剧情设计服装</button>' : ''}
      ${ui.castPreview ? `<div class="pc-mt-s">${C.previewCast().map(p => `<div class="pc-label">${esc(p.name)}${p.story ? '（衣服由 AI 按剧情写）' : ''}</div><p class="pc-quote small mono">${esc(p.tags) || '（没有外貌）'}</p>`).join('') || '<div class="pc-dim small">没有开着的角色</div>'}
        <div class="pc-hint">标记里写 $名字$，会展开成对应角色的固定外貌（本聊天档案按楼层生效）。再加上：当前画师串、AI 按剧情写的场景和动作、质量词。</div></div>` : ''}
    </section>
    <section class="pc-card pc-pad pc-mt">
      <div class="pc-row-between"><b>本聊天角色</b><button class="pc-pill dashed tiny" data-act="openchatlib">管理</button></div>
      <div class="pc-dim small">AI 用 &lt;人物&gt; 建档、&lt;外貌变化&gt; 改档，按楼层生效；这里是最新状态。</div>
    </section>
    <div class="pc-seg three pc-mt">
      <button class="${ui.castTab === 'char' ? 'on' : ''}" data-act="casttab" data-tab="char">角色卡（char）· ${C.stCards().length}</button>
      <button class="${ui.castTab === 'user' ? 'on' : ''}" data-act="casttab" data-tab="user">人设（user）· ${C.stPersonas().length}</button>
      <button class="${ui.castTab === 'free' ? 'on' : ''}" data-act="casttab" data-tab="free">存下的 · ${C.freeChars().length}</button>
    </div>
    <label class="pc-search pc-mt-s"><span class="pc-sr">搜索</span>${ICON.search}<input data-bind="castSearch" value="${esc(ui.castSearch)}" placeholder="搜角色名"></label>
    <div class="pc-grid2 pc-mt-s">${list.map(card).join('') || empty('这里是空的', ui.castTab === 'user' ? '酒馆里还没有人设' : '酒馆里还没有角色卡')}</div>
    <div style="height:24px"></div>`;
}

/** 配饰：眼镜、首饰、帽子、发饰这类。没手动分过的按词猜 */
const ACC_RE = /(glasses|eyewear|monocle|goggles|earring|piercing|necklace|pendant|choker|bracelet|wristband|wristwatch|\bwatch\b|\brings?\b|anklet|brooch|jewelry|\bhat\b|\bcap\b|beret|beanie|crown|tiara|veil|hairclip|hairpin|hair ornament|hair ribbon|hair bow|hairband|headband|scrunchie|\bbow\b|ribbon|scarf|gloves?|mittens|\bbag\b|handbag|backpack|\bbelt\b|bandana|\bmask\b|eyepatch|flower|corsage|tie clip|cufflinks|眼镜|耳钉|耳环|耳饰|项链|吊坠|颈圈|手链|手环|手表|戒指|脚链|胸针|首饰|帽|皇冠|头纱|发夹|发卡|发饰|发带|头箍|蝴蝶结|丝带|围巾|手套|包|腰带|面具|眼罩)/i;
const isAcc = p => p.acc ?? ACC_RE.test(`${p.en} ${p.zh || ''}`);
/** 一套衣服：整体和配饰分开显示，下标仍是原列表里的 */
function outfitSections(list, where, { busy = false, busyKey = '', disabled = '' } = {}) {
    const chips = acc => list.map((t, i) => [t, i]).filter(([t]) => isAcc(t) === acc).map(([t, i]) => `<span class="pc-pair"><button data-act="editpair" data-where="${where}" data-i="${i}"><span class="mono">${esc(t.en)}</span>${t.zh ? `<em>${esc(t.zh)}</em>` : ''}</button><button class="pc-pair-x" data-act="movepair" data-where="${where}" data-i="${i}" aria-label="${acc ? '移到整体' : '移到配饰'}" title="${acc ? '移到整体' : '移到配饰'}">${acc ? '↑' : '↓'}</button><button class="pc-pair-x" data-act="delpair" data-where="${where}" data-i="${i}" aria-label="删掉">×</button></span>`).join('');
    const row = (acc, ph) => { const k = where + (acc ? 'acc' : ''); return `<div class="pc-addrow"><textarea rows="1" data-bind="addText.${k}" placeholder="${ph}" data-enter="addpair-${k}">${esc(ui.addText[k] || '')}</textarea><button class="pc-btn dark" data-act="addpair" data-where="${k}" ${disabled}>${busy && busyKey === k ? '…' : '加'}</button></div>`; };
    const n = list.filter(t => !isAcc(t)).length, m = list.length - n;
    return `<div class="pc-outsec"><div class="pc-outsec-h"><b>整体</b><small>${n ? n + ' 件' : '上衣、裤裙、鞋袜、外套'}</small></div>
        <div class="pc-pairs">${chips(false) || '<span class="pc-dim small">还没有</span>'}</div>
        ${row(false, '加一件，或整套粘贴进来，配饰会自动分到下面')}</div>
      <div class="pc-outsec"><div class="pc-outsec-h"><b>配饰</b><small>${m ? m + ' 件' : '眼镜、首饰、帽子、发饰、包'}</small></div>
        <div class="pc-pairs">${chips(true) || '<span class="pc-dim small">还没有</span>'}</div>
        ${row(true, '加配饰，比如：黑框眼镜、银耳钉')}</div>
      <div class="pc-dim small">点标签改，↓↑ 换到另一栏，× 删掉</div>`;
}
/** 往一套里加：配饰栏加的都算配饰；整体栏加的按词猜，猜成配饰的会自动分过去 */
function addToOutfit(list, pairs, toAcc) {
    for (const p of pairs) {
        if (toAcc) p.acc = true;
        const old = list.find(x => x.en.toLowerCase() === p.en.toLowerCase());
        if (old) { if (toAcc) old.acc = true; } else list.push(p);
    }
}
function newOutfitBox(defName) {
    return new Promise(resolve => {
        const box = modal(`<h3 class="pc-h3">自己写一套</h3>
          <label class="pc-field"><span>整套衣服（整套粘贴也行，逗号、换行隔开，中文也行）</span><textarea class="pc-textarea" data-v placeholder="white shirt, navy blazer, red necktie, black pants, loafers, 黑框眼镜"></textarea></label>
          <label class="pc-field"><span>名字（可以不填）</span><input class="pc-input" data-n placeholder="${esc(defName)}"></label>
          <div class="pc-dim small">配饰会自动分出来，建好后还能改。</div>
          <div class="pc-actions"><button class="pc-btn" data-m="no">算了</button><button class="pc-btn dark" data-m="ok">建好</button></div>`);
        const done = v => { box.closeModal(); resolve(v); };
        box.addEventListener('click', ev => { const m = ev.target.closest('[data-m]')?.dataset.m; if (m === 'ok') done({ text: box.querySelector('[data-v]').value.trim(), name: box.querySelector('[data-n]').value.trim() || defName }); if (m === 'no') done(null); });
        box.parentElement.addEventListener('click', ev => { if (ev.target === box.parentElement) resolve(null); });
    });
}

function pairChips(list, where) {
    return list.map((t, i) => `<span class="pc-pair"><button data-act="editpair" data-where="${where}" data-i="${i}"><span class="mono">${esc(t.en)}</span>${t.zh ? `<em>${esc(t.zh)}</em>` : ''}</button><button class="pc-pair-x" data-act="delpair" data-where="${where}" data-i="${i}" aria-label="删掉">×</button></span>`).join('');
}

function zkLoadImg(src) {
    return new Promise((resolve, reject) => {
        const im = new Image();
        im.crossOrigin = 'anonymous';
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('图片加载失败'));
        im.src = src;
    });
}
/** 浏览器本地四角泛洪抠白底（0 点数消耗） */
async function cutWhiteBg(src, tol = 34) {
    const im = await zkLoadImg(src);
    const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
    const cv = DOC.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0);
    const id = g.getImageData(0, 0, w, h), d = id.data;
    const vis = new Uint8Array(w * h);
    const isBg = idx => {
        const r = d[idx], gr = d[idx + 1], b = d[idx + 2];
        return r >= 255 - tol && gr >= 255 - tol && b >= 255 - tol && Math.max(r, gr, b) - Math.min(r, gr, b) <= 24;
    };
    const q = [];
    for (let x = 0; x < w; x++) { q.push(x, (h - 1) * w + x); }
    for (let y = 0; y < h; y++) { q.push(y * w, y * w + (w - 1)); }
    for (let head = 0; head < q.length; head++) {
        const p = q[head];
        if (vis[p]) continue;
        vis[p] = 1;
        if (!isBg(p * 4)) continue;
        d[p * 4 + 3] = 0;
        const x = p % w, y = (p - x) / w;
        if (x > 0 && !vis[p - 1]) q.push(p - 1);
        if (x + 1 < w && !vis[p + 1]) q.push(p + 1);
        if (y > 0 && !vis[p - w]) q.push(p - w);
        if (y + 1 < h && !vis[p + w]) q.push(p + w);
    }
    g.putImageData(id, 0, 0);
    return cv.toDataURL('image/png');
}
async function putOnBg(fgSrc, bgSrc) {
    const [fg, bg] = await Promise.all([zkLoadImg(fgSrc), zkLoadImg(bgSrc)]);
    const w = fg.naturalWidth || fg.width, h = fg.naturalHeight || fg.height;
    const cv = DOC.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d');
    const br = (bg.naturalWidth || bg.width) / (bg.naturalHeight || bg.height || 1), tr = w / (h || 1);
    let sx = 0, sy = 0, sw = bg.naturalWidth || bg.width, sh = bg.naturalHeight || bg.height;
    if (br > tr) { sw = sh * tr; sx = ((bg.naturalWidth || bg.width) - sw) / 2; }
    else { sh = sw / tr; sy = ((bg.naturalHeight || bg.height) - sh) / 2; }
    g.drawImage(bg, sx, sy, sw, sh, 0, 0, w, h);
    g.drawImage(fg, 0, 0, w, h);
    return cv.toDataURL('image/png');
}
function pickWiEntries(list, c) {
    return new Promise(resolve => {
        const sel = new Set(list.map((x, i) => x.auto ? i : -1).filter(i => i >= 0));
        let q = '';
        const box = modal(`<h3 class="pc-h3">挑要发给 AI 的世界书条目</h3>
          <div class="pc-dim small">读「${esc(c?.name || '')}」的设定。默认已勾选相关条目，可自由增减。</div>
          <label class="pc-search pc-mt-s"><span class="pc-sr">搜条目</span>${ICON.search}<input data-wq placeholder="搜条目名或内容"></label>
          <div class="pc-chips wrap" style="margin-top:6px"><button class="pc-pill dashed tiny" data-wa="all">全选</button><button class="pc-pill dashed tiny" data-wa="none">全不选</button><button class="pc-pill dashed tiny" data-wa="auto">恢复默认</button></div>
          <div data-wl style="max-height:48vh;overflow:auto;margin-top:8px"></div>
          <div class="pc-dim small" data-wc style="margin-top:6px"></div>
          <div class="pc-actions"><button class="pc-btn" data-wa="no">取消</button><button class="pc-btn dark" data-wa="ok">用这些读</button></div>`);
        const shown = () => list.map((x, i) => i).filter(i => !q || (list[i].title + list[i].name + list[i].content).toLowerCase().includes(q));
        const draw = () => {
            let last = '';
            box.querySelector('[data-wl]').innerHTML = shown().map(i => {
                const x = list[i];
                const head = x.title !== last ? `<div class="pc-label" style="margin:10px 0 4px">${esc(x.title)}</div>` : '';
                last = x.title;
                return head + `<label style="display:flex;gap:8px;align-items:flex-start;padding:6px 2px;border-bottom:1px dashed var(--pc-dash);cursor:pointer"><input type="checkbox" data-wi="${i}" ${sel.has(i) ? 'checked' : ''} style="margin-top:3px"><span class="pc-grow"><b style="font-size:13.5px">${esc(x.name)}</b>${x.auto ? ' <small class="pc-dim">· 推荐</small>' : ''}<small class="pc-dim" style="display:block;line-height:1.5">${esc(x.content.slice(0, 70))}${x.content.length > 70 ? '…' : ''}（${x.content.length} 字）</small></span></label>`;
            }).join('') || '<div class="pc-dim small">没有搜到</div>';
            const chars = [...sel].reduce((n, i) => n + list[i].content.length, 0);
            box.querySelector('[data-wc]').textContent = `已选 ${sel.size} / ${list.length} 条，约 ${chars} 字`;
        };
        box.addEventListener('input', ev => { if (ev.target.matches('[data-wq]')) { q = ev.target.value.trim().toLowerCase(); draw(); } });
        box.addEventListener('change', ev => { const i = ev.target.dataset?.wi; if (i == null) return; ev.target.checked ? sel.add(Number(i)) : sel.delete(Number(i)); draw(); });
        box.addEventListener('click', ev => {
            const a = ev.target.closest('[data-wa]')?.dataset.wa; if (!a) return;
            if (a === 'no') { box.closeModal(); resolve(null); return; }
            if (a === 'ok') { box.closeModal(); resolve(sel); return; }
            if (a === 'all') list.forEach((_, i) => sel.add(i));
            if (a === 'none') sel.clear();
            if (a === 'auto') { sel.clear(); list.forEach((x, i) => x.auto && sel.add(i)); }
            draw();
        });
        draw();
    });
}
function openAccessoryMix() {
    const all = C.wardrobe();
    if (!all.length) { toastr.info('衣柜里还没有衣服', '配饰搭配'); return; }
    let baseIdx = 0;
    const accPool = [];
    const seen = new Set();
    for (const { o } of all) {
        for (const t of o.tags || []) {
            if (!isAcc(t)) continue;
            const k = String(t.en || '').trim().toLowerCase();
            if (k && !seen.has(k)) { seen.add(k); accPool.push({ en: t.en, zh: t.zh || '', acc: true }); }
        }
    }
    const picked = new Set();
    const box = modal(`<h3 class="pc-h3">配饰搭配</h3>
      <div class="pc-dim small">先选一套衣服当底（只取整体），再自由勾选衣柜里的配饰，合成一套新衣服。</div>
      <label class="pc-field pc-mt-s"><span>基底衣服</span><select class="pc-input" data-mixbase>${all.map((x, i) => `<option value="${i}">${esc(x.o.name)}${x.owner ? '（' + esc(x.owner.name) + '）' : ''}</option>`).join('')}</select></label>
      <div class="pc-label pc-mt-s">可选配饰（${accPool.length} 件）</div>
      <div class="pc-chips wrap" data-mixacc style="max-height:28vh;overflow:auto"></div>
      <div class="pc-label pc-mt-s">合成预览</div>
      <p class="pc-quote small mono" data-mixprev></p>
      <div class="pc-actions"><button class="pc-btn" data-mixact="no">取消</button><button class="pc-btn dark" data-mixact="ok">存成新的一套</button></div>`);
    const mergedTags = () => {
        const base = (all[baseIdx]?.o?.tags || []).filter(t => !isAcc(t)).map(t => ({ ...t }));
        const extra = [...picked].map(i => ({ ...accPool[i], acc: true }));
        return [...base, ...extra];
    };
    const draw = () => {
        box.querySelector('[data-mixacc]').innerHTML = accPool.length
            ? accPool.map((t, i) => `<button class="pc-pill tiny ${picked.has(i) ? 'on' : 'dashed'}" data-mixi="${i}">${esc(t.zh || t.en)}</button>`).join('')
            : '<span class="pc-dim small">衣柜里暂无配饰标签（可在单套衣服里把标签挪到配饰栏）</span>';
        box.querySelector('[data-mixprev]').textContent = C.tagText(mergedTags()) || '（空）';
    };
    box.addEventListener('change', ev => { if (ev.target.matches('[data-mixbase]')) { baseIdx = Number(ev.target.value) || 0; draw(); } });
    box.addEventListener('click', ev => {
        const mi = ev.target.closest('[data-mixi]');
        if (mi) { const idx = Number(mi.dataset.mixi); picked.has(idx) ? picked.delete(idx) : picked.add(idx); draw(); return; }
        const act = ev.target.closest('[data-mixact]')?.dataset.mixact;
        if (act === 'no') box.closeModal();
        if (act === 'ok') {
            const tags = mergedTags();
            const baseName = all[baseIdx]?.o?.name || '搭配';
            box.closeModal();
            ui.outfit = { draft: true, name: (baseName + ' · 搭配').slice(0, 20), tags, image: '', dest: '' };
            ui.view = 'outfit';
            render();
        }
    });
    draw();
}
function viewCharEdit(d) {
    const c = C.getChar(ui.charKey);
    if (!c) { ui.view = 'cast'; return viewCast(d); }
    const card = c.kind === 'side' ? c.card : c.kind === 'char' ? c.avatar : '';
    const family = card ? [C.getChar('char:' + card), ...C.sideKicks(card)].filter(Boolean) : [];
    const out = C.currentOutfit(c);
    const castRow = C.currentCast().find(x => x.key === c.key);
    const busy = ui.charBusy;
    return `
    <div class="pc-dhead"><button class="pc-round" data-act="nav" data-view="cast" aria-label="返回">‹</button>${av(c, 'pc-av big')}
      <div class="pc-grow"><h2 class="pc-dtitle">${esc(c.name)}</h2><div class="pc-tip" style="margin:0">${c.kind === 'user' ? '我的人设（user）' : c.kind === 'free' ? '存下的角色（没绑定角色卡）' : '角色卡（char）'}${c.kind === 'side' ? ' · 卡里的配角' : ''}</div></div></div>
    ${c.kind === 'free' ? `<div class="pc-chips wrap"><button class="pc-pill ${castRow ? 'on' : 'dashed'}" data-act="freecast">${castRow ? '✓ 在这次聊天里' : '＋ 加到这次聊天'}</button><button class="pc-pill dashed" data-act="copylook">套用到角色卡…</button><button class="pc-pill dashed" data-act="renamefree">改名</button></div>` : ''}
    ${c.kind !== 'free' && (family.length > 1 || c.kind !== 'user') ? `<div class="pc-chips">${family.map(f => `<button class="pc-pill ${f.key === c.key ? 'on' : 'dashed'}" data-act="openchar" data-key="${esc(f.key)}">${esc(f.name)}${f.kind === 'side' ? '（配角）' : ''}</button>`).join('')}${card ? '<button class="pc-pill dashed" data-act="addside">＋ 配角</button>' : ''}</div>` : ''}

    <section class="pc-card pc-pad pc-mt">
      <div class="pc-row-between"><b>固定外貌</b><span class="pc-chips" style="margin:0">${c.kind !== 'side' && c.kind !== 'free' ? `<button class="pc-pill dashed tiny" data-act="readcard" ${busy ? 'disabled' : ''}>${busy === 'read' ? '读取中…' : c.kind === 'user' ? '从人设读' : '从角色卡读'}</button>` : ''}<label class="pc-pill dashed tiny">${busy === 'look' ? '<span class="pc-busy">看图中</span>' : '从图片读'}<input type="file" accept="image/*" data-lookimg hidden></label></span></div>
      <div class="pc-dim small">头发、眼睛、脸、身材这类不会变的。第一个写 1boy 或 1girl。点标签可以改，× 删掉。</div>
      ${(() => { const miss = [...(c.appearance || []), ...(c.outfits || []).flatMap(o => o.tags || [])].filter(t => t?.en && !String(t.zh || '').trim()).length; return miss ? `<div class="pc-actions wrap pc-mt-s"><button class="pc-pill dashed tiny" data-act="transpairs" ${busy ? 'disabled' : ''}>${busy === 'trans' ? '<span class="pc-busy">翻译中</span>' : `译成中文 · ${miss} 个没有中文`}</button></div>` : ''; })()}
      <div class="pc-pairs">${pairChips(c.appearance, 'app') || '<span class="pc-dim small">还没有</span>'}</div>
      <div class="pc-mt-s" style="padding-top:8px;border-top:1px dashed var(--pc-dash)">
        <label class="pc-switch"><input type="checkbox" data-charcanon-on ${c.canonOn ? 'checked' : ''}><span></span>同人角色（按 Danbooru 原作名画）<small>知名动漫/游戏角色可打开，直接让 NAI 照原作画</small></label>
        ${c.canonOn ? `<div class="pc-addrow pc-mt-s"><input class="pc-input" data-charcanon-tag value="${esc(c.canonTag || '')}" placeholder="如 hatsune miku, vocaloid"><button class="pc-pill dashed tiny" data-act="canonai" ${busy ? 'disabled' : ''}>${busy === 'canon' ? '识别中…' : '✦ AI 认是谁'}</button></div>
        <label class="pc-switch pc-mt-s"><input type="checkbox" data-charcanon-keep ${c.canonKeepLook ? 'checked' : ''}><span></span>外貌标签也一起发<small>冷门角色 NAI 认不准时勾选，把上面固定外貌一起发</small></label>` : ''}
      </div>
      <div class="pc-addrow"><textarea rows="1" data-bind="addText.app" placeholder="自己加，中文也行，可以一次粘贴好几个" data-enter="addpair-app">${esc(ui.addText.app)}</textarea><button class="pc-btn dark" data-act="addpair" data-where="app" ${busy ? 'disabled' : ''}>${busy === 'app' ? '…' : '加'}</button></div>
    </section>

    <section class="pc-card pc-pad pc-mt">
      <b>衣服</b>
      <div class="pc-seg pc-mt-s"><button class="${c.outfitMode === 'story' ? 'on' : ''}" data-act="outmode" data-v="story">跟剧情（AI 决定）</button><button class="${c.outfitMode === 'fixed' ? 'on' : ''}" data-act="outmode" data-v="fixed">固定穿一套</button></div>
      <div class="pc-dim small pc-mt-s">${c.outfitMode === 'fixed' ? '聊天生图时一直穿下面选中的这套。' : '聊天生图时 AI 按剧情决定穿什么。下面的衣柜照样能存衣服，想固定时直接选。'}</div>
      ${label('衣柜')}
      <div class="pc-chips wrap">${c.outfits.map(o => `<button class="pc-pill ${o.id === out?.id ? 'on' : 'dashed'}" data-act="pickout" data-id="${o.id}">${esc(o.name)}</button>`).join('') || '<span class="pc-dim small">还没有衣服</span>'}</div>
      <div class="pc-outmake">
        <button class="pc-btn" data-act="newout">＋ 自己写一套</button>
        <button class="pc-btn" data-act="aiout" ${busy ? 'disabled' : ''}>${busy === 'aiout' ? '<span class="pc-busy">AI 设计中</span>' : '✦ 让 AI 设计一套'}</button>
        ${c.kind !== 'user' ? `<button class="pc-btn" data-act="storyout" ${busy ? 'disabled' : ''}>${busy === 'storyout' ? '<span class="pc-busy">读剧情中</span>' : '从剧情里读现在穿的'}</button>` : ''}
      </div>
      ${out ? `<div class="pc-outbox">
        <div class="pc-row-between"><b>${esc(out.name)}</b><span class="pc-chips" style="margin:0">${out.tags.length ? `<button class="pc-pill dashed tiny" data-act="copytext" data-text="${esc(C.tagText(out.tags))}">复制整套</button>` : ''}<button class="pc-pill dashed tiny" data-act="renameout">改名</button><button class="pc-pill dashed tiny" data-act="shareout">分享</button><button class="pc-pill dashed tiny danger" data-act="delout">删掉</button></span></div>
        ${outfitSections(out.tags, 'out', { busy: !!busy, busyKey: busy, disabled: busy ? 'disabled' : '' })}
        <button class="pc-btn pc-mt-s" data-act="outtest" ${busy ? 'disabled' : ''}>${busy === 'outtest' ? '<span class="pc-busy">生成中</span>' : '穿这套生成一张看看'}</button>
        ${ui.outTestImg ? `<img class="pc-outimg" src="${esc(ui.outTestImg)}" alt="" data-act="viewimg" data-src="${esc(ui.outTestImg)}">` : ''}
      </div>` : ''}
    </section>

    <section class="pc-card pc-pad pc-mt">
      <b>生成这个角色的图 & 相册</b>
      <div class="pc-dim small">生成结果可存进相册、设为智库头像，或直接加进精确参考图。</div>
      <div class="pc-chips wrap pc-mt-s">
        ${[['sfw', 'SFW'], ['nsfw', 'NSFW']].map(([k, t]) => `<button class="pc-pill tiny ${(ui.charTestRating || 'sfw') === k ? 'on' : 'dashed'}" data-act="chartestopt" data-k="rating" data-v="${k}">${t}</button>`).join('')}
        ${[['portrait', '头像'], ['upper', '半身'], ['full', '全身']].map(([k, t]) => `<button class="pc-pill tiny ${(ui.charTestShot || 'upper') === k ? 'on' : 'dashed'}" data-act="chartestopt" data-k="shot" data-v="${k}">${t}</button>`).join('')}
        ${[['white', '白底抠图'], ['scene', '直接画背景']].map(([k, t]) => `<button class="pc-pill tiny ${(ui.charTestBg || 'white') === k ? 'on' : 'dashed'}" data-act="chartestopt" data-k="bg" data-v="${k}">${t}</button>`).join('')}
      </div>
      <div class="pc-addrow pc-mt-s">
        <input class="pc-input" data-bind="charTestExtra" value="${esc(ui.charTestExtra || '')}" placeholder="可选动作/表情，如 smiling, sitting">
        <button class="pc-btn dark" data-act="chartest" ${busy ? 'disabled' : ''}>${busy === 'test' ? '<span class="pc-busy">生成中</span>' : '生成'}</button>
      </div>
      ${ui.charTestImg && ui.charTestKey === c.key ? `<div class="pc-result pc-mt-s">
        <img src="${esc(ui.charTestImg)}" alt="" data-act="viewimg" data-src="${esc(ui.charTestImg)}" style="background:repeating-conic-gradient(#d8d2c5 0% 25%,#f4efe4 0% 50%) 50%/16px 16px">
        <div class="pc-actions wrap pc-mt-s">
          <button class="pc-pill tiny on" data-act="charkeep" data-w="photo" ${busy ? 'disabled' : ''}>存进相册</button>
          <button class="pc-pill tiny dashed" data-act="charkeep" data-w="avatar" ${busy ? 'disabled' : ''}>设为头像</button>
          <button class="pc-pill tiny dashed" data-act="charkeep" data-w="ref" ${busy ? 'disabled' : ''}>加进参考图</button>
        </div>
        ${ui.charTestCut ? `<div class="pc-addrow pc-mt-s">
          <input class="pc-input" data-bind="charBgQ" value="${esc(ui.charBgQ || '')}" placeholder="换背景描述，如 sunset classroom, sakura">
          <button class="pc-pill dashed tiny" data-act="charbg" data-w="gen" ${busy ? 'disabled' : ''}>${busy === 'bg' ? '画背景中…' : '画背景贴上'}</button>
          <label class="pc-pill dashed tiny">选图当背景<input type="file" accept="image/*" data-charbgfile hidden></label>
          <button class="pc-pill dashed tiny" data-act="charbg" data-w="cut">透明底</button>
          ${ui.charTestOrig ? '<button class="pc-pill dashed tiny" data-act="charbg" data-w="orig">原白底</button>' : ''}
        </div>` : ''}
      </div>` : ''}
      ${(c.photos || []).length ? `<div class="pc-label pc-mt-s">相册（${c.photos.length} 张）</div>
      <div class="pc-grid2 pc-mt-s">${c.photos.map((ph, i) => { const u = ph.path.startsWith('data:') ? ph.path : '/' + ph.path.replace(/^\/+/, ''); return `<article class="pc-ticket" style="padding-bottom:6px">
        <div class="pc-ticket-img"><img src="${esc(u)}" loading="lazy" alt="" data-act="viewimg" data-src="${esc(u)}"></div>
        <div class="pc-actions wrap" style="padding:6px 6px 0"><button class="pc-pill tiny ${c.photo === ph.path ? 'on' : 'dashed'}" data-act="charphotoavatar" data-i="${i}">${c.photo === ph.path ? '当前头像' : '设头像'}</button><button class="pc-pill tiny dashed danger" data-act="charphotodel" data-i="${i}">删</button></div>
      </article>`; }).join('')}</div>` : ''}
    </section>

    <section class="pc-card pc-pad pc-mt">
      <b>精确参考（长相 / 服装 / 画风）</b>
      <div class="pc-dim small">绑一组参考图，聊天生图带上${esc(c.name)}时照着画（可同组混搭长相图 + 服装图）。支持 NAI 4.5 和 NAI 5；用上时那张图不加氛围。</div>
      ${!N.charRefSupported() ? '<div class="pc-warn pc-mt-s">现在用不了：要选 NAI 4.5 或 NAI 5 模型，而且不能是「用酒馆里的 key」。</div>' : ''}
      ${(() => {
        const g = c.charRef && d.charRefGroups?.[c.charRef];
        const isV5 = String(N.settings().novelaimode || '').includes('nai-diffusion-5');
        const TYPES = isV5 ? PRECISE_REF_TYPES_V5 : PRECISE_REF_TYPES_V45;
        const maxStr = isV5 ? 5 : 1, stepStr = isV5 ? 0.05 : 0.01;
        return `<div class="pc-chips wrap"><button class="pc-pill ${!g ? 'on' : 'dashed'}" data-act="charrefpick" data-id="">不用</button>${Object.values(d.charRefGroups || {}).map(x => `<button class="pc-pill ${g && g.id === x.id ? 'on' : 'dashed'}" data-act="charrefpick" data-id="${x.id}" data-lp="crgroup">${esc(x.name)}</button>`).join('')}
        <label class="pc-pill dashed">＋ 新的一组<input type="file" accept="image/*" data-charrefup hidden></label></div>
        ${g ? `<div class="pc-row-between pc-mt-s"><span class="pc-dim small">「${esc(g.name)}」· ${g.refs.length} 张</span><label class="pc-pill dashed tiny">＋ 加图<input type="file" accept="image/*" multiple data-cradd="${g.id}" hidden></label></div>
        ${g.refs.map((r, i) => `<div class="pc-vrow"><div class="pc-vthumb"><img src="${esc('/' + r.path)}" alt=""></div>
          <div class="pc-grow"><div class="pc-row-between"><select class="pc-mini-select" data-crtype="${g.id}:${i}">${TYPES.map(([v, t]) => `<option value="${v}" ${v === (r.type || 'character') ? 'selected' : ''}>${t}</option>`).join('')}</select><button class="pc-x" data-act="crdel" data-g="${g.id}" data-i="${i}" aria-label="删掉">×</button></div>
          <label class="pc-slider"><span>强度</span><input type="range" min="0" max="${maxStr}" step="${stepStr}" value="${clampDirectorStrength(r.strength ?? 0.6, isV5)}" data-crstr="${g.id}:${i}"><b>${clampDirectorStrength(r.strength ?? 0.6, isV5).toFixed(2)}</b></label></div></div>`).join('') || '<div class="pc-dim small pc-mt-s">这组还没有图，点「＋ 加图」。V5 可同组添加多张图分别设为长相参考和服装参考。</div>'}
        <div class="pc-hint">${isV5 ? 'NAI 5 支持「服装参考（outfit）」，强度最高可调至 5.0（想同时参考长相和服装，可在同组加两张图分别设为长相和服装）。' : '「强度」越大越像参考图，一般 0.5 到 0.8。'}长按组名可以改名或删除。</div>` : ''}`;
      })()}
    </section>

    ${castRow ? `<section class="pc-card pc-pad pc-mt"><div class="pc-row-between"><b>这次聊天</b>${sw2(castRow.on, `data-cast="${esc(c.key)}"`)}</div><div class="pc-dim small">开着 = 聊天里生图时带上${esc(c.name)}</div></section>` : ''}

    <section class="pc-card pc-pad pc-mt">
      <label class="pc-field"><span>别名（| 或逗号分隔）</span><input class="pc-input" data-charaliases value="${esc(charAliasText(c))}" placeholder="小雪|Shirley"></label>
      <div class="pc-hint">生图标记里写 $名字$ 或别名，会展开成上面「固定外貌」那一串。</div>
      <label class="pc-field"><span>描述 nl（英文自然语言，可空）</span><textarea class="pc-textarea small" data-charnl rows="2" placeholder="a girl with long black hair and blue eyes">${esc(c.nl || '')}</textarea></label>
      <div class="pc-hint">只用于 JSON 标记：接在该角色 caption 的 tag 之后、AI 写的 nl 之前；纯文本 $名字$ 只展开 tag，不带描述。</div>
      <label class="pc-field pc-mt-s"><span>NSFW 身体（仅 NSFW 图发送，可空）</span><textarea class="pc-textarea small mono" data-charnsfwbody rows="2" placeholder="medium breasts, pink nipples, shaved pussy">${esc(c.nsfwBody || '')}</textarea></label>
      <div class="pc-hint">只在 NSFW / explicit / nude 等画面里自动并入该角色；SFW 画面不会发送。画面含 nude/naked/topless 时也会自动跳过「固定穿一套」的衣服。</div>
    </section>
    <details class="pc-fold"><summary><b>不想出现的</b><i>${esc(c.negative) || '这个角色专用的负面词'}</i></summary><div class="pc-fold-in">
      <textarea class="pc-textarea small mono" data-charneg placeholder="比如 beard, glasses">${esc(c.negative)}</textarea></div></details>
    <details class="pc-fold"><summary><b>会发送的内容</b><i>${esc(C.fixedTags(c)) || '（空）'}</i></summary><div class="pc-fold-in">
      <p class="pc-quote small mono">${esc(C.fixedTags(c)) || '（空）'}</p><div class="pc-hint">标记里写 $名字$ 或别名会展开成这一串；聊天生图时，再加上 AI 写的动作表情${c.outfitMode === 'story' ? '和衣服' : ''}。</div></div></details>
    <div class="pc-center pc-mt"><button class="pc-btn dark" data-act="chartest" ${busy ? 'disabled' : ''}>${busy === 'test' ? '<span class="pc-busy">生成中</span>' : `用${esc(c.name)}生成一张试试`}</button></div>
    ${ui.charTestImg ? `<section class="pc-card pc-mt pc-result"><img src="${esc(ui.charTestImg)}" alt="" data-act="viewimg" data-src="${esc(ui.charTestImg)}"></section>` : ''}
    <div class="pc-center pc-mt"><button class="pc-pill dashed" data-act="sharechar">分享这个角色</button></div>
    ${c.kind === 'side' || c.kind === 'free' ? `<div class="pc-center pc-mt"><button class="pc-pill dashed danger" data-act="delside">删除这个角色</button></div>` : ''}
    <div style="height:24px"></div>`;
}

function saveManualChatEntry(input, oldName, previous) {
    const name = String(input.name || '').trim();
    if (!name) return false;
    const tags = pairsFromTags(input.appearance || '');
    const outfitTags = pairsFromTags(input.outfit || '');
    const id = 'o_manual_' + Date.now();
    // 衣服没改就保持原来的「是否显式」状态（继续沿用全局）；改了（含清空）才算显式覆盖。
    const previousOutfit = previous && previous.outfitMode === 'fixed' ? tagsText(C.currentOutfit(previous)?.tags) : '';
    const outfitChanged = tagsText(outfitTags) !== previousOutfit;
    const ok = C.saveChatEntry({
        name,
        aliases: splitAliases(input.aliases !== undefined ? input.aliases : (previous ? previous.aliases : '')),
        appearance: tags,
        nl: String(input.nl || '').trim(),
        outfitMode: outfitTags.length ? 'fixed' : 'story',
        outfitModeExplicit: outfitChanged ? true : previous?.outfitModeExplicit === true,
        outfits: outfitTags.length ? [{ id, name: '固定着装', tags: outfitTags }] : [],
        outfitId: outfitTags.length ? id : '',
    }, oldName || name);
    if (ok) { toastr.success('已保存 ' + name, '角色档案'); render(); }
    else toastr.warning('保存失败：名字不能为空', '角色档案');
    return ok;
}

async function charAction(act, el) {
    const c = C.getChar(ui.charKey);
    const d = getData();
    switch (act) {
        case 'openchatlib': ui.view = 'chatlib'; render(); root.querySelector('.pc-body')?.scrollTo(0, 0); return true;
        case 'chatlibhist': ui.chatHistName = el.dataset.name; ui.view = 'charhist'; render(); return true;
        case 'chatlibnew': {
            const name = await promptText('新角色名？', '');
            if (!name) return true;
            const appearance = await promptText('外貌标签（英文逗号分隔；同名全局角色存在时可留空=沿用全局）', '', true);
            const nl = await promptText('描述 nl（英文自然语言，可留空）', '', true);
            const outfit = await promptText('固定衣服（留空=跟剧情/沿用全局）', '', true);
            saveManualChatEntry({ name, appearance, nl, outfit }, name, null);
            return true;
        }
        case 'chatlibedit': {
            const entry = C.chatLatest().find(e => e.name === el.dataset.name) || C.chatBaseEntries().find(e => e.name === el.dataset.name);
            if (!entry) return true;
            const name = await promptText('名字', entry.name);
            if (!name) return true;
            const aliases = await promptText('别名（| 或逗号分隔）', (entry.aliases || []).join('|'));
            const appearance = await promptText('外貌标签（英文逗号分隔；留空=沿用同名全局角色）', C.tagText(entry.appearance), true);
            const nl = await promptText('描述 nl（英文自然语言；留空=沿用同名全局角色）', entry.nl || '', true);
            const outfit = await promptText('固定衣服（留空=跟剧情/沿用全局）', entry.outfitMode === 'fixed' ? C.tagText(C.currentOutfit(entry)?.tags) : '', true);
            saveManualChatEntry({ name, aliases, appearance, nl, outfit }, el.dataset.name, entry);
            return true;
        }
        case 'chatlibrollback': {
            if (C.chatEntryRollback(el.dataset.name, Number(el.dataset.index))) { toastr.success('已回到所选档案', '角色档案'); ui.view = 'chatlib'; render(); }
            return true;
        }
        case 'chatlibdel': {
            if (await confirmBox(`删除本聊天角色「${el.dataset.name}」？这个名字早先楼层的自动变更记录也会清掉。`)) {
                C.deleteChatEntry(el.dataset.name); render(); toastr.success('已删除', '角色档案');
            }
            return true;
        }
        case 'chatlibpromote': {
            if (!(await confirmBox(`把「${el.dataset.name}」提升为全局角色？之后所有聊天都能用，AI 不再修改它。`))) return true;
            if (C.promoteChatEntry(el.dataset.name)) { render(); toastr.success('已提升为全局角色', '角色档案'); }
            return true;
        }
        case 'chatlibcopy': {
            if (C.copyGlobalToChat(el.dataset.key)) { render(); toastr.success('已复制到本聊天，AI 可以改它了', '角色档案'); }
            return true;
        }
        case 'openchar': ui.charKey = el.dataset.key; ui.view = 'charedit'; ui.charTestImg = ''; ui.outTestImg = ''; render(); root.querySelector('.pc-body')?.scrollTo(0, 0); return true;
        case 'casttab': ui.castTab = el.dataset.tab; render(); return true;
        case 'castpreview': ui.castPreview = !ui.castPreview; render(); return true;
        case 'outdesign': openOutfitDesigner(); return true;
        case 'addside': {
            const cast = C.currentCast().filter(x => x.group === 'char');
            const cardAvatar = ui.view === 'charedit' && c ? (c.kind === 'side' ? c.card : c.avatar) : cast[0]?.char.avatar || cast[0]?.char.card;
            if (!cardAvatar) { toastr.warning('先打开一张角色卡', '角色'); return true; }
            const name = await promptText('配角叫什么？', '');
            if (!name) return true;
            const s = C.addSideKick(cardAvatar, name.slice(0, 30));
            ui.charKey = s.key; ui.view = 'charedit'; render();
            return true;
        }
    }
    // ── 衣柜 ──
    const curOutfit = () => ui.outfit?.draft ? ui.outfit : C.findOutfit(ui.outfit?.owner, ui.outfit?.id)?.o;
    const saveOutfit = () => { if (!ui.outfit?.draft) { const h = C.findOutfit(ui.outfit.owner, ui.outfit.id); if (h?.owner) C.saveChar(h.owner); else commit({ silent: true }); } render(); };
    switch (act) {
        case 'casttop': ui.castTop = el.dataset.v; render(); return true;
        case 'wardfilter': ui.wardFilter = el.dataset.v; render(); return true;
        case 'wardnew': ui.outfit = { draft: true, name: '', tags: [], image: '', dest: '' }; ui.view = 'outfit'; render(); return true;
        case 'omimport': openOmImport(); return true;
        case 'wardai': {
            const want = await promptText('想要什么样的衣服？（比如：冬天的校服、去海边、正式晚宴、哥特风）', '');
            if (!want) return true;
            ui.outfit = { draft: true, name: '', tags: [], image: '', dest: '', busy: 'read' }; ui.view = 'outfit'; render();
            try { const r = await T.designOutfit('', '', '', want); Object.assign(ui.outfit, { name: r.name || want.slice(0, 12), tags: r.tags }); }
            catch (e) { toastr.error(e.message, 'AI 设计失败'); }
            ui.outfit.busy = ''; render();
            return true;
        }
        case 'openoutfit': ui.outfit = { owner: el.dataset.owner, id: el.dataset.id }; ui.view = 'outfit'; ui.addText.ward = ''; render(); root.querySelector('.pc-body')?.scrollTo(0, 0); return true;
        case 'outback': ui.view = 'cast'; ui.castTop = 'wardrobe'; ui.outfit = null; render(); return true;
        case 'outdest': ui.outfit.dest = el.dataset.v; render(); return true;
        case 'outsave': {
            const u = ui.outfit;
            let image = u.image;
            if (image?.startsWith('data:')) { try { image = (await uploadImage(await shrinkDataUrl(image, 768), `outfit_${M.uid('')}`)).path; } catch { image = ''; } }
            const o = { id: M.uid('o_'), name: u.name || '新衣服', tags: u.tags, image };
            d.outfits[o.id] = o;
            commit();
            if (u.dest) C.giveOutfit('', o.id, u.dest);
            toastr.success(u.dest ? `已存，并给${C.getChar(u.dest)?.name}穿上` : '已存进衣柜', '衣柜', { timeOut: 2000 });
            ui.outfit = u.dest ? { owner: u.dest, id: o.id } : { owner: '', id: o.id };
            render();
            return true;
        }
        case 'outgive': {
            const to = C.getChar(el.dataset.v);
            const o = C.giveOutfit(ui.outfit.owner, ui.outfit.id, el.dataset.v);
            if (o) { toastr.success(`${to.name} 现在固定穿「${o.name}」`, '衣柜', { timeOut: 2000 }); if (!ui.outfit.owner) ui.outfit = { owner: to.key, id: o.id }; }
            render();
            return true;
        }
        case 'outimggen': {
            if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '衣柜'); return true; }
            const o = curOutfit();
            const owner0 = ui.outfit.draft ? C.getChar(ui.outfit.dest) : C.findOutfit(ui.outfit.owner, ui.outfit.id)?.owner;
            const mk = d.options.outfitModel || 'owner';
            const owner = mk === 'owner' ? owner0 : (mk === 'female' || mk === 'male') ? null : C.getChar(mk);
            const modelLook = mk === 'female' ? '1girl, solo, adult' : mk === 'male' ? '1boy, solo, male focus, adult' : (owner ? C.lookTags(owner) : '1girl, solo, adult');
            ui.outfit.busy = 'gen'; render();
            try {
                const pos = M.mergeTags(d.active ? M.ticketString(d, d.active) : '', modelLook, C.tagText(o.tags), 'solo, full body, standing, looking at viewer, simple background, white background');
                const { positive, negative } = E.composeStudio({ pos, neg: owner?.negative || '' });
                const img = await E.generateFull({ positive, negative, width: 768, height: 1344, director: owner?.charRef ? await E.charRefs([owner.charRef]) : undefined });
                if (ui.outfit.draft) o.image = img;
                else { o.image = (await uploadImage(img, `outfit_${M.uid('')}`)).path; saveOutfit(); }
            } catch (e) { toastr.error(e.message, '生成失败'); }
            ui.outfit.busy = ''; render();
            return true;
        }
        case 'outshare': { const h = C.findOutfit(ui.outfit.owner, ui.outfit.id); if (h) await shareCharacterPost('outfit', h.owner || { name: '' }, h.o); return true; }
        case 'outdel': {
            const o = curOutfit();
            if (!o || !(await confirmBox(`删掉「${o.name}」？`))) return true;
            C.deleteOutfit(ui.outfit.owner, ui.outfit.id);
            ui.view = 'cast'; ui.castTop = 'wardrobe'; ui.outfit = null; render();
            return true;
        }
    }
    const wardList = () => curOutfit()?.tags;
    if (['addpair', 'editpair', 'delpair', 'movepair'].includes(act) && ['ward', 'wardacc'].includes(el.dataset.where)) {
        const list = wardList();
        if (!list) return true;
        if (act === 'delpair') { list.splice(Number(el.dataset.i), 1); saveOutfit(); return true; }
        if (act === 'movepair') { const t = list[Number(el.dataset.i)]; if (t) t.acc = !isAcc(t); saveOutfit(); return true; }
        if (act === 'editpair') {
            const t = list[Number(el.dataset.i)];
            const en = await promptText(`改这个标签${t.zh ? `（${t.zh}）` : ''}`, t.en);
            if (en == null) return true;
            if (!en.trim()) list.splice(Number(el.dataset.i), 1);
            else if (T.hasChinese(en)) { const p = await T.textToPairs(en); if (p[0]) Object.assign(t, p[0]); }
            else { if (en.trim() !== t.en) t.zh = ''; t.en = en.trim(); }
            saveOutfit();
            return true;
        }
        const key = el.dataset.where;
        const text = (ui.addText[key] || '').trim();
        if (!text) return true;
        ui.outfit.busy = 'add'; ui.outfit.addKey = key; render();
        try { addToOutfit(list, await T.textToPairs(text), key === 'wardacc'); ui.addText[key] = ''; }
        catch (e) { toastr.error(e.message, '加不进去'); }
        ui.outfit.busy = ''; saveOutfit();
        return true;
    }
    if (!c) return false;
    const save = () => { C.saveChar(c); render(); };
    switch (act) {
        case 'readcard': {
            if (c.appearance.length && !(await confirmBox('用读到的外貌替换现在的？', { ok: '替换', cancel: '算了' }))) return true;
            ui.charBusy = 'read'; render();
            try {
                const desc = await C.descOfFull(c, { choose: d.options.pickWi ? pickWiEntries : null }).catch(e => { if (e?.name === 'AbortError') return null; throw e; });
                if (desc === null) { ui.charBusy = ''; render(); return true; }
                if (!desc.trim()) { toastr.warning('这张卡 / 人设和世界书里没有描述', '角色'); ui.charBusy = ''; render(); return true; }
                const r = await T.extractAppearance(c.name, desc);
                c.appearance = r.appearance;
                if (r.outfit.length && !c.outfits.length) { const o = { id: M.uid('o_'), name: c.name + '的衣服', tags: r.outfit }; c.outfits.push(o); c.outfitId = o.id; }
                toastr.success(`读到 ${r.appearance.length} 个外貌标签${r.outfit.length ? `，${r.outfit.length} 个衣服标签` : ''}`, '角色');
            } catch (e) { toastr.error(e.message, '读取失败'); }
            ui.charBusy = ''; save();
            return true;
        }
        case 'readchatcast': {
            if (ui.charBusy) return true;
            const excerpt = buildChatCastExcerpt(ctx()?.chat || [], 40);
            if (!excerpt.trim()) { toastr.warning('最近聊天里还没有正文内容', '角色'); return true; }
            ui.charBusy = 'chatcast'; render();
            try {
                const cardAvatar = ctx()?.characters?.[ctx()?.characterId]?.avatar || '';
                const res = await T.extractCastFromText(ctx()?.characters?.[ctx()?.characterId]?.name || '当前聊天', '最近 40 楼聊天正文', excerpt, true);
                const people = res?.people || [];
                let added = 0, updated = 0;
                for (const p of people) {
                    const exist = Object.values(d.characters || {}).find(x => x.name === p.name || (x.aliases || []).includes(p.name));
                    if (exist) {
                        const al = new Set([...(exist.aliases || []), ...(p.aliases || [])].filter(a => a && a !== exist.name));
                        exist.aliases = [...al];
                        if (!exist.appearance?.length && p.appearance?.length) exist.appearance = p.appearance;
                        if (!exist.nsfwBody && p.nsfw?.length) exist.nsfwBody = C.tagText(p.nsfw);
                        if (!exist.canonTag && p.canon) { exist.canonTag = p.canon; exist.canonOn = true; }
                        C.saveChar(exist);
                        updated++;
                    } else if (p.appearance?.length) {
                        const ch = cardAvatar ? C.addSideKick(cardAvatar, p.name) : (() => { const key = 'free:' + M.uid(''); const item = { key, kind: 'free', name: p.name, avatar: '', card: '', appearance: [], aliases: [], nl: '', nsfwBody: '', canonOn: false, canonTag: '', canonKeepLook: false, photos: [], outfitMode: 'story', outfits: [], outfitId: '', negative: '', charRef: '' }; d.characters[key] = item; return item; })();
                        ch.aliases = (p.aliases || []).filter(a => a && a !== ch.name);
                        ch.appearance = p.appearance;
                        if (p.nsfw?.length) ch.nsfwBody = C.tagText(p.nsfw);
                        if (p.canon) { ch.canonTag = p.canon; ch.canonOn = true; }
                        if (p.outfit?.length) { const o = { id: M.uid('o_'), name: p.name + '的衣服', tags: p.outfit }; ch.outfits.push(o); ch.outfitId = o.id; }
                        C.saveChar(ch);
                        added++;
                    }
                }
                toastr.success(people.length ? `从正文读到 ${people.length} 人：新增 ${added} 位，补充 ${updated} 位` : '正文里没提取到明确外貌的人物', '角色', { timeOut: 4000 });
            } catch (e) { toastr.error(e.message, '读取失败', { timeOut: 7000 }); }
            ui.charBusy = ''; render();
            return true;
        }
        case 'transpairs': {
            if (ui.charBusy || !c) return true;
            const targets = [...(c.appearance || []), ...(c.outfits || []).flatMap(o => o.tags || [])].filter(t => t?.en && !String(t.zh || '').trim());
            if (!targets.length) return true;
            ui.charBusy = 'trans'; render();
            try {
                const map = await T.translatePairLabels(targets.map(t => t.en));
                let n = 0;
                for (const t of targets) { const zh = map[t.en.trim().toLowerCase()]; if (zh) { t.zh = zh; n++; } }
                C.saveChar(c);
                toastr.success(`补齐了 ${n} 个中文翻译`, '角色', { timeOut: 2000 });
            } catch (e) { toastr.error(e.message, '翻译失败'); }
            ui.charBusy = ''; render();
            return true;
        }
        case 'canonai': {
            if (ui.charBusy || !c) return true;
            ui.charBusy = 'canon'; render();
            try {
                const desc = C.descOf(c) || C.tagText(c.appearance);
                const r = await T.identifyCanon(c.name, (c.aliases || []).join('|'), desc);
                if (r.canon) { c.canonTag = r.canon; c.canonOn = true; C.saveChar(c); toastr.success('识别为：' + r.canon, '同人角色'); }
                else toastr.info(r.reason || '未识别到明确的原作同人标签', '同人角色');
            } catch (e) { toastr.error(e.message, '识别失败'); }
            ui.charBusy = ''; render();
            return true;
        }
        case 'chartestopt': {
            if (el.dataset.k === 'rating') ui.charTestRating = el.dataset.v;
            if (el.dataset.k === 'shot') ui.charTestShot = el.dataset.v;
            if (el.dataset.k === 'bg') ui.charTestBg = el.dataset.v;
            render(); return true;
        }
        case 'chartest': {
            if (ui.charBusy || !c) return true;
            if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '角色'); return true; }
            const nsfw = ui.charTestRating === 'nsfw';
            const shot = ui.charTestShot || 'upper';
            const white = (ui.charTestBg || 'white') === 'white';
            const framing = charTestFraming(shot);
            const o = C.currentOutfit(c);
            const look = C.lookTags(c);
            const extra = String(ui.charTestExtra || '').trim();
            const bgTags = white ? 'simple background, white background' : '';
            const nsfwTags = nsfw ? ['nsfw, adult', c.nsfwBody || ''].filter(Boolean).join(', ') : '';
            const outfitTags = nsfw && isNudePrompt(extra) ? '' : C.tagText(o?.tags);
            const rawPos = M.mergeTags(d.active ? M.ticketString(d, d.active) : '', look, nsfwTags, outfitTags, framing.shotTags, extra, bgTags);
            const pos = filterCharTestTags(rawPos, shot);
            ui.charBusy = 'test'; render();
            try {
                const { positive, negative } = E.composeStudio({ pos, neg: c.negative || '' });
                const img = await E.generateFull({ positive, negative, width: framing.width, height: framing.height, director: c.charRef ? await E.charRefs([c.charRef]) : undefined });
                let cut = null;
                if (white) { try { cut = await cutWhiteBg(img); } catch {} }
                ui.charTestKey = c.key;
                ui.charTestNsfw = nsfw;
                ui.charTestOrig = white ? img : null;
                ui.charTestCut = cut;
                ui.charTestImg = cut || img;
            } catch (e) { toastr.error(e.message, '生成失败'); }
            ui.charBusy = ''; render();
            return true;
        }
        case 'charbg': {
            if (ui.charBusy || !ui.charTestImg) return true;
            const w = el.dataset.w;
            if (w === 'orig' && ui.charTestOrig) { ui.charTestImg = ui.charTestOrig; render(); return true; }
            if (w === 'cut' && ui.charTestCut) { ui.charTestImg = ui.charTestCut; render(); return true; }
            if (w === 'gen' && ui.charTestCut) {
                if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '角色'); return true; }
                ui.charBusy = 'bg'; render();
                try {
                    const im = await zkLoadImg(ui.charTestCut);
                    const artist = d.active ? M.ticketString(d, d.active) : '';
                    const { positive, negative } = E.composeStudio({ pos: M.mergeTags(artist, 'no humans, scenery', String(ui.charBgQ || '').trim() || 'indoors') });
                    const bg = await E.generateFull({ positive, negative, width: im.naturalWidth || 832, height: im.naturalHeight || 1024, director: null });
                    ui.charTestImg = await putOnBg(ui.charTestCut, bg);
                } catch (e) { toastr.error(e.message, '换背景失败'); }
                ui.charBusy = ''; render();
            }
            return true;
        }
        case 'charkeep': {
            if (!c || !ui.charTestImg || ui.charTestKey !== c.key || ui.charBusy) return true;
            const mode = el.dataset.w;
            ui.charBusy = 'save'; render();
            try {
                const img = mode === 'ref' ? await fitCharRef(ui.charTestImg) : ui.charTestImg;
                const { path } = await uploadImage(img, `${mode === 'ref' ? 'charref' : 'charphoto'}_${M.uid('')}`);
                if (mode === 'ref') {
                    const ref = { id: M.uid('cr_'), path, type: 'character', strength: 0.6 };
                    const grp = c.charRef && d.charRefGroups?.[c.charRef];
                    if (grp) (grp.refs ||= []).push(ref);
                    else { const id = M.uid('r_'); (d.charRefGroups ||= {})[id] = { id, name: c.name.slice(0, 20), refs: [ref] }; c.charRef = id; }
                } else {
                    (c.photos ||= []).unshift({ path, nsfw: !!ui.charTestNsfw, at: Date.now() });
                    if (mode === 'avatar') c.photo = path;
                }
                C.saveChar(c);
                toastr.success(mode === 'ref' ? '已加进精确参考图' : mode === 'avatar' ? '已设为头像并存入相册' : '已存进相册', '角色');
            } catch (e) { toastr.error(e.message, '保存失败'); }
            ui.charBusy = ''; render();
            return true;
        }
        case 'charphotoavatar': {
            const ph = c?.photos?.[Number(el.dataset.i)];
            if (ph) { c.photo = ph.path; C.saveChar(c); render(); toastr.success('已设为头像', '角色', { timeOut: 1600 }); }
            return true;
        }
        case 'charphotodel': {
            const i = Number(el.dataset.i), ph = c?.photos?.[i];
            if (!ph || !(await confirmBox('从相册删掉这张？'))) return true;
            c.photos.splice(i, 1);
            if (c.photo === ph.path) delete c.photo;
            C.saveChar(c); render();
            return true;
        }
        case 'wardmix': openAccessoryMix(); return true;
        case 'wardfit': d.options.wardFit = d.options.wardFit === 'contain' ? 'cover' : 'contain'; commit(); render(); return true;
        case 'wardbatchstop': if (ui.wardBatch) { ui.wardBatch.stop = true; render(); } return true;
        case 'addpair': {
            const where = el.dataset.where;
            const text = (ui.addText[where] || '').trim();
            if (!text) return true;
            ui.charBusy = where; render();
            try {
                const pairs = await T.textToPairs(text);
                if (where === 'app') { for (const p of pairs) if (!c.appearance.some(x => x.en === p.en)) c.appearance.push(p); }
                else { const list = C.currentOutfit(c)?.tags; if (list) addToOutfit(list, pairs, where === 'outacc'); }
                ui.addText[where] = '';
            } catch (e) { toastr.error(e.message, '加不进去'); }
            ui.charBusy = ''; save();
            return true;
        }
        case 'editpair': {
            const list = el.dataset.where === 'app' ? c.appearance : C.currentOutfit(c)?.tags;
            const t = list?.[Number(el.dataset.i)];
            if (!t) return true;
            const en = await promptText(`改这个标签${t.zh ? `（${t.zh}）` : ''}`, t.en);
            if (en == null) return true;
            if (!en.trim()) list.splice(Number(el.dataset.i), 1);
            else if (T.hasChinese(en)) { const p = await T.textToPairs(en); if (p[0]) Object.assign(t, p[0]); }
            else { if (en.trim() !== t.en) t.zh = ''; t.en = en.trim(); }
            save();
            return true;
        }
        case 'delpair': {
            const list = el.dataset.where === 'app' ? c.appearance : C.currentOutfit(c)?.tags;
            list?.splice(Number(el.dataset.i), 1);
            save();
            return true;
        }
        case 'movepair': { const t = C.currentOutfit(c)?.tags[Number(el.dataset.i)]; if (t) t.acc = !isAcc(t); save(); return true; }
        case 'outmode': c.outfitMode = el.dataset.v; save(); return true;
        case 'charrefpick': c.charRef = el.dataset.id; save(); return true;
        case 'pickout': c.outfitId = el.dataset.id; ui.outTestImg = ''; save(); return true;
        case 'aiout': {
            const want = await promptText(`想给${c.name}设计什么样的衣服？（可以写得很随便，比如：冬天的校服、去海边、正式晚宴、睡衣）`, '');
            if (!want) return true;
            ui.charBusy = 'aiout'; render();
            try {
                const r = await T.designOutfit(c.name, C.tagText(c.appearance), C.descOf(c), want);
                const o = { id: M.uid('o_'), name: r.name || want.slice(0, 12), tags: r.tags };
                c.outfits.push(o); c.outfitId = o.id; ui.outTestImg = '';
                toastr.success(`设计好了：${o.name}（${o.tags.length} 个标签），可以再改`, '角色');
            } catch (e) { toastr.error(e.message, 'AI 设计失败'); }
            ui.charBusy = ''; save();
            return true;
        }
        case 'storyout': {
            ui.charBusy = 'storyout'; render();
            try {
                const chat = SillyTavern.getContext().chat || [];
                const text = chat.slice(-8).filter(m => !m.is_system).map(m => `${m.name}: ${String(m.mes || '').replace(/<[^>]+>/g, '')}`).join('\n\n');
                if (!text.trim()) throw new Error('现在的聊天里没有内容');
                const r = await T.outfitFromStory(c.name, text);
                if (!r.tags.length) throw new Error('剧情里没写到他穿什么');
                const o = { id: M.uid('o_'), name: r.name || '剧情里的', tags: r.tags };
                c.outfits.push(o); c.outfitId = o.id; ui.outTestImg = '';
                toastr.success(`读到了：${o.name}`, '角色');
            } catch (e) { toastr.error(e.message, '读不出来'); }
            ui.charBusy = ''; save();
            return true;
        }
        case 'outtest': {
            if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '角色'); return true; }
            const o = C.currentOutfit(c);
            ui.charBusy = 'outtest'; render();
            try {
                const pos = M.mergeTags(d.active ? M.ticketString(d, d.active) : '', C.tagText(c.appearance), C.tagText(o?.tags), 'solo, full body, standing, looking at viewer, simple background, white background');
                const { positive, negative } = E.composeStudio({ pos, neg: c.negative });
                ui.outTestImg = await E.generateFull({ positive, negative, width: 768, height: 1344, director: c.charRef ? await E.charRefs([c.charRef]) : undefined });
            } catch (e) { toastr.error(e.message, '生成失败'); }
            ui.charBusy = ''; render();
            return true;
        }
        case 'newout': {
            // 一步建好：整套粘进去，名字可以不填（默认「第 N 套」）
            let n = c.outfits.length + 1;
            while (c.outfits.some(o => o.name === `第 ${n} 套`)) n++;
            const r = await newOutfitBox(`第 ${n} 套`);
            if (!r) return true;
            const o = { id: M.uid('o_'), name: r.name.slice(0, 20), tags: [] };
            c.outfits.push(o); c.outfitId = o.id; ui.outTestImg = '';
            if (r.text) {
                ui.charBusy = 'out'; save();
                try { addToOutfit(o.tags, await T.textToPairs(r.text), false); }
                catch (e) { ui.addText.out = r.text; toastr.error(e.message + '（写的内容留在输入框里了）', '加不进去'); }
                ui.charBusy = '';
            }
            save();
            return true;
        }
        case 'renameout': { const o = C.currentOutfit(c); const n = o && await promptText('新名字', o.name); if (n) { o.name = n.slice(0, 20); save(); } return true; }
        case 'delout': {
            const o = C.currentOutfit(c);
            if (!o || !(await confirmBox(`删掉「${o.name}」这套衣服？`))) return true;
            c.outfits = c.outfits.filter(x => x !== o); c.outfitId = c.outfits[0]?.id || ''; save();
            return true;
        }
        case 'freecast': if (C.currentCast().some(x => x.key === c.key)) C.removeFromCast(c.key); else C.setCastOn(c.key, true); render(); return true;
        case 'renamefree': { const n = await promptText('新名字', c.name); if (n) { c.name = n.slice(0, 30); save(); } return true; }
        case 'copylook': {
            const targets = [...C.stCards(), ...C.stPersonas()];
            const cast = C.currentCast().filter(x => x.key !== c.key).map(x => x.char);
            const opts = cast.length ? cast : targets.map(t => C.getChar(t.key));
            const i = await chooseBox(`把「${c.name}」的外貌和衣服套到谁身上？（会覆盖原来的）`, opts.map(t => t.name));
            if (i == null) return true;
            C.copyLook(c.key, opts[i].key);
            toastr.success(`已套用到 ${opts[i].name}`, '角色');
            return true;
        }
        case 'sharechar': await shareCharacterPost('character', c); return true;
        case 'shareout': { const o = C.currentOutfit(c); if (o) await shareCharacterPost('outfit', c, o); return true; }
        case 'delside': {
            if (!(await confirmBox(`删除「${c.name}」？`))) return true;
            C.deleteChar(c.key); ui.view = 'cast'; render();
            return true;
        }
        case 'chartest': {
            if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '角色'); return true; }
            ui.charBusy = 'test'; render();
            try {
                const pos = M.mergeTags(d.active ? M.ticketString(d, d.active) : '', C.fixedTags(c), 'solo, upper body, looking at viewer, simple background');
                const { positive, negative } = E.composeStudio({ pos, neg: c.negative });
                ui.charTestImg = await E.generateFull({ positive, negative, director: c.charRef ? await E.charRefs([c.charRef]) : undefined });
            } catch (e) { toastr.error(e.message, '生成失败'); }
            ui.charBusy = ''; render();
            return true;
        }
    }
    return false;
}

// ═════════════════════ 批量 ═════════════════════

function viewBatch(d) {
    const b = ui.batch;
    const st = b.state;
    const done = st ? st.jobs.filter(j => ['done', 'error', 'skip'].includes(j.status)).length : 0;
    const names = batchUnits(d, b.text);
    const tpls = chosenTemplates('batch');
    const count = names.reduce((n, u) => { const r = findUnit(d, u); const it = r && M.resolveTicket(d, r)?.item; return n + tpls.filter(t => !(b.skipExisting && it?.images.some(i => i.template === t))).length; }, 0);
    const batchMeta = id => parseSampleTemplateId(id);
    const picked = st ? st.jobs.filter(j => j.picked).length : 0;
    const head = `<div class="pc-dhead"><button class="pc-round" data-act="back" aria-label="返回">‹</button><h2 class="pc-dtitle">批量生成例图</h2></div>`;
    if (st && !b.showSetup) return `${head}
    <section class="pc-card pc-pad pc-mt">
      <div class="pc-row-between"><b>${done} / ${st.jobs.length} 张</b>
        <div class="pc-chips" style="margin:0">${st.running ? `<button class="pc-round" data-act="batchpause" aria-label="${st.paused ? '继续' : '暂停'}">${st.paused ? '▶' : '❚❚'}</button><button class="pc-round" data-act="batchstop" aria-label="停止">■</button>` : ''}</div></div>
      <div class="pc-prog"><i style="width:${st.jobs.length ? Math.round(done / st.jobs.length * 100) : 0}%"></i></div>
      <div class="pc-dim small pc-mt-s">每张出来会自动存进那位画师的例图。${st.running ? '关掉这一页也会继续生成。' : ''}</div>
      <div class="pc-actions wrap"><button class="pc-btn" data-act="batchsetup">${st.running ? '‹ 回到设置，再加一批' : '‹ 回到设置，再来一批'}</button></div>
    </section>
    <div class="pc-grid2 pc-mt pc-bgrid">${st.jobs.map((j, i) => { const bm = batchMeta(j.templateId); const tip = j.error || [j.character ? '角色：' + j.character : '', j.prompt || ''].filter(Boolean).join('\n'); return `<div class="pc-bcell shot-${bm.shot} ${j.picked ? 'on' : ''} ${j.status}" ${j.status === 'done' ? `data-act="batchpick" data-i="${i}"` : ''} title="${esc(tip)}">
        ${j.image ? `<img src="${esc(j.image)}" alt="">` : `<span>${{ wait: '排队', run: '<span class="pc-busy">生成中</span>', error: '失败', skip: '已有，跳过' }[j.status] || ''}</span>`}
        ${j.status === 'done' ? `<i class="pc-bpick">${j.picked ? '✓' : ''}</i>` : ''}
        <b class="mono">${esc(M.ticketName(d, j.ref))} · ${esc(bm.name)}${j.character ? ' · ' + esc(j.character) : ''}</b></div>`; }).join('')}</div>
    ${!st.running && st.jobs.some(j => j.status === 'done') ? `<div class="pc-tip">点图片可以勾选，看中的几位能直接拼成一个画师组</div>
    <button class="pc-btn dark big pc-mt" data-act="batchgroup" ${picked ? '' : 'disabled'}>${picked ? `把勾选的 ${picked} 位拼成画师组` : '先勾选几张'}</button>` : ''}
    <div style="height:24px"></div>`;
    const doneN = st ? st.jobs.filter(j => ['done', 'error', 'skip'].includes(j.status)).length : 0;
    return `${head}
    ${st ? `<section class="pc-card pc-pad pc-mt pc-row-between"><div><b>${st.running ? '正在生成' : '上一批'} ${doneN} / ${st.jobs.length} 张</b><div class="pc-dim small">${st.running ? '再点「开始生成」会排到后面一起生成' : '点右边看结果'}</div></div><button class="pc-btn dark" data-act="batchview">看进度 ›</button></section>` : ''}
    <section class="pc-card pc-pad pc-mt">
      <label class="pc-label" for="pc-batch" style="margin-top:0">画师名（一行一个，或用逗号隔开）</label>
      <textarea id="pc-batch" class="pc-textarea mono" style="min-height:150px" data-bind="batch.text" placeholder="一行一个：画师名，或整串（artist:xxx, artist:yyy, 别的词…）">${esc(b.text)}</textarea>
      <div id="pc-batch-ban">${batchBanWarn(d, b.text)}</div>
      <div class="pc-chips wrap"><button class="pc-pill dashed tiny" data-act="batchfill" data-v="all">放进画师库里全部单个画师</button><button class="pc-pill dashed tiny" data-act="batchfill" data-v="empty">只放还没有例图的</button></div>
      ${label('分级与构图')}
      ${sampleChooser('batch')}
      <label class="pc-switch"><input type="checkbox" data-bind-check="batch.skipExisting" ${b.skipExisting ? 'checked' : ''}><span></span>已经有这种例图的画师跳过</label>
      <label class="pc-switch"><input type="checkbox" data-bind-check="batch.sharePrompt" ${b.sharePrompt ? 'checked' : ''}><span></span>本批共用同一套词<small>关闭时每张各自用 AI 从 Danbooru 重抽；开启后同构图共用角色与构图，方便横向对比画风</small></label>
      <div class="pc-hint" style="margin-top:6px">由「设置 → 翻译和 AI」当前接口从 Danbooru 随机抽少女角色与构图；固定词沿用主预设，填了专属负面词的画师串自动替换主预设负面。</div>
      <div class="pc-row-between"><span>共 ${names.length} 位画师，会生成 <b>${count}</b> 张</span><span class="pc-dim small">会用掉 NovelAI 点数</span></div>
    </section>
    <button class="pc-btn dark big pc-mt" data-act="batchstart">${seal()}开始生成</button>
    <div style="height:24px"></div>`;
}

// ═════════════════════ 氛围 ═════════════════════

const vibeThumbCache = new Map();
function vibeTabs() {
    return '';
}

function viewCharRef(d) {
    const groups = Object.values(d.charRefGroups || {});
    const cur = d.charRefGroups?.[d.charRefActive];
    const show = d.charRefGroups?.[ui.crShow] || cur || groups[0];
    const isV5 = String(N.settings().novelaimode || '').includes('nai-diffusion-5');
    const TYPES = isV5 ? PRECISE_REF_TYPES_V5 : PRECISE_REF_TYPES_V45;
    const maxStr = isV5 ? 5 : 1, stepStr = isV5 ? 0.05 : 0.01;
    const card = g => `<article class="pc-ticket ${g.id === d.charRefActive ? 'active' : ''}" data-act="crshow" data-id="${g.id}" data-lp="crgroup">
        <div class="pc-ticket-img">${g.refs[0] ? `<img src="${esc('/' + g.refs[0].path)}" alt="" loading="lazy">` : '<span>还没有图</span>'}</div>
        <button class="pc-use ${g.id === d.charRefActive ? 'on' : ''}" data-act="cruse" data-id="${g.id}" aria-label="用这组">${g.id === d.charRefActive ? SYM.check : SYM.swap}</button>
        <div class="pc-ticket-text"><b>${esc(g.name)}</b><small>${g.refs.length} 张</small></div></article>`;
    return `${vibeTabs()}
    <section class="pc-card pc-pad pc-row-between pc-mt">
      <div class="pc-grow"><b class="pc-big">正在用：${cur ? esc(cur.name) : '不用角色参考'}</b>
        <div class="pc-dim small">给参考图，让 NovelAI 照着画出同一个人或服装。支持 NAI 4.5 和 NAI 5；开着时氛围会暂停。</div></div>
      <button class="pc-add" data-act="crnew" aria-label="新建角色参考组">＋</button>
    </section>
    ${!N.charRefSupported() ? '<div class="pc-card pc-pad pc-mt pc-warn-card">现在用不了：要选 NAI 4.5 或 NAI 5 模型，而且不能是「用酒馆里的 key」。</div>' : ''}
    <div class="pc-grid2 pc-mt">${groups.map(card).join('')}
      <article class="pc-ticket ${!cur ? 'active' : ''}" data-act="cruse" data-id="">
        <div class="pc-ticket-img"><span>不加参考</span></div>
        <button class="pc-use ${!cur ? 'on' : ''}" data-act="cruse" data-id="">${!cur ? SYM.check : SYM.swap}</button>
        <div class="pc-ticket-text"><b>不用角色参考</b><small>只靠提示词</small></div></article></div>
    ${groups.length ? '<div class="pc-tip">长按一组可以改名或删除</div>' : ''}
    ${show ? `<section class="pc-card pc-pad pc-mt">
      <div class="pc-row-between"><b>${esc(show.name)} · ${show.refs.length} 张</b>
        <label class="pc-pill dashed tiny">＋ 加图<input type="file" accept="image/*" data-cradd="${show.id}" hidden></label></div>
      ${show.refs.map((r, i) => `<div class="pc-vrow">
        <div class="pc-vthumb"><img src="${esc('/' + r.path)}" alt=""></div>
        <div class="pc-grow"><div class="pc-row-between"><select class="pc-mini-select" data-crtype="${show.id}:${i}">${TYPES.map(([v, t]) => `<option value="${v}" ${v === (r.type || 'character') ? 'selected' : ''}>${t}</option>`).join('')}</select><button class="pc-x" data-act="crdel" data-g="${show.id}" data-i="${i}" aria-label="删掉">×</button></div>
          <label class="pc-slider"><span>强度</span><input type="range" min="0" max="${maxStr}" step="${stepStr}" value="${clampDirectorStrength(r.strength ?? 0.6, isV5)}" data-crstr="${show.id}:${i}"><b>${clampDirectorStrength(r.strength ?? 0.6, isV5).toFixed(2)}</b></label></div></div>`).join('') || '<div class="pc-dim small pc-mt-s">点「＋ 加图」放一张角色图，最好是单人、看得清脸和衣服。</div>'}
      <div class="pc-hint">「像不像」越大越像参考图，太大会不听提示词。一般 0.5 到 0.8。</div>
    </section>` : ''}
    <div style="height:24px"></div>`;
}

function viewVibe(d) {

    const groups = Object.values(d.vibeGroups || {});
    const cur = d.vibeGroups?.[d.vibeActive];
    const show = d.vibeGroups?.[ui.vibeShow] || cur || groups[0];
    const mosaic = g => `<div class="pc-mosaic4">${[0, 1, 2, 3].map(i => { const v = g.vibes[i]; const u = v && (v.path ? '/' + v.path : v.thumb); return `<i>${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : ''}</i>`; }).join('')}</div>`;
    const card = g => `<article class="pc-ticket ${g.id === d.vibeActive ? 'active' : ''}" data-act="vibeshow" data-id="${g.id}" data-lp="vibe">
        ${mosaic(g)}<button class="pc-use ${g.id === d.vibeActive ? 'on' : ''}" data-act="vibeuse" data-id="${g.id}" aria-label="用这组">${g.id === d.vibeActive ? SYM.check : SYM.swap}</button>
        <div class="pc-ticket-text"><b>${esc(g.name)}</b><small>${g.vibes.length} 张</small></div></article>`;
    return `${vibeTabs()}
    <section class="pc-card pc-pad pc-row-between">
      <div class="pc-grow"><b class="pc-big">正在用：${cur ? esc(cur.name) : '不用氛围'}</b>
        <div class="pc-dim small">氛围就是参考图：照着这几张图的色调、光线、质感去画，不会照抄里面的人和构图。角色长相参考在「角色」里给每个角色单独绑。</div></div>
      <button class="pc-add" data-act="vibenew" aria-label="新建氛围组">＋</button>
    </section>
    ${!N.vibeSupported() ? '<div class="pc-card pc-pad pc-mt pc-warn-card">现在的连接方式或模型用不了氛围（「用酒馆里的 key」和 NAI 3 不支持）。</div>' : ''}
    <div class="pc-grid2 pc-mt">${groups.map(card).join('')}
      <article class="pc-ticket ${!cur ? 'active' : ''}" data-act="vibeuse" data-id="">
        <div class="pc-ticket-img"><span>不加氛围</span></div>
        <button class="pc-use ${!cur ? 'on' : ''}" data-act="vibeuse" data-id="">${!cur ? SYM.check : SYM.swap}</button>
        <div class="pc-ticket-text"><b>不用氛围</b><small>只靠提示词和画师</small></div></article>
    </div>
    ${groups.length ? '<div class="pc-tip">长按一组可以改名或删除</div>' : ''}
    ${show ? `<section class="pc-card pc-pad pc-mt">
      <div class="pc-row-between"><b>${esc(show.name)} · ${show.vibes.length} 张</b>
        <label class="pc-pill dashed tiny">＋ 加图<input type="file" accept="image/*,.naiv4vibe,.json" multiple data-vibeadd="${show.id}" hidden></label></div>
      ${show.vibes.map((v, i) => `<div class="pc-vrow">
        <div class="pc-vthumb">${v.path || v.thumb ? `<img src="${esc(v.path ? '/' + v.path : v.thumb)}" alt="">` : ''}</div>
        <div class="pc-grow"><div class="pc-row-between"><small class="pc-dim">${esc(v.name || '参考图 ' + (i + 1))}</small><button class="pc-x" data-act="vibedel" data-g="${show.id}" data-i="${i}" aria-label="删掉">×</button></div>
          <label class="pc-slider"><span>强度</span><input type="range" min="0" max="1" step="0.01" value="${Number(v.strength ?? 0.6)}" data-vibestr="${show.id}:${i}"><b>${Number(v.strength ?? 0.6).toFixed(2)}</b></label></div></div>`).join('') || '<div class="pc-dim small pc-mt-s">点「＋ 加图」放几张参考图。也可以放 NovelAI 官网导出的 .naiv4vibe 文件。</div>'}
      <div class="pc-hint">强度一般 0.3 到 0.6。太大会盖过提示词。第一次用某张图时 NovelAI 会扣一点点数来编码，之后就不扣了。</div>
    </section>
    <details class="pc-fold"><summary><b>更多</b><i>强度归一化 ${show.normalize ? '开' : '关'}</i></summary><div class="pc-fold-in">
      <label class="pc-switch"><input type="checkbox" data-vibenorm="${show.id}" ${show.normalize ? 'checked' : ''}><span></span>强度归一化（Normalize，只对 4.5 有用）</label></div></details>` : ''}
    <div style="height:24px"></div>`;
}
async function crMenu(id) {
    const d = getData();
    const g = d.charRefGroups[id];
    if (!g) return;
    const i = await chooseBox(`角色参考组「${g.name}」`, ['改名', '删除这一组']);
    if (i === 0) { const n = await promptText('新名字', g.name); if (n) { g.name = n.slice(0, 20); commit(); } }
    if (i === 1 && await confirmBox(`删除「${g.name}」？`)) {
        for (const r of g.refs) deleteImageFile(r.path);
        delete d.charRefGroups[id];
        if (d.charRefActive === id) d.charRefActive = null;
        commit();
    }
}

/** 角色参考图要缩放到 NovelAI 认的三种尺寸之一 */
async function fitCharRef(dataUrl) {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('图片打不开')); i.src = dataUrl; });
    const r = img.width / img.height;
    const sizes = [[1024, 1536], [1472, 1472], [1536, 1024]];
    const [w, h] = sizes.reduce((a, b) => Math.abs(b[0] / b[1] - r) < Math.abs(a[0] / a[1] - r) ? b : a);
    const c = DOC.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    const k = Math.min(w / img.width, h / img.height), dw = img.width * k, dh = img.height * k;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    return c.toDataURL('image/jpeg', 0.92);
}

async function vibeMenu(id) {
    const d = getData();
    const g = d.vibeGroups[id];
    if (!g) return;
    const i = await chooseBox(`氛围组「${g.name}」`, ['改名', '删除这一组']);
    if (i === 0) { const n = await promptText('新名字', g.name); if (n) { g.name = n.slice(0, 20); commit(); } }
    if (i === 1 && await confirmBox(`删除「${g.name}」和里面的 ${g.vibes.length} 张图？`)) {
        for (const v of g.vibes) if (v.path) deleteImageFile(v.path);
        delete d.vibeGroups[id];
        if (d.vibeActive === id) d.vibeActive = null;
        commit();
    }
}

/** 加参考图：图片会上传到酒馆并马上编码；.naiv4vibe 文件直接读 */
async function addVibeFiles(gid, files) {
    const d = getData();
    const g = d.vibeGroups[gid];
    if (!g) return;
    for (const f of files) {
        try {
            if (/\.(naiv4vibe|json)$/i.test(f.name)) {
                const v = N.parseVibeFile(JSON.parse(await f.text()));
                let path = '';
                if (v.image) { const du = v.image.startsWith('data:') ? v.image : 'data:image/png;base64,' + v.image; path = (await uploadImage(await shrinkDataUrl(du, 512), `vibe_${M.uid('')}`)).path; }
                g.vibes.push({ id: M.uid('vb_'), name: v.name || f.name.replace(/\.\w+$/, ''), path: '', thumb: path ? '/' + path : '', strength: v.strength, info: v.info, encodings: v.encodings });
            } else {
                const du = await shrinkDataUrl(await fileToDataUrl(f), 1024, 0.92);
                const { path } = await uploadImage(du, `vibe_${M.uid('')}`);
                const v = { id: M.uid('vb_'), name: f.name.replace(/\.\w+$/, ''), path, strength: 0.6, info: 1, encodings: {} };
                if (N.vibeSupported() && N.isReady()) {
                    toastr.info(`正在编码「${v.name}」…`, '氛围', { timeOut: 1500 });
                    try { v.encodings[N.encKey()] = await N.encodeVibe(du.split(',')[1], 1); }
                    catch (e) { toastr.warning('先存下了，编码失败：' + e.message + '。生图时会再试。', '氛围'); }
                }
                g.vibes.push(v);
            }
            commit();
        } catch (e) { toastr.error(`${f.name}：${e.message}`, '加不进去'); }
    }
}

let vibeLoading = false;
async function queueVibeThumbs(groups) {
    if (vibeLoading) return;
    const ids = [...new Set(Object.values(groups).flatMap(g => (g.vibes || []).map(v => v.vibeDataId)))].filter(id => id && !vibeThumbCache.has(id));
    if (!ids.length) return;
    vibeLoading = true;
    let changed = false;
    for (const id of ids) {
        try {
            const j = await E.bridge().resolveVibeData(id);
            const u = j?.thumbnail || j?.image || '';
            vibeThumbCache.set(id, u ? (u.startsWith('data:') || u.startsWith('http') || u.startsWith('/') ? u : 'data:image/png;base64,' + u) : '');
            changed = true;
        } catch { vibeThumbCache.set(id, ''); }
    }
    vibeLoading = false;
    if (changed && ui.view === 'vibe') render();
}

// ═════════════════════ 大堂 ═════════════════════

const AUD = ['BL', 'BG', 'GB', 'GL'];
const KIND_NAME = { artist: '单个画师', group: '画师组', character: '角色', outfit: '服装' };
function viewLobby(d) {
    const lb = ui.lobby;
    if (!L.serverBase()) return `<section class="pc-card pc-pad"><h2 class="pc-h2">共享</h2>
      <p>还没填共享服务器地址。到设置里填上就能用。</p>
      <button class="pc-btn dark" data-act="nav" data-view="settings">去设置</button></section>`;
    const blocked = new Set(d.blockedTags || []);
    const view = d.options.lobbyView || 'grid';
    const items = lb.items.filter(p => (p.mine || !p.tags.some(t => blocked.has(t))) && (!lb.tag2 || p.tags.includes(lb.tag2)));
    const tags = lb.tags.map(t => t.tag).filter(t => t !== 'NSFW' && !AUD.includes(t));
    for (const t of blocked) if (!tags.includes(t)) tags.push(t);
    return `
    <div class="pc-row-between pc-mt-s"><h2 class="pc-h2" style="margin:0">共享</h2><button class="pc-btn dark" data-act="lobbyupload" aria-label="上传画师串">＋ 上传</button></div>
    <div class="pc-toprow">
      <label class="pc-search"><span class="pc-sr">搜索共享</span>${ICON.search}<input data-bind="lobby.q" data-enter="lobbysearch" value="${esc(lb.q)}" placeholder="搜画师名、标签"></label>
      <div class="pc-vt"><button class="${view === 'grid' ? 'on' : ''}" data-act="lobbyview" data-v="grid" aria-label="网格">${SYM.grid}</button><button class="${view === 'list' ? 'on' : ''}" data-act="lobbyview" data-v="list" aria-label="列表">${SYM.list}</button></div>
    </div>
    <div class="pc-chips">
      ${[['', '全部'], ['group', '画师组'], ['artist', '单个画师'], ['character', '角色'], ['outfit', '服装']].map(([k, t]) => `<button class="pc-pill ${!lb.mine && lb.kind === k ? 'on' : 'dashed'}" data-act="lobbykind" data-kind="${k}">${t}</button>`).join('')}
      <button class="pc-pill ${lb.mine ? 'on' : 'dashed'}" data-act="lobbymine">我分享的</button>
    </div>
    <div class="pc-chips">
      ${AUD.map(t => `<button class="pc-pill ${lb.tag === t ? 'on' : 'dashed'}" data-act="lobbyaud" data-tag="${t}">${t}</button>`).join('')}
      <button class="pc-pill nsfw ${d.options.lobbyShowNsfw ? 'on' : 'dashed'}" data-act="nsfwtoggle" title="只管共享里别人的图，你自己的例图一直显示">NSFW ${d.options.lobbyShowNsfw ? '开' : '关'}</button>
    </div>
    ${tags.length ? `<div class="pc-chips">${tags.slice(0, 24).map(t => `<button class="pc-pill ${blocked.has(t) ? 'blocked' : lb.tag2 === t ? 'on' : 'dashed'}" data-act="lobbytag2" data-tag="${esc(t)}" data-lp="ltag">${blocked.has(t) ? '⊘ ' : ''}${esc(t)}</button>`).join('')}</div>
    <div class="pc-tip">点标签 = 只看这类　长按 = 屏蔽，带这个标签的都不显示</div>` : ''}
    <div class="pc-sort"><button class="${lb.sort === 'new' ? 'on' : ''}" data-act="lobbysort" data-sort="new">最新</button><button class="${lb.sort === 'hot' ? 'on' : ''}" data-act="lobbysort" data-sort="hot">最多人保存</button><button data-act="lobbyrefresh">刷新</button></div>
    ${lb.error ? `<div class="pc-card pc-pad pc-mt">连不上共享服务器：${esc(lb.error)}</div>` : ''}
    ${lb.loading && !lb.items.length ? '<div class="pc-tip pc-mt">加载中…</div>' : ''}
    ${view === 'grid' ? `<div class="pc-grid2 pc-mt-s">${items.map(p => lobbyGridCard(p)).join('')}</div>` : `<div class="pc-list pc-mt">${items.map(p => lobbyCard(p)).join('')}</div>`}
    ${!lb.loading && !items.length ? '<div class="pc-empty pc-mt"><b>这里还没有东西</b><span>点右上角「＋ 上传」，填写画师串和署名就能发布。</span></div>' : ''}
    ${lb.items.length < lb.total ? '<button class="pc-btn pc-mt wide" data-act="lobbymore">加载更多</button>' : ''}
    <div style="height:24px"></div>`;
}

function lobbyGridCard(p) {
    const img = p.images[0];
    const banned = p.content?.artistString && M.bannedIn(getData(), p.content.artistString).length;
    return `<article class="pc-ticket ${p.copied ? 'saved' : ''} ${banned ? 'banned' : ''}" data-act="lobbyopen" data-id="${p.id}">${banned ? '<span class="pc-banbadge">含黑名单画师</span>' : ''}
      <div class="pc-ticket-img">${img ? `<img src="${esc(L.lobbyImgUrl(img.url))}" loading="lazy" alt="">` : '<span>无图</span>'}</div>
      <span class="pc-kind">${KIND_NAME[p.kind] || p.kind}</span>
      <button class="pc-use ${p.copied ? 'on dark' : ''}" data-act="lobbycopy" data-id="${p.id}" aria-label="保存">${p.copied ? SYM.check : SYM.down}</button>
      <div class="pc-ticket-text"><b>${esc(p.name)}</b><div class="pc-row-between pc-meta"><span>${esc(p.nickname)}</span><span>♡ ${p.likes} · ${p.copies} 存</span></div></div>
    </article>`;
}

/** 点卡片：看全部例图、画师串，保存 / 点赞 / 举报 */
function openLobbySheet(p) {
    DOC.querySelector('.pc-sheet-backdrop')?.remove();
    const back = DOC.createElement('div');
    back.className = 'pc-sheet-backdrop fresh'; setTimeout(() => back.classList.remove('fresh'), 400);
    const openedAt = Date.now();
    back.innerHTML = `<section class="pc-sheet" role="dialog">
      <div class="pc-sheet-grip" aria-hidden="true"></div>
      <div class="pc-row-between"><h3 class="pc-h3" style="margin:0">${esc(p.name)}</h3><span class="pc-dim small">${esc(p.nickname)} · ${KIND_NAME[p.kind] || p.kind}</span></div>
      ${p.content?.artistString ? `<div class="pc-dim small mono" style="word-break:break-all">${markStr(getData(), p.content.artistString)}</div>${banWarn(getData(), p.content.artistString)}` : ''}
      ${p.content?.negative ? `<div class="pc-dim small mono" style="word-break:break-all;margin-top:6px">负面：${esc(p.content.negative)}</div>` : ''}
      <div class="pc-hscroll pc-mt-s">${p.images.map(i => `<img class="pc-sheet-img" src="${esc(L.lobbyImgUrl(i.url))}" alt="" data-act="viewimg" data-src="${esc(L.lobbyImgUrl(i.url))}">`).join('')}</div>
      ${p.note ? `<p class="pc-quote small">${esc(p.note)}</p>` : ''}
      <div class="pc-chips wrap">${p.tags.map(t => `<span class="pc-tagchip ${t === 'NSFW' ? 'nsfw' : ''}">${esc(t)}</span>`).join('')}</div>
      <div class="pc-actions wrap">
        ${p.mine ? `${(p.kind === 'artist' || p.kind === 'group') ? `<button class="pc-btn" data-act="lobbyedit" data-id="${p.id}">编辑</button>` : ''}<button class="pc-btn danger" data-act="lobbydel" data-id="${p.id}">删除</button>` : `<button class="pc-btn" data-act="lobbyreport" data-id="${p.id}">举报</button>`}
        <button class="pc-btn" data-act="lobbylike" data-id="${p.id}">♡ ${p.likes}</button>
        <button class="pc-btn dark" data-act="lobbycopy" data-id="${p.id}">${p.copied ? '已保存' : '保存到我的' + (p.kind === 'character' || p.kind === 'outfit' ? '角色' : '智库')}</button>
      </div></section>`;
    pcMount(back);
    back.addEventListener('click', async ev => {
        if (ev.target === back) { if (Date.now() - openedAt > 400) back.remove(); return; }
        const act = ev.target.closest('[data-act]');
        if (act) { await onClick({ target: act, stopPropagation() {} }, true); if (act.dataset.act !== 'viewimg') back.remove(); }
    });
}

function toggleBlockTag(tag) {
    const d = getData();
    d.blockedTags ||= [];
    const was = d.blockedTags.includes(tag);
    d.blockedTags = was ? d.blockedTags.filter(t => t !== tag) : [...d.blockedTags, tag];
    if (!was && ui.lobby.tag2 === tag) ui.lobby.tag2 = '';
    commit();
    toastr.info(was ? `不再屏蔽「${tag}」` : `已屏蔽「${tag}」，带这个标签的都不显示`, '共享', { timeOut: 2000 });
}

function lobbyCard(p) {
    const img = p.images[0];
    return `<article class="pc-lobby-card">
      <div class="pc-lobby-img" ${img ? `data-act="viewimg" data-src="${esc(L.lobbyImgUrl(img.url))}"` : ''}>${img ? `<img src="${esc(L.lobbyImgUrl(img.url))}" loading="lazy" alt="">` : '<span>无图</span>'}${p.images.length > 1 ? `<em>+${p.images.length - 1}</em>` : ''}</div>
      <div class="pc-lobby-text">
        <div class="pc-row-between"><span class="pc-label">${esc(p.nickname)} · ${KIND_NAME[p.kind] || p.kind}</span>
          ${p.mine ? `<span style="display:inline-flex;gap:4px">${(p.kind === 'artist' || p.kind === 'group') ? `<button class="pc-icon-btn small" data-act="lobbyedit" data-id="${p.id}" aria-label="编辑我分享的" title="编辑">✎</button>` : ''}<button class="pc-icon-btn small" data-act="lobbydel" data-id="${p.id}" aria-label="删除我分享的">×</button></span>` : `<button class="pc-icon-btn small" data-act="lobbyreport" data-id="${p.id}" aria-label="举报">${ICON.flag}</button>`}</div>
        <b>${esc(p.name)}</b>
        <small>${esc(p.note || p.content?.artistString || '')}</small>
        <div class="pc-chips wrap tiny">${p.tags.map(t => `<span class="pc-tagchip ${t === 'NSFW' ? 'nsfw' : ''}">${esc(t)}</span>`).join('')}</div>
        <div class="pc-row-between">
          <button class="pc-linkish ${p.liked ? 'strong' : ''}" data-act="lobbylike" data-id="${p.id}">♡ ${p.likes}</button>
          <span class="pc-label">${p.copies} 人保存</span>
          <button class="pc-use static ${p.copied ? 'on dark' : ''}" data-act="lobbycopy" data-id="${p.id}" aria-label="保存">${p.copied ? SYM.check : SYM.down}</button>
        </div>
      </div>
    </article>`;
}

async function loadLobby({ more = false } = {}) {
    const lb = ui.lobby;
    if (!L.serverBase()) return;
    lb.loading = true; lb.error = '';
    if (!more) render();
    try {
        const [res, tags] = await Promise.all([
            L.listPosts({ sort: lb.sort, tag: lb.tag, kind: lb.kind || '', q: lb.q, nsfw: getData().options.lobbyShowNsfw, mine: lb.mine, offset: more ? lb.items.length : 0 }),
            more ? Promise.resolve(null) : L.listTags().catch(() => null),
        ]);
        lb.items = more ? [...lb.items, ...res.items] : res.items;
        lb.total = res.total;
        if (tags) lb.tags = tags.tags;
    } catch (e) {
        lb.error = e.message;
    }
    lb.loading = false;
    if (ui.view === 'lobby') render();
}

// ═════════════════════ 设置 ═════════════════════

/** 翻译 / AI 接口快速切换的一排 */
function apiChips(small = false) {
    const cur = T.activeApiId();
    return `<div class="pc-chips wrap">${[{ id: 'st', name: '酒馆当前的' }, ...T.apiProfiles()].map(p => `<button class="pc-pill ${small ? 'tiny' : ''} ${p.id === cur ? 'on' : 'dashed'}" data-act="apiuse" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join('')}
      <button class="pc-pill ${small ? 'tiny' : ''} dashed" data-act="apinew">＋</button></div>`;
}

function setFold(key, title, status, body, open = false) {
    const isOpen = ui.setOpen[key] ?? open;
    return `<details class="pc-fold" data-sfold="${key}" ${isOpen ? 'open' : ''}><summary><b>${esc(title)}</b><i>${status}</i></summary><div class="pc-fold-in">${body}</div></details>`;
}

function viewSettings(d) {
    const sw = (key, text, small = '') => `<label class="pc-switch"><input type="checkbox" data-opt="${key}" ${d.options[key] ? 'checked' : ''}><span></span>${esc(text)}${small ? `<small>${esc(small)}</small>` : ''}</label>`;
    const n = settingsST();
    const modeBtn = (v, t) => `<button class="${n.naiMode === v ? 'on' : ''}" data-act="naimode" data-mode="${v}">${t}</button>`;
    const naiStatus = ui.naiTest ? `${ui.naiTest.warn ? '!' : ui.naiTest.ok ? '✓' : '✗'} ${esc(ui.naiTest.text)}` : N.isReady() ? '已填好' : '<span class="pc-warn-text">还没填 key</span>';
    const nai = setFold('nai', 'NovelAI', naiStatus, `
      <div class="pc-seg three">${modeBtn('key', '填我的 key')}${modeBtn('tavern', '用酒馆里的')}${modeBtn('site', '第三方站点')}</div>
      ${n.naiMode === 'key' ? `
      <label class="pc-field"><span>NovelAI key</span>
        <div class="pc-keyrow"><input data-st="naiKey" type="${ui.showKey ? 'text' : 'password'}" value="${esc(n.naiKey)}" placeholder="pst-…" autocomplete="off"><button class="pc-pill dashed" data-act="togglekey">${ui.showKey ? '藏起来' : '显示'}</button></div></label>
      <div class="pc-hint">在 NovelAI 网页：左上角菜单 → Account Settings → Get Persistent API Token，复制过来。</div>` : ''}
      ${n.naiMode === 'tavern' ? '<div class="pc-hint">用酒馆「API 连接」里 NovelAI 那一栏填好的 key。走这条路时不能分角色、不能用氛围和角色参考、不能局部重绘。</div>' : ''}
      ${n.naiMode === 'site' ? `
      <label class="pc-field"><span>站点地址</span><input data-st="naiSite" value="${esc(n.naiSite)}" placeholder="https://…"></label>
      <label class="pc-field"><span>站点给的 key</span><input data-st="naiSiteKey" type="password" value="${esc(n.naiSiteKey)}"></label>` : ''}
      <div class="pc-row-between pc-mt-s"><button class="pc-btn dark" data-act="naitest">测试</button><span class="${ui.naiTest?.ok && !ui.naiTest?.warn ? '' : 'pc-warn-text'}">${ui.naiTest ? (ui.naiTest.warn ? '! ' : ui.naiTest.ok ? '✓ ' : '✗ ') + esc(ui.naiTest.text) : ''}</span></div>
      <label class="pc-field"><span>模型</span><select data-st="novelaimode">${N.MODELS.map(([v, t]) => `<option value="${v}" ${v === n.novelaimode ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <details class="pc-details"><summary>更多生图参数</summary>${paramFields(n, { withSize: true })}
        <label class="pc-switch"><input type="checkbox" data-st-check="addFurryDataset" ${String(n.addFurryDataset) === 'true' ? 'checked' : ''}><span></span>兽人数据集（fur dataset）</label></details>`, !N.isReady());

    const cur = T.activeApiId();
    const prof = T.apiProfiles().find(x => x.id === cur);
    const ai = setFold('ai', '翻译和 AI', esc(T.currentApi().from) + (T.currentApi().model ? ' · ' + esc(T.currentApi().model) : ''), `
      <div class="pc-dim small">翻译、补全细节、读角色外貌、聊天生图都用这个。点一下就切换，可以存好几个。</div>
      ${apiChips()}
      ${prof ? `
      <label class="pc-field"><span>名字</span><input data-api="name" value="${esc(prof.name)}"></label>
      <label class="pc-field"><span>API 地址（要带 /v1 这类后缀）</span><input data-api="url" value="${esc(prof.url)}" placeholder="https://api.xxx.com/v1"></label>
      <label class="pc-field"><span>API Key</span><input data-api="key" type="password" value="${esc(prof.key)}"></label>
      <label class="pc-field"><span>模型</span>
        ${ui.transModels?.length ? `<select data-api="model">${ui.transModels.map(m => `<option ${m === prof.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`
            : `<input data-api="model" value="${esc(prof.model)}" placeholder="先点「拉取模型」，或者直接填">`}</label>
      <label class="pc-switch"><input type="checkbox" data-api-check="bypass" ${prof.bypass ? 'checked' : ''}><span></span>不通过酒馆转发<small>一般不用开。只有 API 支持浏览器直接访问时才开。</small></label>
      <div class="pc-actions wrap"><button class="pc-btn" data-act="transmodels">拉取模型</button><button class="pc-btn" data-act="transtest">测试</button><button class="pc-linkdanger" data-act="apidel">删掉这个</button></div>`
        : `<div class="pc-actions wrap"><button class="pc-btn" data-act="transtest">测试</button></div>`}`);

    const marker=__mod_marker.settings();
    const chat = setFold('chat', '文生图标记', marker.auto ? '识别标记后自动生成' : '手动识别标记', `
      <div class="pc-hint" style="margin-top:0">用开始与结束标记包住提示词，例如 <code>${esc(marker.start)}1boy, solo, sunset${esc(marker.end)}</code>。只生成标记里的画面，图片放在原位置；没有标记的回复不生图。</div>
      <label class="pc-field"><span>开始标记（前缀）</span><input data-optstr="imageStartTag" value="${esc(marker.start)}" placeholder="image###"></label>
      <label class="pc-field"><span>结束标记</span><input data-optstr="imageEndTag" value="${esc(marker.end)}" placeholder="###"></label>
      <div class="pc-hint">已内置「智库 · 生图标记不发送」正则：过滤发送给聊天模型的生图标记，不影响生图读取。修改标记时自动同步。</div>
      <label class="pc-field"><span>标记生图额外负面词</span><input data-optstr="chatNegative" value="${esc(d.options.chatNegative || '')}"></label>
      <div class="pc-rw-box">
        <div class="pc-row-between"><b>正文角色权重（NAI 4.5）</b><span class="pc-dim small" data-rw-val>${formatChatRoleScale(d.options.chatRoleWeight)} ×</span></div>
        <div class="pc-rw-row">
          <input type="range" min="0.5" max="2" step="0.05" value="${parseChatRoleScale(d.options.chatRoleWeight)}" data-rw-range aria-label="正文角色权重滑条">
          <input type="number" class="pc-rw-num" min="0.5" max="2" step="0.05" value="${formatChatRoleScale(d.options.chatRoleWeight)}" data-rw-num aria-label="正文角色权重数值">
          <button type="button" class="pc-pill dashed tiny" data-act="rwreset">重置 1.0</button>
        </div>
        <div class="pc-dim small" style="margin-top:4px">仅对 NAI 4.5（非酒馆通道）生效；自动缩放角色库外貌与固定衣服权重（跳过 1girl/1boy/solo 等人数词），支持 0.50～2.00 两位小数直输。</div>
      </div>`);

    const entry = setFold('entry', '入口', ['魔棒', d.options.showStub ? '小票根' : '', d.options.showChip ? '输入框上方' : ''].filter(Boolean).join(' · '), `
      ${sw('showStub', '界面上显示小票根', '点一下切换画师串，长按打开画师库，可以上下拖动')}
      ${sw('showChip', '聊天输入框上方显示当前画师串')}
      <div class="pc-hint">魔棒菜单里一直有「画师库」。</div>`);

    const thState = resolveThemeClasses(d.options, false);
    const modeNames = { auto: '跟随酒馆', day: '始终浅色', night: '始终深色' };
    const theme = setFold('theme', '外观配色', `${modeNames[thState.mode]} · ${ZHIKU_DAY_THEMES[thState.dayTheme].name} / ${ZHIKU_NIGHT_THEMES[thState.nightTheme].name}`, `
      <div class="pc-label" style="margin-top:0">明暗模式</div>
      <div class="pc-seg three">${[['auto', '跟随酒馆'], ['day', '始终浅色'], ['night', '始终深色']].map(([k, t]) => `<button type="button" class="${thState.mode === k ? 'on' : ''}" data-act="setnightmode" data-v="${k}">${t}</button>`).join('')}</div>
      <div class="pc-label">浅色配色</div>
      <div class="pc-theme-grid">${Object.values(ZHIKU_DAY_THEMES).map(t => `<button type="button" class="pc-theme-btn ${thState.dayTheme === t.id ? 'on' : ''}" data-act="setdaytheme" data-v="${t.id}"><span class="pc-theme-dot" style="background:${t.swatchBg};box-shadow:inset 0 0 0 4px ${t.swatchAccent}"></span><span>${esc(t.name)}</span></button>`).join('')}</div>
      <div class="pc-label">深色配色</div>
      <div class="pc-theme-grid">${Object.values(ZHIKU_NIGHT_THEMES).map(t => `<button type="button" class="pc-theme-btn ${thState.nightTheme === t.id ? 'on' : ''}" data-act="setnighttheme" data-v="${t.id}"><span class="pc-theme-dot" style="background:${t.paper};box-shadow:inset 0 0 0 4px ${t.gold}"></span><span>${esc(t.name)}</span></button>`).join('')}</div>
      <div class="pc-hint">切换立即生效；选「跟随酒馆」时会自动检测当前酒馆主题明暗并实时同步。</div>`);

    const share = setFold('share', '共享', L.serverBase() ? `${esc(d.lobby.nickname || '没起昵称')} · 屏蔽 ${(d.blockedTags || []).length} 个标签` : '没填服务器', `
      <label class="pc-field"><span>服务器地址</span><input data-lobby="server" value="${esc(d.lobby.server)}" placeholder="https://你的域名"></label>
      <label class="pc-field"><span>分享署名</span><input data-lobby="nickname" maxlength="24" value="${esc(d.lobby.nickname)}"></label>
      <label class="pc-field"><span>邀请码（服务器要求时才填）</span><input data-lobby="invite" value="${esc(d.lobby.invite)}"></label>
      <div class="pc-actions wrap"><button class="pc-btn" data-act="lobbytest">测试连接</button></div>
      ${label('屏蔽的标签')}
      <div class="pc-chips wrap">${(d.blockedTags || []).map(t => `<button class="pc-pill blocked" data-act="unblock" data-tag="${esc(t)}">⊘ ${esc(t)}</button>`).join('') || '<span class="pc-dim small">没有。在共享页长按标签就能屏蔽。</span>'}${(d.blockedTags || []).length ? '<button class="pc-pill dashed" data-act="unblockall">全部取消</button>' : ''}</div>`);

    const bl = Object.entries(d.blacklist || {});
    const ban = setFold('ban', '画师黑名单', bl.length ? `${bl.length} 位` : '没有', `
      <div class="pc-dim small">拉黑的画师会在画师串里标红，批量生成例图时自动跳过。</div>
      ${bl.map(([k, b]) => `<div class="pc-banrow"><b class="mono">${esc(b.tag.replace(/^artist:/, ''))}</b><button class="pc-banrow-note" data-act="banedit" data-key="${esc(k)}">${esc(b.note) || '加备注'}</button><button class="pc-x" data-act="unban" data-tag="${esc(b.tag)}" aria-label="取消拉黑">×</button></div>`).join('')}
      <button class="pc-pill dashed tiny pc-mt-s" data-act="banadd">＋ 拉黑画师</button>`);

    const data = setFold('data', '数据', '导出 · 导入' + (zSettings() ? ' · 从智绘姬搬' : ''), `
      <div class="pc-hint" style="margin-top:0">画师库存在酒馆的 user/files/piaoce_data.json，例图在 user/images/piaoce/，换设备也在。</div>
      <div class="pc-actions wrap">
        ${zSettings() ? '<button class="pc-btn" data-act="importfixed">从智绘姬搬过来</button>' : ''}
        <button class="pc-btn" data-act="diagstorage">检查画师库存档</button><button class="pc-btn" data-act="exportdata">导出</button>
        <label class="pc-btn">导入<input type="file" accept=".json,application/json" data-importdata hidden></label>
      </div>`);

    const about = setFold('about', '关于', '智库 v' + (globalThis.__PC_VERSION || ''), `
      <style>.pc-about-card{text-align:center;padding:22px 10px 10px;border-radius:16px;background:radial-gradient(circle at 50% 0,rgba(201,138,62,.22),transparent 70%)}.pc-about-name{font-family:var(--pc-font-name);font-size:34px;font-weight:800;letter-spacing:.3em;padding-left:.3em;color:var(--pc-ink)}.pc-about-card .pc-subtitle{font-size:13px;margin-top:4px}.pc-about-ver{display:block;margin-top:12px;font:11px var(--pc-font-label);letter-spacing:.25em;color:var(--pc-ink-soft);text-transform:uppercase}.pc-about-card .pc-actions{justify-content:center;margin-top:14px}.pc-about-note{text-align:center;font-size:12px;color:var(--pc-ink-soft);margin-top:12px;line-height:1.7}</style>
      <div class="pc-about-card"><div class="pc-about-name">智库</div><div class="pc-subtitle">二改自从前佬的智绘姬 · 角色外观库版</div>
        <span class="pc-about-ver">v${esc(globalThis.__PC_VERSION || '')} · if love</span>
        <div class="pc-actions wrap"><button type="button" class="pc-btn dark" data-act="updatezhiku" ${ui.updating ? 'disabled' : ''}>${ui.updating ? '正在检查更新…' : '一键检查更新'}</button><a class="pc-btn" href="https://github.com/x007006wjm/zhiku-charlib" target="_blank" rel="noopener">GitHub 仓库</a><a class="pc-btn" href="https://github.com/damoshen123/st-chatu8" target="_blank" rel="noopener">智绘姬原仓库</a></div></div>
      <div class="pc-about-note">看图提取需要能识图的模型 · 原脚本 AFPL v9，署名保留</div>`);

    return `<div class="pc-set-head"><h2 class="pc-pagetitle">设置</h2><button type="button" class="pc-pill dashed tiny" data-act="updatezhiku" ${ui.updating ? 'disabled' : ''}>${ui.updating ? '更新中…' : '↻ 更新智库 · v' + esc(globalThis.__PC_VERSION || '')}</button></div><div class="pc-marker-primary" style="padding:16px;margin-bottom:16px;border-radius:14px;background:var(--SmartThemeBlurTintColor,rgba(128,128,128,.12))">${sw('markerAuto', '开启标记自动生图', '默认开启 · 回复出现完整生图标记时自动生成，提示词默认折叠')}${sw('markerCharExpand', '标记里展开 $角色名$', '把 $名字$ 换成该角色的固定外貌（外貌 tag + 固定衣服）')}${sw('charAutoBlocks', '从回复自动建档 / 记录外貌变化', '解析回复里的 &lt;人物&gt; / &lt;外貌变化&gt;，按楼层生效')}${sw('charBlockToast', '建档时提示', '每楼最多一条小提示')}${sw('markerResultExpand', '生成后自动展开图片', '默认开启 · 新生成的图片直接展开；历史图片仍然收起，点标题即可展开 / 收起')}${sw('markerStream', '流式预生成', '默认开启 · 回复还在流、标记一写完整就先发生图请求，正文写完时图片往往已经好了')}</div>${chat}${nai}${ai}${theme}${entry}${share}${ban}${data}${about}<div style="height:24px"></div>`;
}

function viewChatLib() {
    const d = getData();
    const merged = C.mergedChatEntries();
    const locked = C.chatLockedNames();
    const srcTag = (sources, key) => sources[key] === 'global' ? '（来自全局）' : sources[key] === 'union' ? '（合并）' : '';
    const rows = merged.map(({ entry, sources }) => `<div class="pc-who">
      <div class="pc-grow"><b>${esc(entry.name)}</b><small>${entry.source === 'ai' ? 'AI 建档' : '手动'} · ${esc(C.tagText(entry.appearance)) || '（没有外貌）'}${entry.outfitMode === 'fixed' ? ` · 固定衣服${srcTag(sources, 'outfit')}` : ''}${entry.nl ? ` · 描述${srcTag(sources, 'nl')}` : ''}${sources.aliases === 'union' ? ' · 别名（合并）' : ''}</small></div>
      <div class="pc-chips wrap">
        <button class="pc-pill dashed tiny" data-act="chatlibedit" data-name="${esc(entry.name)}">编辑</button>
        <button class="pc-pill dashed tiny" data-act="chatlibhist" data-name="${esc(entry.name)}">历史</button>
        <button class="pc-pill dashed tiny" data-act="chatlibpromote" data-name="${esc(entry.name)}">提升为全局</button>
        <button class="pc-pill dashed tiny danger" data-act="chatlibdel" data-name="${esc(entry.name)}">删除</button>
      </div></div>`).join('');
    const lockedRows = Object.values(d.characters || {}).filter(c => locked.has(c.name)).map(c => `<div class="pc-who">
      <div class="pc-grow"><b>${esc(c.name)}</b><small>全局库 · 固定，不可改${c.nl ? ' · 有描述' : ''}</small></div>
      <button class="pc-pill dashed tiny" data-act="chatlibcopy" data-key="${esc(c.key || '')}">复制到本聊天</button></div>`).join('');
    return `<div class="pc-dhead"><button class="pc-round" data-act="nav" data-view="cast" aria-label="返回">‹</button><div class="pc-grow"><h2 class="pc-dtitle">本聊天角色</h2><div class="pc-tip" style="margin:0">按楼层重放：改档只影响它之后的楼层；空字段回落到同名全局角色。</div></div></div>
    <section class="pc-card pc-pad pc-mt"><div class="pc-row-between"><b>本聊天档案</b><button class="pc-pill dashed tiny" data-act="chatlibnew">＋ 新建</button></div>
    ${rows || '<div class="pc-dim small">还没有本聊天角色。AI 回复里写 &lt;人物&gt; 就会自动建档。</div>'}</section>
    <section class="pc-card pc-pad pc-mt"><b>全局角色（固定）</b><div class="pc-dim small">AI 不会改全局角色；想要它在本聊天可改，就复制一份到本聊天。</div>${lockedRows || '<div class="pc-dim small">没有全局角色</div>'}</section>
    <div style="height:24px"></div>`;
}

function viewChatHist() {
    const entry = C.chatLatest().find(e => e.name === ui.chatHistName) || C.chatBaseEntries().find(e => e.name === ui.chatHistName);
    const history = entry?.history || [];
    const FIELD = { new: '建档', appearance: '外貌', outfit: '服装', nl: '描述', manual: '手动' };
    const rows = history.map((h, i) => `<div class="pc-who">
      <div class="pc-grow"><b>${h.floor >= 0 ? `第 ${h.floor + 1} 楼` : '手动'} · ${esc(h.reason || '变化')} · ${FIELD[h.field] || esc(h.field)}</b><small>${esc(h.from || '（无）')} → ${esc(h.to || '（无）')}</small></div>
      <button class="pc-pill dashed tiny" data-act="chatlibrollback" data-name="${esc(entry.name)}" data-index="${i}">回到这里</button></div>`).join('');
    return `<div class="pc-dhead"><button class="pc-round" data-act="nav" data-view="chatlib" aria-label="返回">‹</button><div class="pc-grow"><h2 class="pc-dtitle">${esc(ui.chatHistName || '')} · 档案历史</h2></div></div>
    <section class="pc-card pc-pad pc-mt">${rows || '<div class="pc-dim small">还没有记录。</div>'}</section>
    <div class="pc-hint">「回到这里」会把当时的字段写成手动值（手动值优先，AI 之后的改动仍会记在历史里）。</div>`;
}

const VIEWS = { cast: viewCast, chatlib: viewChatLib, charhist: viewChatHist, charedit: viewCharEdit, outfit: viewOutfit, studio: viewStudio, comic: viewComic, book: viewBook, artist: viewArtist, group: viewGroup, batch: viewBatch, vibe: viewVibe, lobby: viewLobby, settings: viewSettings };

// ═════════════════════ 事件 ═════════════════════

/** 手机上轻轻震一下（iPhone 不支持就算了） */
function buzz() { try { DOC.defaultView?.navigator?.vibrate?.(8); } catch { /* 不支持 */ } }

// 长按
const lp = { timer: 0, fired: 0, x: 0, y: 0 };
function onPointerDown(ev) {
    const t = ev.target.closest?.('[data-lp]');
    if (!t || (ui.selecting && t.dataset.lp === 'ticket')) return;
    lp.x = ev.clientX; lp.y = ev.clientY;
    clearTimeout(lp.timer);
    lp.timer = setTimeout(() => {
        lp.fired = Date.now();
        if (t.dataset.lp === 'ticket') openTicketSheet(refFrom(t));
        else if (t.dataset.lp === 'col') tagMenu(t.dataset.col);
        else if (t.dataset.lp === 'ltag') toggleBlockTag(t.dataset.tag);
        else if (t.dataset.lp === 'vibe') vibeMenu(t.dataset.id);
        else if (t.dataset.lp === 'crgroup') crMenu(t.dataset.id);
    }, 520);
}
function cancelLongPress(ev) {
    if (ev.type === 'pointermove' && Math.hypot(ev.clientX - lp.x, ev.clientY - lp.y) < 10) return;
    clearTimeout(lp.timer);
}
function refFrom(el) { return { type: el.dataset.type, id: el.dataset.id }; }

async function onClick(ev, outside = false) {
    if (lp.fired && Date.now() - lp.fired < 600) { lp.fired = 0; ev.preventDefault?.(); return; }
    const el = ev.target.closest('[data-act]');
    if (!el || (!outside && !root.contains(el))) return;
    const act = el.dataset.act;
    buzz();
    const d = getData();
    try {
        if (await charAction(act, el)) return;
        switch (act) {
            case 'close': closeWindow(); break;
            case 'nav':
                ui.view = el.dataset.view; render();
                if (ui.view === 'lobby') loadLobby();
                root.querySelector('.pc-body')?.scrollTo(0, 0);
                break;
            case 'back': ui.view = ui.backTo || 'book'; render(); break;
            case 'booktab': ui.bookTab = el.dataset.tab; ui.picked.clear(); ui.bookShow = 40; render(); break;
            case 'bookfilter': ui.bookFilter = el.dataset.f; ui.bookShow = 40; render(); break;
            case 'bookmore': ui.bookShow = Math.max(40, Number(ui.bookShow) || 40) + 40; render(); break;
            case 'selempty': { bookList(d).forEach(r => { if (!(itemOf(d, r)?.images || []).length) ui.picked.add(r.id); }); render(); break; }
            case 'open': {
                ev.stopPropagation();
                const r = refFrom(el);
                if (ui.view === 'book' && (d.options.detailMode || 'sheet') === 'sheet') { openTicketSheet(r); break; }
                ui.backTo = ['artist', 'group'].includes(ui.view) ? 'book' : ui.view;
                ui.view = r.type; ui.detailId = r.id; render();
                root.querySelector('.pc-body')?.scrollTo(0, 0);
                break;
            }
            case 'switcher': openSwitcher(); break;
            case 'pickartist': openSwitcher({ onPick: ref => { applyArtistToStudio(ref); render(); } }); break;
            case 'studiosize': { const [w, h] = el.dataset.size.split('x'); const n = N.settings(); n.novelai_width = w; n.novelai_height = h; N.save(); render(); break; }
            case 'insertai': case 'replaceai': {
                const st = ui.studio;
                const add = st.promptEn.trim();
                if (!add) break;
                if (el.dataset.act === 'insertai') st.pos = M.mergeTags(st.pos, add);
                else {
                    const artists = M.tokenize(st.pos).filter(t => t.isArtist).map(t => Math.abs(t.weight - 1) < 0.001 ? t.text : `${M.fmtWeight(t.weight)}::${t.text}::`);
                    st.pos = M.mergeTags(artists.join(', '), st.lastExtra, add);
                }
                saveStudio(); render();
                toastr.success('已放进正面提示词', '生成图片');
                break;
            }
            case 'naimode': { const n = N.settings(); n.naiMode = el.dataset.mode; N.save(); ui.naiTest = null; render(); break; }
            case 'togglekey': ui.showKey = !ui.showKey; render(); break;
            case 'naitest': {
                el.disabled = true; el.textContent = '测试中…';
                N.save();
                ui.naiTest = await N.testConnection();
                render();
                break;
            }
            case 'refreshquota': void refreshQuota(true); break;
            case 'opencomicbook': openComicBook(); break;
            case 'updatezhiku': {
                if (ui.updating) break;
                if (typeof pcManualUpdate !== 'function') {
                    toastr.info('当前环境不支持插件内自动更新，请在酒馆「扩展 → 管理扩展」中更新。', '智库', { timeOut: 4000 });
                    break;
                }
                ui.updating = true; render();
                try {
                    const res = await pcManualUpdate();
                    const updated = typeof res === 'boolean' ? res : !!res?.updated;
                    const ver = typeof res === 'object' && res?.version ? `（v${res.version}）` : '';
                    if (updated) {
                        toastr.success(`智库已更新${ver}，刷新页面后生效`, '智库', { timeOut: 5000 });
                        if (await confirmBox(`智库已更新到最新版${ver}，现在刷新酒馆页面生效吗？`, { ok: '立即刷新', cancel: '稍后再刷' })) {
                            P.location?.reload?.();
                        }
                    } else {
                        toastr.info(`当前已是最新版本（v${globalThis.__PC_VERSION || ''}）`, '智库', { timeOut: 2500 });
                    }
                } catch (e) {
                    toastr.error(e?.message || String(e), '检查更新失败', { timeOut: 6000 });
                } finally {
                    ui.updating = false; render();
                }
                break;
            }
            case 'rwreset': {
                d.options.chatRoleWeight = 1;
                commit({ immediate: true });
                render();
                break;
            }
            case 'setnightmode': { d.options.nightMode = el.dataset.v; commit({ immediate: true }); render(); break; }
            case 'setdaytheme': { d.options.dayTheme = el.dataset.v; commit({ immediate: true }); render(); break; }
            case 'setnighttheme': { d.options.nightTheme = el.dataset.v; commit({ immediate: true }); render(); break; }
            case 'comicopt': {
                const co = d.options.comic ||= {};
                co[el.dataset.k] = el.dataset.k === 'monochrome' ? el.dataset.v === '1' : el.dataset.v;
                commit(); render();
                break;
            }
            case 'tparamnow': case 'tparamclear': {
                const [t, id] = String(el.dataset.tp || '').split(':'), it = (t === 'group' ? d.groups : d.artists)[id];
                if (!it) break;
                if (act === 'tparamclear') {
                    for (const k of [...TICKET_PARAM_KEYS, 'model']) delete it[k];
                    commit(); toastr.info('已清空，这串出图跟设置走', '智库', { timeOut: 2000 });
                    break;
                }
                const s = N.settings();
                const put = (k, val) => { if (val != null && String(val).trim() !== '') it[k] = String(val); };
                if (s.novelaimode && N.MODELS.some(m => m[0] === s.novelaimode)) it.model = s.novelaimode;
                if (N.SAMPLERS.some(m => m[0] === s.novelai_sampler)) put('sampler', s.novelai_sampler);
                if (N.SCHEDULES.some(m => m[0] === s.Schedule)) put('schedule', s.Schedule);
                put('steps', s.novelai_steps); put('cfg', s.nai3Scale); if (s.cfg_rescale != null) put('rescale', s.cfg_rescale);
                commit(); toastr.success('已填入当前设置，可以继续微调', '智库', { timeOut: 2000 });
                break;
            }
            case 'clearresult': ui.studio.result = null; ui.studio.sent = null; render(); break;
            case 'histuse': {
                const h = pcHist.all().find(x => x.id === el.dataset.id);
                if (!h) break;
                if (h.prompt) ui.studio.pos = h.prompt;
                if (h.negative) ui.studio.neg = h.negative;
                saveStudio(); render();
                toastr.success('已填入生图页提示词', '历史生图', { timeOut: 1800 });
                break;
            }
            case 'histdel': {
                await pcHist.remove(el.dataset.id);
                render();
                break;
            }
            case 'histclear': {
                if (!(await confirmBox(`清空全部 ${pcHist.count()} 条本地历史生图记录？`, { ok: '清空', cancel: '算了' }))) break;
                await pcHist.clear();
                render();
                toastr.info('已清空历史生图', '智库', { timeOut: 1800 });
                break;
            }
            case 'ucp-saveas': {
                const ns = N.settings();
                const cur = findUcpPreset(ns.UCP_presets, ns.UCP_novelai);
                const text = cur ? cur.text : resolveUcpText(ns, E.extras(ns).ucp);
                if (!String(text || '').trim()) { toastr.warning('当前负面固定词是空的', '智库'); break; }
                const defName = cur ? cur.name + ' 副本' : `负面预设 ${normalizeUcpPresets(ns.UCP_presets).length + 1}`;
                const name = await promptText('给这个负面固定词预设起个名字', defName);
                if (name == null) break;
                const created = createUcpPreset(ns.UCP_presets, { name, text });
                ns.UCP_presets = created.presets;
                ns.UCP_novelai = created.value;
                N.save(); render();
                toastr.success(`已保存负面预设「${created.preset.name}」`, '智库');
                break;
            }
            case 'ucp-rename': {
                const ns = N.settings();
                const cur = findUcpPreset(ns.UCP_presets, ns.UCP_novelai);
                if (!cur) break;
                const name = await promptText('修改负面预设名称', cur.name);
                if (name == null || !name.trim()) break;
                ns.UCP_presets = renameUcpPreset(ns.UCP_presets, cur.id, name);
                N.save(); render();
                toastr.success('已改名', '智库');
                break;
            }
            case 'ucp-del': {
                const ns = N.settings();
                const cur = findUcpPreset(ns.UCP_presets, ns.UCP_novelai);
                if (!cur) break;
                if (!await confirmBox(`删掉负面预设「${cur.name}」？（内容会保留到「自定义」里）`, { ok: '删除' })) break;
                ns.UCP_custom = cur.text;
                ns.UCP_presets = deleteUcpPreset(ns.UCP_presets, cur.id);
                ns.UCP_novelai = 'custom';
                N.save(); render();
                toastr.success('已删除预设，内容已保留在自定义中', '智库');
                break;
            }
            case 'strtoggle': ui.strOpen[el.dataset.key] = !ui.strOpen[el.dataset.key]; render(); break;
            case 'addprefix': {
                const names = el.dataset.name ? [el.dataset.name] : guessBareArtists(d, ui.studio.pos);
                ui.studio.pos = addArtistPrefix(ui.studio.pos, names);
                saveStudio(); render();
                break;
            }
            case 'saveartist': {
                const name = await promptText('给这串起个名字（正面、负面一起存进画师库）', '');
                if (name == null) break;
                const ref = M.createFromString(d, { name, text: ui.studio.pos, neg: ui.studio.neg });
                if (!ref) { toastr.warning('正面提示词是空的', '智库'); break; }
                E.setActive(ref);
                commit();
                toastr.success('已存进画师库', '智库');
                break;
            }
            case 'unticket': E.setActive(null); break;
            case 'use': {
                const r = refFrom(el);
                if (M.sameRef(r, d.active)) { toastr.info('正在用这个', '智库', { timeOut: 1500 }); break; }
                ui.stamp = true;
                E.setActive(r);
                toastr.success(`已切换到：${M.ticketName(d, r)}`, '智库', { timeOut: 1800 });
                break;
            }
            case 'register': openRegister(); break;
            case 'newcol': {
                const name = await promptText('新标签叫什么？', '');
                if (!name) break;
                const id = M.uid('c_');
                d.collections[id] = { id, name: name.slice(0, 20), createdAt: Date.now() };
                if (el.dataset.type) { const it = itemOf(d, refFrom(el)); it.collections ||= []; it.collections.push(id); }
                commit();
                break;
            }
            case 'togglecol': {
                const g = itemOf(d, refFrom(el));
                const c = el.dataset.col;
                g.collections ||= [];
                g.collections = g.collections.includes(c) ? g.collections.filter(x => x !== c) : [...g.collections, c];
                commit();
                break;
            }
            case 'fav': { const g = itemOf(d, refFrom(el)); g.fav = !g.fav; commit(); break; }
            case 'bookview': d.options.bookView = el.dataset.v; commit(); break;
            case 'tosheet': { const r = refFrom(el); d.options.detailMode = 'sheet'; commit({ silent: true }); ui.view = 'book'; render(); openTicketSheet(r); break; }
            case 'weight': {
                const g = d.groups[el.dataset.id];
                const m = g.members[Number(el.dataset.i)];
                m.weight = Math.max(0.05, Math.round((Number(m.weight) + Number(el.dataset.d)) * 100) / 100);
                commit();
                break;
            }
            case 'rmmember': {
                const g = d.groups[el.dataset.id];
                g.members.splice(Number(el.dataset.i), 1);
                commit();
                break;
            }
            case 'addmember': {
                const g = d.groups[el.dataset.id];
                const text = await promptText('加哪几位画师？（一行一位或逗号隔开，可以带权重）', '', true);
                if (!text) break;
                for (const m of M.parseArtistList(text)) {
                    const a = M.ensureArtist(d, m.tag);
                    if (!g.members.some(x => x.artistId === a.id)) g.members.push({ artistId: a.id, weight: m.weight });
                }
                commit();
                break;
            }
            case 'editstring': {
                const g = d.groups[el.dataset.id];
                const text = await promptText('整串改写（画师 + 跟在后面的词）', M.ticketString(d, { type: 'group', id: g.id }), true);
                if (text == null) break;
                const p = M.parseArtistString(text);
                g.members = p.members.map(m => ({ artistId: M.ensureArtist(d, m.tag).id, weight: m.weight }));
                g.extra = p.extra;
                g.raw = text.trim();
                commit();
                break;
            }
            case 'copytext':
                await P.navigator.clipboard.writeText(el.dataset.text || '');
                toastr.success('已复制', '', { timeOut: 1200 });
                break;
            case 'pickrating': (el.dataset.scope === 'batch' ? ui.batch : ui.sample).rating = el.dataset.v; render(); break;
            case 'pickshot': (el.dataset.scope === 'batch' ? ui.batch : ui.sample).shot = el.dataset.v; render(); break;
            case 'sample': { const r = refFrom(el); if (!ui.busyRefs.has(r.id)) openSamplePicker(r, render); break; }
            case 'samplemembers': {
                const g = d.groups[el.dataset.id];
                ui.batch.text = g.members.map(m => d.artists[m.artistId]?.tag).filter(Boolean).join('\n');
                ui.batch.rating = ui.sample.rating; ui.batch.shot = ui.sample.shots.size === 1 ? [...ui.sample.shots][0] : 'all';
                ui.batch.state = null;
                ui.view = 'batch'; ui.backTo = 'group'; render();
                break;
            }
            case 'delimg': {
                const t = M.resolveTicket(d, refFrom(el));
                const img = t?.item.images.find(i => i.id === el.dataset.img);
                if (!img || !(await confirmBox('删掉这张例图？'))) break;
                t.item.images = t.item.images.filter(i => i !== img);
                commit();
                deleteImageFile(img.path);
                break;
            }
            case 'delete': {
                const r = refFrom(el);
                const name = M.ticketName(d, r);
                if (!(await confirmBox(r.type === 'group' ? `删除画师组「${name}」？组里的画师和他们的例图不会被删。` : `删除画师「${name}」？他的例图会一起删掉，也会从所有画师组里移出。`))) break;
                const pcTids = pcTrashPut(d, [r]);
                if (r.type === 'group') M.deleteGroup(d, r.id); else M.deleteArtist(d, r.id);
                if (['artist', 'group'].includes(ui.view)) ui.view = 'book';
                DOC.querySelector('.pc-sheet-backdrop')?.remove();
                commit();
                pcUndoDelete(pcTids, `「${name}」`);
                break;
            }
            case 'viewimg': {
                const box = el.closest('.pc-card, .pc-sheet, .pc-grid2, .pc-hscroll, section') || root;
                const list = [...box.querySelectorAll('[data-act="viewimg"]')].map(x => x.dataset.src).filter(Boolean);
                openViewer(el.dataset.src, list);
                break;
            }
            case 'viewticket': {
                const t = M.resolveTicket(d, { type: el.dataset.type, id: el.dataset.id });
                if (!t) break;
                const imgs = [...t.item.images, ...(t.type === 'group' ? t.item.members.flatMap(m => d.artists[m.artistId]?.images || []) : [])];
                const list = [...new Set(imgs.map(imgUrl))]; // 自己的图，NSFW 也给看
                openViewer(list[0], list);
                break;
            }
            case 'generate': await doGenerate(); break;
            case 'scenetrans': {
                if (!String(ui.studio.scene || '').trim()) { toastr.info('先写一点固定提示词', '固定提示词'); break; }
                try { await translateScene(); } catch (e) { toastr.error('转换失败：' + e.message, '固定提示词'); }
                render();
                break;
            }
            case 'translatenow': {
                if (!ui.studio.prompt.trim()) { toastr.info('先写一点画面描述', '翻译'); break; }
                el.disabled = true; el.textContent = '转换中…';
                ui.studio.transErr = '';
                try { ui.studio.promptEn = await T.translateToTags(ui.studio.prompt, { expand: ui.studio.expand }); }
                catch (e) { ui.studio.transErr = '转换失败：' + e.message; }
                render();
                break;
            }
            case 'apiuse': d.options.apiActive = el.dataset.id; ui.transModels = null; commit(); toastr.info(`翻译和 AI 改用：${el.textContent}`, '智库', { timeOut: 1500 }); break;
            case 'apinew': {
                const name = await promptText('给这个 AI 接口起个名字（比如：DeepSeek、便宜的那个）', '');
                if (!name) break;
                const id = M.uid('api_');
                T.apiProfiles().push({ id, name: name.slice(0, 20), url: '', key: '', model: '', bypass: false });
                d.options.apiActive = id; ui.transModels = null; ui.setOpen.ai = true; commit();
                break;
            }
            case 'apidel': {
                const list = T.apiProfiles();
                const p = list.find(x => x.id === T.activeApiId());
                if (!p || !(await confirmBox(`删掉「${p.name}」？`))) break;
                list.splice(list.indexOf(p), 1); d.options.apiActive = 'st'; commit();
                break;
            }
            case 'transmodels': {
                el.disabled = true; el.textContent = '拉取中…';
                try {
                    const t = T.apiProfiles().find(x => x.id === T.activeApiId()) || {};
                    ui.transModels = await T.listModels(t);
                    if (!ui.transModels.includes(t.model)) { t.model = ui.transModels[0]; commit(); }
                    toastr.success(`拉到 ${ui.transModels.length} 个模型`, '翻译');
                } catch (e) { toastr.error(e.message, '拉取模型'); }
                render();
                break;
            }
            case 'transtest': {
                el.disabled = true; el.textContent = '测试中…';
                try { const r = await T.translateToTags('一个黑发男人坐在窗边，下雨'); toastr.success(r, '翻译能用'); }
                catch (e) { toastr.error(e.message, '翻译不能用'); }
                render();
                break;
            }
            case 'inpaint': {
                openInpaintEditor(el.dataset.src || ui.studio.result, { pos: ui.studio.pos, neg: ui.studio.neg, onDone: image => { ui.studio.result = image; ui.studio.sent = null; render(); } });
                break;
            }
            case 'renamecol': {
                const c = d.collections[el.dataset.col];
                const name = await promptText('收藏夹的新名字', c.name);
                if (!name) break;
                c.name = name.slice(0, 20); commit();
                break;
            }
            case 'delcol': {
                const c = d.collections[el.dataset.col];
                if (!(await confirmBox(`删除收藏夹「${c.name}」？里面的画师组不会被删。`))) break;
                delete d.collections[c.id];
                for (const g of Object.values(d.groups)) g.collections = g.collections.filter(x => x !== c.id);
                ui.bookFilter = 'all'; commit();
                break;
            }
            case 'lobbytest': {
                const r = await L.health();
                toastr.success(`连上了，共有 ${r.posts} 条分享${r.invite ? '，这台服务器要求邀请码' : ''}`, '共享');
                break;
            }
            case 'importfixed': {
                const n = importArtistsFromPresets();
                const k = N.importFromZhihuiji();
                const cn = C.importZhihuijiCharacters(zSettings());
                toastr.success(`画师：加了 ${n} 个画师组 / 画师。角色：搬了 ${cn} 个（在「角色」页 → 存下的）。生图设置：搬了 ${k} 项（包括 NovelAI key）。`, '从智绘姬搬过来', { timeOut: 7000 });
                render();
                break;
            }
            case 'diagstorage': await confirmBox(__mod_store.diagnoseStorage(), { ok: '知道了', cancel: '关闭' }); break;
            case 'exportdata': exportData(); break;
            case 'saveresult': await saveStudioResult(); break;
            case 'insertresult':
                await E.insertIntoLastMessage(ui.studio.result);
                toastr.success('已插到聊天最后一楼', '智库');
                break;
            // 批量
            case 'batchstart': startBatch(); break;
            case 'batchsetup': ui.batch.showSetup = true; render(); root.querySelector('.pc-body')?.scrollTo(0, 0); break;
            case 'batchview': ui.batch.showSetup = false; render(); root.querySelector('.pc-body')?.scrollTo(0, 0); break;
            case 'batchpick': { const j = ui.batch.state?.jobs[Number(el.dataset.i)]; if (j) { j.picked = !j.picked; render(); } break; }
            case 'batchfill': {
                const arts = Object.values(d.artists).filter(a => (el.dataset.v === 'all' || !a.images.length) && !M.banInfo(d, a.tag));
                ui.batch.text = arts.map(a => a.tag.replace(/^artist:/, '')).join('\n');
                render(); break;
            }
            case 'batchpause': ui.batch.state?.pause(); break;
            case 'batchstop': ui.batch.state?.stop(); break;
            case 'batchgroup': {
                const picked = ui.batch.state.jobs.filter(j => j.picked);
                const name = await promptText('新画师组的名字', picked.map(j => M.ticketName(d, j.ref)).slice(0, 2).join(' + '));
                if (!name) break;
                const id = M.uid('g_');
                d.groups[id] = { id, name, note: '', extra: '', collections: [], fav: false, images: [], createdAt: Date.now(), usedAt: 0, members: [...new Set(picked.flatMap(j => j.ref.type === 'group' ? (d.groups[j.ref.id]?.members || []).map(m => m.artistId) : [j.ref.id]))].map(artistId => ({ artistId, weight: 1 })) };
                commit();
                ui.view = 'group'; ui.detailId = id; ui.backTo = 'book'; render();
                break;
            }
            // 氛围
            // 大堂
            case 'trashrestore': case 'trashrestoreall': {
                const tids = act === 'trashrestoreall' ? pcTrash(d).map(e => e.tid) : [el.dataset.t];
                const n = pcTrashRestore(d, tids);
                if (!pcTrash(d).length) ui.bookTab = 'artists';
                commit(); render();
                toastr.success(`放回了 ${n} 个`, '智库', { timeOut: 1800 });
                break;
            }
            case 'trashpurge': case 'trashempty': {
                const tids = act === 'trashempty' ? pcTrash(d).map(e => e.tid) : [el.dataset.t];
                if (!tids.length) break;
                if (!(await confirmBox(act === 'trashempty' ? `清空回收站？${tids.length} 个会彻底删掉，例图也一起删，不能再放回。` : '彻底删掉？例图也一起删，不能再放回。', { ok: '彻底删', cancel: '算了' }))) break;
                pcTrashPurge(d, tids);
                if (!pcTrash(d).length) ui.bookTab = 'artists';
                commit(); render();
                break;
            }
            case 'selmode': ui.selecting = !ui.selecting; ui.picked.clear(); render(); break;
            case 'selpick': {
                const id = el.dataset.id;
                if (ui.picked.has(id)) ui.picked.delete(id); else ui.picked.add(id);
                const on = ui.picked.has(id);
                root.querySelectorAll('.pc-selbox').forEach(b => { if ((b.dataset.id || b.closest('[data-id]')?.dataset.id) === id) { b.classList.toggle('on', on); b.textContent = on ? '✓' : ''; } });
                const bar = root.querySelector('.pc-selbar');
                if (bar) {
                    const sp = bar.querySelector('span');
                    if (sp) sp.textContent = `已选 ${ui.picked.size} 个`;
                    bar.querySelectorAll('[data-act="seltag"],[data-act="selban"],[data-act="seldel"]').forEach(x => { x.disabled = !ui.picked.size; });
                }
                break;
            }
            case 'selall': { const refs = bookList(d); if (ui.picked.size === refs.length) ui.picked.clear(); else refs.forEach(r => ui.picked.add(r.id)); render(); break; }
            case 'seldel': {
                const type = ui.bookTab === 'groups' ? 'group' : 'artist';
                const ids = [...ui.picked].filter(id => itemOf(d, { type, id }));
                if (!ids.length) break;
                if (!(await confirmBox(type === 'group' ? `删除选中的 ${ids.length} 个画师组？组里的画师不会被删。` : `删除选中的 ${ids.length} 位画师？他们的例图会一起删掉，也会从所有画师组里移出。`, { ok: '删除', cancel: '算了' }))) break;
                const pcTids = pcTrashPut(d, ids.map(id => ({ type, id })));
                for (const id of ids) { if (type === 'group') M.deleteGroup(d, id); else M.deleteArtist(d, id); }
                ui.picked.clear(); ui.selecting = false;
                commit();
                pcUndoDelete(pcTids, `${ids.length} 个`);
                break;
            }
            case 'selban': {
                const ids = [...ui.picked].filter(id => d.artists[id]);
                if (!ids.length) break;
                const note = await promptText(`拉黑选中的 ${ids.length} 位画师——备注（可不填）`, '');
                if (note == null) break;
                for (const id of ids) M.setBan(d, d.artists[id].tag, note.trim());
                ui.picked.clear(); ui.selecting = false; commit();
                break;
            }
            case 'seltag': {
                const cols = Object.values(d.collections);
                const i = await chooseBox('加哪个标签？', [...cols.map(c => c.name), '收藏', '＋ 新标签']);
                if (i == null) break;
                const type = ui.bookTab === 'groups' ? 'group' : 'artist';
                let colId = cols[i]?.id;
                if (i === cols.length + 1) {
                    const name = await promptText('新标签叫什么？', '');
                    if (!name) break;
                    colId = M.uid('c_'); d.collections[colId] = { id: colId, name: name.slice(0, 20), createdAt: Date.now() };
                }
                for (const id of ui.picked) {
                    const it = itemOf(d, { type, id });
                    if (!it) continue;
                    if (i === cols.length) it.fav = true;
                    else { it.collections ||= []; if (!it.collections.includes(colId)) it.collections.push(colId); }
                }
                ui.picked.clear(); ui.selecting = false; commit();
                break;
            }
            case 'ban': {
                const note = await promptText(`拉黑「${el.dataset.tag.replace(/^artist:/, '')}」——写个备注（为什么拉黑，可不填）`, '');
                if (note == null) break;
                M.setBan(d, el.dataset.tag, note.trim()); commit();
                toastr.info('已拉黑。以后画师串里出现它会标红，批量生成会跳过它。', '智库', { timeOut: 3500 });
                break;
            }
            case 'unban': M.unBan(d, el.dataset.tag); commit(); break;
            case 'banedit': {
                const b = d.blacklist[el.dataset.key];
                const note = b && await promptText(`「${b.tag.replace(/^artist:/, '')}」的备注`, b.note);
                if (note != null && b) { b.note = note.trim(); commit(); }
                break;
            }
            case 'banadd': {
                const name = await promptText('要拉黑的画师名（可以一次写几个，用逗号隔开）', '');
                if (!name) break;
                const note = await promptText('备注（为什么拉黑，可不填）', '');
                if (note == null) break;
                for (const t of M.parseArtistList(name)) M.setBan(d, t.tag, note.trim());
                commit();
                break;
            }
            case 'unblock': toggleBlockTag(el.dataset.tag); break;
            case 'unblockall': d.blockedTags = []; commit(); break;
            case 'vibetab': ui.vibeTab = el.dataset.v; render(); break;
            case 'crshow': ui.crShow = el.dataset.id; render(); break;
            case 'cruse': ui.stamp = true; d.charRefActive = el.dataset.id || null; if (el.dataset.id) ui.crShow = el.dataset.id; commit(); break;
            case 'crnew': {
                const name = await promptText('角色参考组叫什么？（比如角色名）', '');
                if (!name) break;
                const id = M.uid('r_');
                d.charRefGroups[id] = { id, name: name.slice(0, 20), refs: [] };
                ui.crShow = id; commit();
                break;
            }
            case 'crdel': {
                const g = d.charRefGroups[el.dataset.g];
                const r = g?.refs[Number(el.dataset.i)];
                if (!r || !(await confirmBox('删掉这张参考图？'))) break;
                g.refs.splice(Number(el.dataset.i), 1);
                deleteImageFile(r.path); commit();
                break;
            }
            case 'vibeshow': ui.vibeShow = el.dataset.id; render(); break;
            case 'vibeuse': ui.stamp = true; d.vibeActive = el.dataset.id || null; if (el.dataset.id) ui.vibeShow = el.dataset.id; commit(); break;
            case 'vibenew': {
                const name = await promptText('氛围组叫什么？', '');
                if (!name) break;
                const id = M.uid('v_');
                d.vibeGroups[id] = { id, name: name.slice(0, 20), vibes: [], normalize: false };
                ui.vibeShow = id; commit();
                break;
            }
            case 'vibedel': {
                const g = d.vibeGroups[el.dataset.g];
                const v = g?.vibes[Number(el.dataset.i)];
                if (!v || !(await confirmBox('删掉这张参考图？'))) break;
                g.vibes.splice(Number(el.dataset.i), 1);
                if (v.path) deleteImageFile(v.path);
                commit();
                break;
            }
            case 'lobbyaud': ui.lobby.tag = ui.lobby.tag === el.dataset.tag ? '' : el.dataset.tag; loadLobby(); break;
            case 'lobbykind': ui.lobby.kind = el.dataset.kind; ui.lobby.mine = false; loadLobby(); break;
            case 'lobbytag2': { const t = el.dataset.tag; if ((d.blockedTags || []).includes(t)) { toggleBlockTag(t); break; } ui.lobby.tag2 = ui.lobby.tag2 === t ? '' : t; render(); break; }
            case 'lobbyview': d.options.lobbyView = el.dataset.v; commit(); break;
            case 'lobbyopen': { const p = ui.lobby.items.find(x => x.id === el.dataset.id); if (p) openLobbySheet(p); break; }
            case 'lobbymine': ui.lobby.mine = !ui.lobby.mine; ui.lobby.kind = ''; loadLobby(); break;
            case 'lobbysort': ui.lobby.sort = el.dataset.sort; loadLobby(); break;
            case 'lobbyupload': openSharedUpload(); break;
            case 'lobbyrefresh': case 'lobbysearch': loadLobby(); break;
            case 'lobbymore': loadLobby({ more: true }); break;
            case 'nsfwtoggle':
                d.options.lobbyShowNsfw = !d.options.lobbyShowNsfw;
                commit(); loadLobby();
                break;
            case 'lobbylike': {
                const p = ui.lobby.items.find(x => x.id === el.dataset.id);
                const r = await L.likePost(p.id);
                Object.assign(p, { likes: r.likes, liked: r.liked });
                render();
                break;
            }
            case 'lobbyreport': {
                if (!(await confirmBox('举报这一条？被几个人举报后会自动隐藏。'))) break;
                await L.reportPost(el.dataset.id);
                toastr.info('已举报', '共享');
                break;
            }
            case 'lobbyedit': {
                const post = ui.lobby.items.find(x => x.id === el.dataset.id);
                if (post) openSharedUpload(post);
                break;
            }
            case 'lobbydel': {
                if (!(await confirmBox('删除你分享的这一条？'))) break;
                await L.deletePost(el.dataset.id);
                ui.lobby.items = ui.lobby.items.filter(x => x.id !== el.dataset.id);
                render();
                break;
            }
            case 'lobbycopy': await copyFromLobby(ui.lobby.items.find(x => x.id === el.dataset.id), el); break;
            case 'share': await shareToLobby(refFrom(el)); break;
        }
    } catch (e) {
        console.error('[票册]', e);
        toastr.error(e.message || String(e), '智库');
    }
}

function updateStudioPreview() {
    const pv = previewHtml(settingsST() || {});
    const a = root?.querySelector('#pc-pv-pos'), b = root?.querySelector('#pc-pv-neg');
    if (a) a.innerHTML = pv.pos || '（空）';
    if (b) b.innerHTML = pv.neg || '（空）';
}

function setPath(obj, path, val) {
    const ks = path.split('.');
    let o = obj;
    while (ks.length > 1) o = o[ks.shift()];
    o[ks[0]] = val;
}

function onInput(ev) {
    const el = ev.target;
    const d = getData();
    if (el.dataset.ucpCustom !== undefined) { const ns = N.settings(); const pid = ucpPresetIdOf(ns.UCP_novelai); if (pid) ns.UCP_presets = updateUcpPresetText(ns.UCP_presets, pid, el.value); else ns.UCP_custom = el.value; N.save(); updateStudioPreview(); return; }
    if (el.dataset.bind) {
        setPath(ui, el.dataset.bind, el.value);
        if (el.dataset.bind === 'studio.pos') { const w = root.querySelector('#pc-pos-ban'); if (w) w.innerHTML = banWarn(getData(), el.value); }
        if (el.dataset.bind === 'batch.text') { const w = root.querySelector('#pc-batch-ban'); if (w) w.innerHTML = batchBanWarn(getData(), el.value); }
        if (['studio.pos', 'studio.neg', 'studio.scene', 'studio.sceneEn'].includes(el.dataset.bind)) { updateStudioPreview(); clearTimeout(onInput.ss); onInput.ss = setTimeout(saveStudio, 600); }
        if (el.dataset.bind === 'studio.scene') { const box = root.querySelector('#pc-scene-ai'); if (box) box.hidden = !sceneZh(); const s2 = root.querySelector('#pc-scene-state'); if (s2) s2.textContent = sceneStateText(); }
        if (el.dataset.bind === 'search') { ui.bookShow = 40; clearTimeout(onInput.t); onInput.t = setTimeout(() => { render(); const i = root.querySelector('[data-bind="search"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); }
        return;
    }
    if (el.dataset.bindArtist) { d.artists[el.dataset.bindArtist].note = el.value; commit({ silent: true }); return; }
    if (el.dataset.outname !== undefined) {
        const u = ui.outfit;
        if (u?.draft) u.name = el.value.trim();
        else { const h = u && C.findOutfit(u.owner, u.id); if (h) { h.o.name = el.value.trim(); if (h.owner) C.saveChar(h.owner); else commit({ silent: true }); } }
        return;
    }
    if (el.dataset.charaliases !== undefined) { const c = C.getChar(ui.charKey); if (c) { c.aliases = splitAliases(el.value); C.saveChar(c); } return; }
    if (el.dataset.charnl !== undefined) { const c = C.getChar(ui.charKey); if (c) { c.nl = el.value.trim(); C.saveChar(c); } return; }
    if (el.dataset.charnsfwbody !== undefined) { const c = C.getChar(ui.charKey); if (c) { c.nsfwBody = el.value.trim(); C.saveChar(c); } return; }
    if (el.dataset.comicopt) { const co = d.options.comic ||= {}; co[el.dataset.comicopt] = el.value; commit({ silent: true }); return; }
    if (el.dataset.charcanonTag !== undefined) { const c = C.getChar(ui.charKey); if (c) { c.canonTag = el.value.trim(); C.saveChar(c); } return; }
    if (el.dataset.charneg !== undefined) { const c = C.getChar(ui.charKey); if (c) { c.negative = el.value; C.saveChar(c); } return; }
    if (el.dataset.tparam) {
        const [t, id] = el.dataset.tparam.split(':'), it = (t === 'group' ? d.groups : d.artists)[id], k = el.dataset.field;
        if (it && k) { const val = String(el.value ?? '').trim(); if (val === '') delete it[k]; else it[k] = val; commit({ silent: el.tagName !== 'SELECT' }); }
        return;
    }
    if (el.dataset.bindGroup) { d.groups[el.dataset.bindGroup][el.dataset.field] = el.value; commit({ silent: true }); return; }
    if (el.dataset.crstr !== undefined) {
        const [gid, i] = el.dataset.crstr.split(':');
        const r = d.charRefGroups?.[gid]?.refs?.[Number(i)];
        if (r) { r.strength = Number(el.value); el.nextElementSibling.textContent = Number(el.value).toFixed(2); commit({ silent: true }); }
    }
    if (el.dataset.vibestr !== undefined) {
        const [gid, i] = el.dataset.vibestr.split(':');
        const v = d.vibeGroups?.[gid]?.vibes?.[Number(i)];
        if (v) { v.strength = Number(el.value); el.nextElementSibling.textContent = Number(el.value).toFixed(2); commit({ silent: true }); }
    }
}

async function onChangeEv(ev) {
    const el = ev.target;
    const d = getData();
    if (el.dataset.sceneOn !== undefined) { ui.studio.sceneOn = el.checked; saveStudio(); render(); return; }
    if (el.dataset.bindCheck === 'studio.sceneExpand') { ui.studio.sceneExpand = el.checked; saveStudio(); }
    if (el.dataset.bindGroup || el.dataset.bindArtist || el.dataset.tparam) { commit(); return; }
    if (el.dataset.cast) { C.setCastOn(el.dataset.cast, el.checked); render(); return; }
    if (el.dataset.pickwi !== undefined) { d.options.pickWi = el.checked; commit({ silent: true }); return; }
    if (el.dataset.comicopt) { const co = d.options.comic ||= {}; co[el.dataset.comicopt] = el.value; commit({ silent: true }); return; }
    if (el.dataset.outfitmodel !== undefined) { d.options.outfitModel = el.value; commit({ silent: true }); return; }
    if (el.dataset.charcanonOn !== undefined) { const c = C.getChar(ui.charKey); if (c) { c.canonOn = el.checked; C.saveChar(c); render(); } return; }
    if (el.dataset.charcanonKeep !== undefined) { const c = C.getChar(ui.charKey); if (c) { c.canonKeepLook = el.checked; C.saveChar(c); } return; }
    if (el.dataset.charbgfile !== undefined) {
        const f = el.files?.[0]; el.value = '';
        if (f && ui.charTestCut) {
            ui.charBusy = 'bg'; render();
            try { ui.charTestImg = await putOnBg(ui.charTestCut, await shrinkDataUrl(await fileToDataUrl(f), 2048, 0.92)); }
            catch (e) { toastr.error(e.message, '换背景失败'); }
            ui.charBusy = ''; render();
        }
        return;
    }
    if (el.dataset.wardimg !== undefined && el.files?.length > 1) {
        const files = [...el.files]; el.value = '';
        if (ui.wardBatch) { toastr.info('上一批还在导入', '衣柜'); return; }
        const b = ui.wardBatch = { total: files.length, done: 0, saved: 0, fail: 0, stop: false };
        render();
        try {
            for (const f of files) {
                if (b.stop) break;
                let tags = [], name = f.name.replace(/\.[^.]+$/, '').slice(0, 20), image = '';
                try {
                    const du = await shrinkDataUrl(await fileToDataUrl(f), 1024, 0.88);
                    try { const r = await T.outfitFromImage(du); tags = Array.isArray(r.tags) ? r.tags : []; if (r.name) name = String(r.name).slice(0, 20); } catch {}
                    try { image = (await uploadImage(await shrinkDataUrl(du, 768), 'outfit_' + M.uid(''))).path || ''; } catch {}
                } catch {}
                if (tags.length || image) {
                    const o = { id: M.uid('o_'), name: name || '导入的衣服', tags, ...(image ? { image } : {}) };
                    (d.outfits ||= {})[o.id] = o;
                    b.saved++; if (!tags.length) b.fail++;
                    commit({ silent: true });
                }
                b.done++; render();
            }
            commit();
            toastr[b.fail ? 'warning' : 'success'](`批量导入完成：存下 ${b.saved} 套${b.fail ? `（${b.fail} 套未识别出标签）` : ''}`, '衣柜', { timeOut: 4000 });
        } finally { if (ui.wardBatch === b) ui.wardBatch = null; render(); }
        return;
    }
    if (el.dataset.crtype) { const [g, i] = el.dataset.crtype.split(':'); d.charRefGroups[g].refs[Number(i)].type = el.value; commit({ silent: true }); return; }
    if (el.dataset.wardimg !== undefined || el.dataset.outimg !== undefined) {
        const f = el.files[0];
        el.value = '';
        if (!f) return;
        const du = await shrinkDataUrl(await fileToDataUrl(f), 1024, 0.88);
        if (el.dataset.wardimg !== undefined) { ui.outfit = { draft: true, name: '', tags: [], image: du, dest: '' }; ui.view = 'outfit'; }
        const u = ui.outfit;
        const target = u.draft ? u : C.findOutfit(u.owner, u.id)?.o;
        if (!target) return;
        const replaceTags = u.draft || !target.tags.length || await confirmBox('用这张图重新提取衣服标签吗？（不提取就只换图）', { ok: '重新提取', cancel: '只换图' });
        if (u.draft) target.image = du;
        else { try { target.image = (await uploadImage(await shrinkDataUrl(du, 768), `outfit_${M.uid('')}`)).path; } catch (e) { toastr.error(e.message, '上传失败'); } }
        if (!replaceTags) { if (!u.draft) { const h = C.findOutfit(u.owner, u.id); if (h?.owner) C.saveChar(h.owner); else commit(); } render(); return; }
        u.busy = 'read'; render();
        try {
            const r = await T.outfitFromImage(du);
            if (!r.tags.length) throw new Error('图里没认出衣服');
            target.tags = r.tags;
            if (!target.name) target.name = r.name;
            toastr.success(`提取到 ${r.tags.length} 件`, '衣柜', { timeOut: 1800 });
        } catch (e) { toastr.error(e.message, '看不了图', { timeOut: 9000 }); }
        u.busy = '';
        if (!u.draft) { const h = C.findOutfit(u.owner, u.id); if (h?.owner) C.saveChar(h.owner); else commit({ silent: true }); }
        render();
        return;
    }
    if (el.dataset.lookimg !== undefined) {
        const f = el.files[0];
        el.value = '';
        const c = C.getChar(ui.charKey);
        if (!f || !c) return;
        if (c.appearance.length && !(await confirmBox('用图里读到的长相替换现在的？', { ok: '替换', cancel: '算了' }))) return;
        ui.charBusy = 'look'; render();
        try {
            const look = await T.lookFromImage(await shrinkDataUrl(await fileToDataUrl(f), 1024, 0.88));
            if (!look.length) throw new Error('图里没认出人');
            c.appearance = look; C.saveChar(c);
            toastr.success(`读到 ${look.length} 个长相标签，可以再改`, '角色', { timeOut: 2000 });
        } catch (e) { toastr.error(e.message, '看不了图', { timeOut: 9000 }); }
        ui.charBusy = ''; render();
        return;
    }
    if (el.dataset.charrefup !== undefined) {
        const c = C.getChar(ui.charKey);
        const f = el.files[0];
        if (c && f) {
            try {
                const du = await fitCharRef(await fileToDataUrl(f));
                const { path } = await uploadImage(du, `charref_${M.uid('')}`);
                const id = M.uid('r_');
                const names = new Set(Object.values(d.charRefGroups || {}).map(g => g.name));
                let name = c.name.slice(0, 20), k = 2;
                while (names.has(name)) name = `${c.name.slice(0, 16)} ${k++}`;
                d.charRefGroups[id] = { id, name, refs: [{ id: M.uid('cr_'), path, type: 'character', strength: 0.6 }] };
                c.charRef = id; C.saveChar(c); commit();
                toastr.success(`建好「${name}」并绑定了，下面能加图、调「像不像」。`, '角色');
            } catch (e) { toastr.error(e.message, '上传失败'); }
        }
        el.value = '';
        return;
    }
    if (el.dataset.cradd) {
        const g = d.charRefGroups[el.dataset.cradd];
        for (const f of el.files) {
            try {
                const du = await fitCharRef(await fileToDataUrl(f));
                const { path } = await uploadImage(du, `charref_${M.uid('')}`);
                g.refs.push({ id: M.uid('cr_'), path, type: 'character', strength: 0.6 });
                commit();
            } catch (e) { toastr.error(e.message, '加不进去'); }
        }
        el.value = '';
        return;
    }
    if (el.dataset.vibenorm) { d.vibeGroups[el.dataset.vibenorm].normalize = el.checked; commit(); return; }
    if (el.dataset.vibeadd) { await addVibeFiles(el.dataset.vibeadd, [...el.files]); el.value = ''; return; }
    if (el.dataset.aqt !== undefined) {
        N.settings().AQT_novelai = el.checked ? 'on' : '';
        N.save(); render(); return;
    }
    if (el.dataset.st === 'UCP_novelai' && el.value === 'custom' && !String(N.settings().UCP_custom || '').trim()) {
        // 第一次选自定义：先放进原来预设的内容，在它基础上改
        N.settings().UCP_custom = E.extras(N.settings()).ucp || '';
    }
    if (el.dataset.st === 'UCP_novelai' || el.dataset.st === 'novelaimode') { N.settings()[el.dataset.st] = el.value; N.save(); render(); return; }
    if (el.dataset.st) {
        const s = N.settings();
        if (el.dataset.st === 'size') { const [w, h] = el.value.split('x'); s.novelai_width = w; s.novelai_height = h; }
        else s[el.dataset.st] = el.value.trim();
        N.save();
        if (el.dataset.st === 'naiKey' || el.dataset.st === 'naiSite') ui.naiTest = null;
        if (el.dataset.st === 'size') render();
        return;
    }
    if (el.dataset.stCheck) {
        N.settings()[el.dataset.stCheck] = el.checked ? 'true' : 'false';
        N.save();
        if (el.dataset.stCheck === 'v5Chinese') render();
        return;
    }
    if (el.dataset.bindCheck) { setPath(ui, el.dataset.bindCheck, el.checked); if (ui.view === 'batch') render(); return; }
    if (el.dataset.bind === 'batch.text') { render(); return; }
    if (el.dataset.opt) { d.options[el.dataset.opt] = el.checked; commit(); return; }
    if (el.dataset.rwRange !== undefined || el.dataset.rwNum !== undefined) {
        const box = el.closest('.pc-rw-box');
        if (el.dataset.rwRange !== undefined) {
            const v = parseChatRoleScale(el.value);
            d.options.chatRoleWeight = v;
            const num = box?.querySelector('[data-rw-num]'); if (num) num.value = formatChatRoleScale(v);
            const lbl = box?.querySelector('[data-rw-val]'); if (lbl) lbl.textContent = formatChatRoleScale(v) + ' ×';
            commit({ silent: true });
        } else {
            const raw = el.value.trim();
            if (raw !== '' && !isNaN(Number(raw))) {
                const v = parseChatRoleScale(raw);
                d.options.chatRoleWeight = v;
                const rng = box?.querySelector('[data-rw-range]'); if (rng) rng.value = String(v);
                const lbl = box?.querySelector('[data-rw-val]'); if (lbl) lbl.textContent = formatChatRoleScale(v) + ' ×';
                commit({ silent: true });
            }
        }
        return;
    }
    if (el.dataset.optstr) { d.options[el.dataset.optstr] = el.value.trim(); if (['imageStartTag','imageEndTag'].includes(el.dataset.optstr)) __mod_marker.syncRegex(); commit({ silent: true }); return; }
    if (el.dataset.api) {
        const p = T.apiProfiles().find(x => x.id === T.activeApiId());
        if (p) { p[el.dataset.api] = el.value.trim(); if (el.dataset.api === 'url' || el.dataset.api === 'key') ui.transModels = null; commit({ silent: el.dataset.api !== 'name' && el.dataset.api !== 'model' }); }
        return;
    }
    if (el.dataset.apiCheck) { const p = T.apiProfiles().find(x => x.id === T.activeApiId()); if (p) { p[el.dataset.apiCheck] = el.checked; commit({ silent: true }); } return; }
    if (el.dataset.lobby) { d.lobby[el.dataset.lobby] = el.value.trim(); commit({ silent: true }); return; }
    if (el.matches('[data-importdata]')) {
        const f = el.files[0];
        if (!f) return;
        try {
            const json = JSON.parse(await f.text());
            if (!(await confirmBox('用这个文件替换现在的画师库？（已经存好的例图文件不会被删）'))) return;
            await replaceData(json.data || json);
            toastr.success('已导入', '智库');
        } catch (e) { toastr.error('文件不对：' + e.message, '智库'); }
        el.value = '';
        return;
    }
    if (el.dataset.batchpick !== undefined) { ui.batch.state.jobs[Number(el.dataset.batchpick)].picked = el.checked; render(); return; }
    if (el.dataset.upload) {
        const ref = { type: el.dataset.type, id: el.dataset.upload };
        const files = [...el.files];
        if (!files.length) return;
        const nsfw = await confirmBox('这几张是 NSFW 吗？', { ok: '是 NSFW', cancel: '不是' });
        for (const f of files) {
            try { await E.saveImageTo(ref, await fileToDataUrl(f), { nsfw }); }
            catch (e) { toastr.error(e.message, '上传例图失败'); }
        }
        return;
    }
    if (el.matches('[data-enter="lobbysearch"]')) loadLobby();
    void d;
}

// ═════════════════════ 生图台动作 ═════════════════════

async function doGenerate() {
    const st = ui.studio;
    if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '生成图片'); ui.view = 'settings'; render(); return; }
    if (!st.pos.trim()) { toastr.warning('正面提示词是空的', '生成图片'); return; }
    if (!pcV5Zh() && T.hasChinese(st.pos.replace(/（[^（）]*）/g, ''))) {
        if (!(await confirmBox('正面提示词里有中文，NovelAI 看不懂中文。还是要生成吗？（中文描述可以写进下面的「固定提示词」，会自动转成标签）', { ok: '照样生成', cancel: '先不' }))) return;
    }
    if (st.sceneOn !== false && String(st.scene || '').trim() && !sceneReady()) {
        try { await translateScene(); }
        catch (e) { render(); toastr.error('固定提示词转标签失败：' + e.message, '生成图片', { timeOut: 8000 }); return; }
    }
    saveStudio();
    st.busy = true; render();
    try {
        st.result = await E.generate(studioParts());
        st.sent = E.runtime.lastSent;
        if (st.result) void pcHist.add({ image: st.result, prompt: st.sent?.prompt || st.pos, negative: st.sent?.negative || st.neg, size: st.sent?.size || '', seed: st.sent?.seed ?? '', source: 'studio' });
    } catch (e) {
        toastr.error(e.message, '生成失败', { timeOut: 8000 });
    } finally {
        st.busy = false; render();
    }
}

async function saveStudioResult() {
    const d = getData();
    const choices = [];
    const owner = M.findTicketForString(d, ui.studio.pos);
    if (owner) choices.push({ ref: owner, text: `${owner.type === 'group' ? '画师组' : '画师'}：${M.ticketName(d, owner)}` });
    const members = M.parseArtistString(ui.studio.pos).members;
    if (members.length > 1) {
        for (const m of members) {
            const a = M.findArtistByTag(d, m.tag);
            if (a) choices.push({ ref: { type: 'artist', id: a.id }, text: `组里的画师：${a.tag}` });
        }
    }
    if (!choices.length) { toastr.warning('正面提示词里的画师还没存进画师库。先点「把这里的画师存进画师库」', '生成图片'); return; }
    const pick = await chooseBox('存到哪里？', choices.map(c => c.text));
    if (pick == null) return;
    const nsfw = await confirmBox('这张是 NSFW 吗？', { ok: '是 NSFW', cancel: '不是' });
    await E.saveImageTo(choices[pick].ref, ui.studio.result, { nsfw });
    toastr.success('已保存', '智库');
}

/** 批量的每一行 → 画师或整串；带黑名单画师的跳过 */
function batchUnits(d, text) {
    return M.parseBatchLines(text).filter(u => u.text ? !u.members.some(m => M.banInfo(d, m.tag)) : !M.banInfo(d, u.tag));
}
function findUnit(d, u) {
    if (!u.text) { const a = M.findArtistByTag(d, u.tag); return a ? { type: 'artist', id: a.id } : null; }
    const norm = x => M.tokenize(x).map(t => t.text.toLowerCase() + '@' + t.weight).sort().join('|');
    const want = norm(u.text);
    const g = Object.values(d.groups).find(g => norm(M.ticketString(d, { type: 'group', id: g.id })) === want);
    return g ? { type: 'group', id: g.id } : null;
}
function batchBanWarn(d, text) {
    const list = M.parseArtistList(text).map(m => M.banInfo(d, m.tag)).filter(Boolean);
    return list.length ? `<div class="pc-banwarn">⚠ 这些在黑名单里，会跳过：${list.map(x => `<b>${esc(x.tag.replace(/^artist:/, ''))}</b>${x.note ? `（${esc(x.note)}）` : ''}`).join('、')}</div>` : '';
}

function startBatch() {
    const d = getData();
    const list = batchUnits(d, ui.batch.text);
    if (!list.length) { toastr.warning('先粘贴几位画师或画师串', '批量生成例图'); return; }
    if (!N.isReady()) { toastr.warning('先到设置里填 NovelAI key', '批量生成例图'); return; }
    const tpls = chosenTemplates('batch');
    const jobs = [];
    for (const u of list) {
        const ref = findUnit(d, u) || (u.text ? M.createFromString(d, { name: '', text: u.text }) : { type: 'artist', id: M.ensureArtist(d, u.tag).id });
        if (!ref) continue;
        const item = M.resolveTicket(d, ref).item;
        for (const t of tpls) jobs.push({ ref, templateId: t, skip: ui.batch.skipExisting && item.images.some(i => i.template === t) });
    }
    commit();
    const old = ui.batch.state;
    if (old?.running) {
        // 正在生成：排到后面
        old.sharePrompt = !!ui.batch.sharePrompt;
        for (const j of jobs) old.jobs.push({ ...j, status: j.skip ? 'skip' : 'wait', error: '', image: '', character: '', prompt: '' });
        toastr.info(`已排到后面，共 ${old.jobs.length} 张`, '批量生成例图');
    } else {
        const st = E.createBatch(jobs, { onUpdate: () => { if (ui.view === 'batch') render(); }, sharePrompt: !!ui.batch.sharePrompt });
        st.jobs.forEach(j => { if (j.skip) j.status = 'skip'; });
        ui.batch.state = st;
        st.run();
    }
    ui.batch.showSetup = false;
    render();
    root.querySelector('.pc-body')?.scrollTo(0, 0);
}

// ═════════════════════ 大堂动作 ═════════════════════

/** 图片里存的提示词：NovelAI 原图（PNG 文字块 / 透明通道隐写）或 WebUI 的 parameters */
function promptFromTexts(t) {
    if (!t) return null;
    let j = null;
    try { j = typeof t.Comment === 'string' ? JSON.parse(t.Comment) : (t.Comment || null); } catch { j = null; }
    if (j) {
        const pos = j.prompt || j.v4_prompt?.caption?.base_caption || t.Description || '';
        const neg = j.uc || j.v4_negative_prompt?.caption?.base_caption || '';
        if (pos) return { positive: String(pos).trim(), negative: String(neg).trim() };
    }
    if (t.parameters) {
        const s = String(t.parameters);
        const ni = s.indexOf('\nNegative prompt:'), si = s.search(/\nSteps:/);
        const pos = s.slice(0, ni >= 0 ? ni : si >= 0 ? si : undefined).trim();
        const neg = ni >= 0 ? s.slice(ni + 17, si > ni ? si : undefined).trim() : '';
        if (pos) return { positive: pos, negative: neg };
    }
    if (t.Description) return { positive: String(t.Description).trim(), negative: '' };
    return null;
}
const inflateBytes = async (bytes, fmt) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(fmt))).arrayBuffer());
/** NovelAI 的透明通道隐写（stealth_pngcomp）：按列读 alpha 最低位 */
async function readStealthTexts(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h || w * h > 40e6) return null;
        const cv = DOC.createElement('canvas'); cv.width = w; cv.height = h;
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const px = g.getImageData(0, 0, w, h).data;
        const total = w * h;
        let i = 0;
        const bit = () => { const x = Math.floor(i / h), y = i % h; i++; return px[(y * w + x) * 4 + 3] & 1; };
        const bytes = n => { const out = new Uint8Array(n); for (let k = 0; k < n; k++) { let v = 0; for (let b = 0; b < 8; b++) v = (v << 1) | bit(); out[k] = v; } return out; };
        const magic = 'stealth_pngcomp';
        if (total < 200 || new TextDecoder().decode(bytes(magic.length)) !== magic) return null;
        let len = 0;
        for (let b = 0; b < 32; b++) len = len * 2 + bit();
        if (!len || i + len > total) return null;
        return JSON.parse(new TextDecoder().decode(await inflateBytes(bytes(Math.floor(len / 8)), 'gzip')));
    } catch { return null; } finally { URL.revokeObjectURL(url); }
}
async function readImagePrompt(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const utf8 = b => new TextDecoder('utf-8').decode(b);
    const texts = {};
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        for (let p = 8; p + 8 <= buf.length;) {
            const len = dv.getUint32(p), type = String.fromCharCode(...buf.subarray(p + 4, p + 8));
            const data = buf.subarray(p + 8, p + 8 + len);
            p += 12 + len;
            if (type === 'IEND') break;
            if (!['tEXt', 'iTXt', 'zTXt'].includes(type)) continue;
            const z = data.indexOf(0);
            if (z < 0) continue;
            const key = utf8(data.subarray(0, z));
            try {
                if (type === 'tEXt') texts[key] = utf8(data.subarray(z + 1));
                else if (type === 'zTXt') texts[key] = utf8(await inflateBytes(data.subarray(z + 2), 'deflate'));
                else {
                    let q = data.indexOf(0, z + 3);
                    q = data.indexOf(0, q + 1);
                    const body = data.subarray(q + 1);
                    texts[key] = utf8(data[z + 1] ? await inflateBytes(body, 'deflate') : body);
                }
            } catch { /* 坏块跳过 */ }
        }
    }
    let r = promptFromTexts(texts);
    if (!r && /png|webp/i.test(file.type || file.name)) r = promptFromTexts(await readStealthTexts(file));
    return r;
}

function openSharedUpload(editing = null) {
    const d = getData();
    const isEdit = Boolean(editing && editing.id);
    const initTitle = isEdit ? String(editing.name || '') : '';
    const initSig = isEdit ? String(editing.nickname || d.lobby.nickname || '') : String(d.lobby.nickname || '');
    const initPos = isEdit ? String(editing.content?.artistString || '') : '';
    const initNeg = isEdit ? String(editing.content?.negative || '') : '';
    const initTags = isEdit ? (editing.tags || []).filter(t => t !== 'NSFW').join(', ') : '';
    const initNote = isEdit ? String(editing.note || '') : '';
    const initNsfw = isEdit ? Boolean(editing.nsfw || (editing.tags || []).includes('NSFW')) : false;
    let keptImages = isEdit ? (editing.images || []).map(i => ({ url: i.url, nsfw: !!i.nsfw })) : [];
    const box = modal(`<form data-share-form>
      <h3 class="pc-h3">${isEdit ? '编辑已上传的画师串' : '上传画师串'}</h3>
      <label class="pc-field"><span>名称</span><input class="pc-input" name="title" maxlength="200" required value="${esc(initTitle)}" placeholder="给这串起个名字"></label>
      <label class="pc-field"><span>署名</span><input class="pc-input" name="signature" maxlength="24" required value="${esc(initSig)}" placeholder="显示在共享卡片上的名字"></label>
      <div class="pc-field"><span>例图（可选，最多 6 张）</span><label class="pc-pill dashed pc-share-pick">＋ 选图<input name="images" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden></label>
        <small class="pc-dim" style="display:block;margin-top:4px">${isEdit ? '已保留原例图（点缩略图右上角 × 可移除），也可继续补选新图' : '选 NovelAI 原图，会自动读出正面和负面填到下面'}</small></div>
      <div data-share-previews style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0"></div>
      <button class="pc-pill dashed" type="button" data-share-clear hidden>清空例图</button>
      <p class="pc-dim small" data-share-meta role="status" aria-live="polite"></p>
      <label class="pc-field"><span>画师串（正面）</span><textarea class="pc-textarea mono" name="artistString" maxlength="20000" required placeholder="artist:aaa, 0.8::artist:bbb::">${esc(initPos)}</textarea></label>
      <label class="pc-field"><span>负面（可选）</span><textarea class="pc-textarea mono" name="negative" maxlength="20000" placeholder="lowres, bad anatomy …">${esc(initNeg)}</textarea></label>
      <label class="pc-field"><span>标签（可选，逗号隔开）</span><input class="pc-input" name="tags" maxlength="800" value="${esc(initTags)}" placeholder="BL, 厚涂, 柔和"></label>
      <label class="pc-field"><span>说明（可选）</span><textarea class="pc-textarea" name="note" maxlength="5000" placeholder="适合的画面、使用建议或来源">${esc(initNote)}</textarea></label>
      <label class="pc-switch"><input type="checkbox" name="nsfw" ${initNsfw ? 'checked' : ''}><span></span>含 NSFW 内容</label>
      <p class="pc-dim small" data-share-status role="status" aria-live="polite"></p>
      <div class="pc-actions"><button class="pc-btn" type="button" data-share-cancel>取消</button><button class="pc-btn dark" type="submit">${isEdit ? '保存修改' : '发布到共享'}</button></div>
    </form>`);
    box.style.maxHeight = '90dvh';
    box.style.overflowY = 'auto';
    box.style.scrollbarWidth = 'none';
    const style = DOC.createElement('style');
    style.textContent = '.pc-modal:has([data-share-form])::-webkit-scrollbar,.pc-modal [data-share-form] *::-webkit-scrollbar{display:none}.pc-modal [data-share-form] *{scrollbar-width:none}.pc-modal [data-share-form] input[type=file]{max-width:100%;font-size:13px}.pc-modal [data-share-form] textarea{min-height:72px}';
    box.appendChild(style);
    const form = box.querySelector('form');
    const status = box.querySelector('[data-share-status]');
    const files = form.elements.namedItem('images');
    const clear = box.querySelector('[data-share-clear]');
    const previews = box.querySelector('[data-share-previews]');
    let busy = false, previewVersion = 0;
    const say = message => { status.textContent = message; };
    const metaBox = box.querySelector('[data-share-meta]');
    const renderPreviews = async version => {
        previews.replaceChildren();
        const total = keptImages.length + files.files.length;
        clear.hidden = total === 0;
        keptImages.forEach((item, idx) => {
            const wrap = DOC.createElement('div');
            wrap.style.cssText = 'position:relative;width:72px;height:88px';
            const img = DOC.createElement('img');
            img.src = L.lobbyImgUrl(item.url); img.alt = '原例图';
            img.style.cssText = 'width:72px;height:88px;object-fit:cover;border-radius:8px;display:block';
            const del = DOC.createElement('button');
            del.type = 'button'; del.textContent = '×'; del.title = '移除这张原例图';
            del.style.cssText = 'position:absolute;top:2px;right:2px;width:20px;height:20px;border-radius:50%;border:none;background:rgba(0,0,0,.68);color:#fff;cursor:pointer;line-height:1;padding:0;font-size:13px';
            del.addEventListener('click', () => { if (busy) return; keptImages.splice(idx, 1); void renderPreviews(++previewVersion); });
            wrap.append(img, del);
            previews.appendChild(wrap);
        });
        if (total > 6) { say('例图总数最多 6 张，请移除多余图片或重新选择。'); return; }
        say('');
        for (const file of files.files) {
            if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) { say('请选择 20MB 以内的 PNG、JPEG 或 WebP 图片。'); return; }
            try {
                const src = await shrinkDataUrl(await fileToDataUrl(file), 240, 0.75);
                if (version !== previewVersion || !box.isConnected) return;
                const img = DOC.createElement('img'); img.src = src; img.alt = file.name;
                img.style.cssText = 'width:72px;height:88px;object-fit:cover;border-radius:8px'; previews.appendChild(img);
            } catch { say('有一张例图无法读取，请重新选择。'); }
        }
    };
    const fillFromImageMeta = async version => {
        let meta = null;
        for (const file of files.files) {
            try { meta = await readImagePrompt(file); } catch (e) { console.warn('[智库] 读图片里的提示词', e); }
            if (version !== previewVersion || !box.isConnected) return;
            if (meta?.positive) break;
        }
        metaBox.replaceChildren();
        if (!meta?.positive) { if (files.files.length) metaBox.textContent = '例图里没读到提示词（不是 NovelAI 原图，或者被压缩、截图过）。'; return; }
        const pos = form.elements.namedItem('artistString'), neg = form.elements.namedItem('negative');
        const apply = () => { pos.value = meta.positive; neg.value = meta.negative || ''; metaBox.textContent = `已从例图读出正面${meta.negative ? '和负面' : ''}，可以再改。`; };
        if (!pos.value.trim() && !neg.value.trim()) { apply(); return; }
        if (pos.value.trim() === meta.positive && neg.value.trim() === (meta.negative || '')) return;
        const b = DOC.createElement('button');
        b.type = 'button'; b.className = 'pc-pill dashed tiny'; b.textContent = '例图里有提示词，用它替换下面的';
        b.addEventListener('click', apply);
        metaBox.appendChild(b);
    };
    clear.addEventListener('click', () => { ++previewVersion; keptImages = []; files.value = ''; previews.replaceChildren(); metaBox.replaceChildren(); clear.hidden = true; say(''); });
    files.addEventListener('change', async () => {
        const version = ++previewVersion;
        await renderPreviews(version);
        if (version === previewVersion && box.isConnected) await fillFromImageMeta(version);
    });
    if (keptImages.length) void renderPreviews(++previewVersion);
    box.querySelector('[data-share-cancel]').addEventListener('click', () => { if (!busy) box.closeModal(); });
    box.parentElement.addEventListener('click', ev => { if (busy && ev.target === box.parentElement) ev.stopImmediatePropagation(); }, true);
    const submitCreate = async (post, note, negative, artistString, members) => {
        try { await L.createPost(post); }
        catch (e) {
            if (!negative || [401, 403, 413, 429].includes(e?.status)) throw e;
            await L.createPost({ ...post, note: [note, '负面：' + negative].filter(Boolean).join('\n\n').slice(0, 5000), content: { artistString, members } });
        }
    };
    form.addEventListener('submit', async ev => {
        ev.preventDefault();
        if (busy) return;
        const value = name => form.elements.namedItem(name).value.trim();
        const name = value('title'), nickname = value('signature'), artistString = value('artistString'), negative = value('negative');
        const { members } = M.parseArtistString(artistString);
        if (!name || !nickname) { say('请填写名称和署名。'); return; }
        if (!members.length) { say('请填写带 artist: 的画师串，例如 artist:aaa。'); return; }
        const selected = Array.from(files.files);
        if (keptImages.length + selected.length > 6) { say('例图总数最多 6 张，请先移除几张。'); return; }
        if (selected.some(f => !['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > 20 * 1024 * 1024)) { say('请选择 20MB 以内的 PNG、JPEG 或 WebP 图片。'); return; }
        const nsfw = form.elements.namedItem('nsfw').checked;
        const tags = value('tags').split(/[,，\n]/).map(s => s.trim()).filter(Boolean);
        const note = value('note');
        busy = true;
        Array.from(form.elements).forEach(el => { el.disabled = true; });
        try {
            const images = [];
            for (let i = 0; i < keptImages.length; i++) {
                say(`正在保留原例图 ${i + 1}/${keptImages.length}…`);
                const rawUrl = await urlToDataUrl(L.lobbyImgUrl(keptImages[i].url));
                const data = await shrinkDataUrl(rawUrl, 1024, 0.85);
                images.push({ data, nsfw });
            }
            for (let i = 0; i < selected.length; i++) {
                say(`正在处理新例图 ${i + 1}/${selected.length}…`);
                const data = await shrinkDataUrl(await fileToDataUrl(selected[i]), 1024, 0.85);
                if ((data.split(',')[1]?.length || 0) * 0.75 > 1024 * 1024) throw new Error('例图压缩后仍超过 1MB，请换一张较小的图片。');
                images.push({ data, nsfw });
            }
            const post = { nickname, name, kind: members.length === 1 ? 'artist' : 'group', note, tags, nsfw, content: { artistString, members, ...(negative ? { negative } : {}) }, images };
            if (isEdit) {
                say('正在保存修改…');
                let patched = false;
                try {
                    await L.updatePost(editing.id, post);
                    patched = true;
                } catch (e) {
                    if ([401, 403, 413, 429].includes(e?.status)) throw e;
                }
                if (!patched) {
                    say('正在重新发布并替换旧条目…');
                    await submitCreate(post, note, negative, artistString, members);
                    try { await L.deletePost(editing.id); } catch (e) { console.warn('[智库] 删除旧共享条目失败', e); }
                }
            } else {
                say('正在发布…');
                await submitCreate(post, note, negative, artistString, members);
            }
            d.lobby.nickname = nickname;
            if (nsfw) d.options.lobbyShowNsfw = true;
            commit();
            box.closeModal();
            Object.assign(ui.lobby, { mine: true, q: '', tag: '', tag2: '', kind: '', sort: 'new' });
            ui.view = 'lobby';
            await loadLobby();
            toastr.success(isEdit ? '已更新共享画师串' : '已发布到共享', '智库');
        } catch (e) {
            say(e.message || (isEdit ? '保存失败，请稍后再试。' : '发布失败，请稍后再试。'));
            busy = false;
            Array.from(form.elements).forEach(el => { el.disabled = false; });
        }
    });
}

async function shareToLobby(ref) {
    const d = getData();
    if (!L.serverBase()) { toastr.warning('先到「设置」里填共享服务器地址', '共享'); return; }
    if (!d.lobby.nickname) {
        const n = await promptText('分享时显示的昵称', '');
        if (!n) return;
        d.lobby.nickname = n.slice(0, 24); commit();
    }
    const t = M.resolveTicket(d, ref);
    const ai = await chooseBox('适合哪类？', ['BL', 'BG', 'GB', 'GL', '都适合 / 不分']);
    if (ai == null) return;
    const tagText = await promptText('再加几个标签，方便别人搜索（逗号隔开，比如：厚涂, 男性向）', '');
    if (tagText == null) return;
    const images = [];
    for (const img of t.item.images.slice(0, 6)) {
        try { images.push({ data: await shrinkDataUrl(await urlToDataUrl(imgUrl(img))), nsfw: !!img.nsfw }); } catch { /* 跳过 */ }
    }
    const members = ref.type === 'group'
        ? t.item.members.map(m => ({ tag: d.artists[m.artistId]?.tag, weight: m.weight })).filter(m => m.tag)
        : [{ tag: t.item.tag, weight: 1 }];
    await L.createPost({
        kind: ref.type, name: M.ticketName(d, ref), note: t.item.note || '',
        tags: [...(ai < 4 ? [AUD[ai]] : []), ...tagText.split(/[,，]/).map(s => s.trim()).filter(Boolean)],
        nsfw: images.some(i => i.nsfw),
        content: { artistString: M.ticketString(d, ref), members },
        images,
    });
    toastr.success('已分享', '共享');
}

async function copyFromLobby(p, btn) {
    if (!p) return;
    btn.disabled = true;
    const d = getData();
    if (p.kind === 'character' || p.kind === 'outfit') {
        await copyCharacterFromLobby(p);
    } else {
        let ref;
        if (p.kind === 'artist' || (p.content?.members?.length === 1)) {
            const a = M.ensureArtist(d, p.content.members?.[0]?.tag || p.content.artistString);
            if (p.note && !a.note) a.note = p.note;
            ref = { type: 'artist', id: a.id };
        } else {
            ref = M.createFromString(d, { name: p.name, text: p.content.artistString, note: p.note, neg: p.content.negative || '' });
        }
        if (!ref) throw new Error('这一条里没有画师');
        for (const img of p.images) {
            try { await E.saveImageTo(ref, await urlToDataUrl(L.lobbyImgUrl(img.url)), { nsfw: img.nsfw }); } catch (e) { console.warn(e); }
        }
        commit();
        toastr.success(`已保存到画师库：${p.name}`, '共享');
    }
    p.copied = true; render();
    L.copyPost(p.id).then(r => { p.copies = r.copies; render(); }).catch(() => {});
}

/** 共享里的角色 → 角色页「存下的角色」；衣服 → 选一个角色加上去 */
async function copyCharacterFromLobby(p) {
    const payload = p.content?.payload || {};
    if (p.kind === 'character' && payload.character) {
        const key = C.saveCharacterPost(payload, p.name);
        const c = C.getChar(key);
        if (p.images?.[0]) { try { c.image = '/' + (await uploadImage(await shrinkDataUrl(await urlToDataUrl(L.lobbyImgUrl(p.images[0].url)), 512), `char_${M.uid('')}`)).path; C.saveChar(c); } catch { /* 没图也行 */ } }
        toastr.success(`已存到「角色」页 → 存下的角色：${c.name}`, '共享', { timeOut: 4000 });
        return;
    }
    if (p.kind === 'outfit' && payload.outfit) {
        const targets = [...C.currentCast().map(x => x.char), ...C.freeChars().filter(f => !C.currentCast().some(x => x.key === f.key))];
        if (!targets.length) throw new Error('没有可以加衣服的角色，先打开一张角色卡');
        const i = await chooseBox('这套衣服给谁？', targets.map(t => t.name));
        if (i == null) return;
        const c = targets[i];
        const o = C.outfitFromPost(payload, p.name);
        c.outfits.push(o); c.outfitId = o.id; c.outfitMode = 'fixed';
        C.saveChar(c);
        toastr.success(`「${o.name}」已加给 ${c.name}，并设为固定衣服`, '共享', { timeOut: 4000 });
        return;
    }
    throw new Error('这一条的内容不完整');
}

/** 角色页里分享角色 / 衣服 */
async function shareCharacterPost(kind, c, outfit) {
    const d = getData();
    if (!L.serverBase()) throw new Error('先到设置里填共享服务器地址');
    if (!d.lobby.nickname) {
        const n = await promptText('分享时显示的昵称', '');
        if (!n) return;
        d.lobby.nickname = n.slice(0, 24); commit();
    }
    const ai = await chooseBox('适合哪类？', ['BL', 'BG', 'GB', 'GL', '都适合 / 不分']);
    if (ai == null) return;
    const tagText = await promptText('再加几个标签（逗号隔开，可不填）', '');
    if (tagText == null) return;
    const images = [];
    const pic = ui.charTestImg || (c.kind === 'free' ? c.image : '') || C.avatarUrl(c);
    if (pic) { try { images.push({ data: await shrinkDataUrl(pic.startsWith('data:') ? pic : await urlToDataUrl(pic)), nsfw: false }); } catch { /* 没图也行 */ } }
    const payload = kind === 'character' ? C.characterPayload(c) : { outfit: { name: outfit.name, tags: outfit.tags }, owner: c.name };
    await L.createPost({
        kind, name: kind === 'character' ? c.name : outfit.name, note: kind === 'character' ? C.tagText(c.appearance) : C.tagText(outfit.tags),
        tags: [...(ai < 4 ? [AUD[ai]] : []), ...tagText.split(/[,，]/).map(x => x.trim()).filter(Boolean)],
        content: { payload }, images,
    });
    toastr.success('已分享', '共享');
}

// ═════════════════════ 登记 / 模板编辑 ═════════════════════

async function openRegister() {
    const d = getData();
    const presetFixed = ui.studio.pos || '';
    const box = modal(`
      <h3 class="pc-h3">添加画师 / 画师组</h3>
      <label class="pc-label" for="pc-reg-text">画师串（一位画师就存成单个画师，两位以上存成画师组）</label>
      <textarea id="pc-reg-text" class="pc-textarea mono" placeholder="比如：artist:aaa, 0.8::artist:bbb::, year 2024"></textarea>
      ${presetFixed && /artist\s*:/i.test(presetFixed) ? '<button class="pc-pill dashed" data-m="fromfixed">从生图页的正面提示词里取</button>' : ''}
      <label class="pc-label" for="pc-reg-name">名字（画师组用）</label>
      <input id="pc-reg-name" class="pc-input" placeholder="比如：雾面厚涂">
      <label class="pc-label" for="pc-reg-note">备注</label>
      <input id="pc-reg-note" class="pc-input" placeholder="适合什么题材…">
      <div class="pc-actions"><button class="pc-btn" data-m="cancel">算了</button><button class="pc-btn dark" data-m="ok">添加</button></div>`);
    box.addEventListener('click', ev => {
        const m = ev.target.closest('[data-m]')?.dataset.m;
        if (m === 'fromfixed') box.querySelector('#pc-reg-text').value = M.tokenize(presetFixed).filter(t => t.isArtist).map(t => Math.abs(t.weight - 1) < 0.001 ? t.text : `${t.weight}::${t.text}::`).join(', ');
        if (m === 'cancel') box.closeModal();
        if (m === 'ok') {
            const text = box.querySelector('#pc-reg-text').value;
            const ref = M.createFromString(d, { name: box.querySelector('#pc-reg-name').value.trim(), text, note: box.querySelector('#pc-reg-note').value.trim() });
            if (!ref) { toastr.warning('是空的', '添加'); return; }
            commit();
            box.closeModal();
            ui.view = ref.type; ui.detailId = ref.id; ui.backTo = 'book'; render();
        }
    });
}

// ═════════════════════ 换票抽屉 ═════════════════════

let sheetFilter = 'recent';
function openSwitcher({ onPick } = {}) {
    const d = getData();
    const openedAt = Date.now();
    DOC.querySelector('.pc-sheet-backdrop')?.remove();
    const back = DOC.createElement('div');
    back.className = 'pc-sheet-backdrop fresh'; setTimeout(() => back.classList.remove('fresh'), 400);
    pcMount(back);
    let picked = d.active;
    const charName = E.currentCharacterName();
    let query = '';
    const refsNow = () => {
        const q = query.trim().toLowerCase();
        if (q) {
            const all = [
                ...Object.values(d.groups).sort((a, b) => (b.usedAt || b.createdAt || 0) - (a.usedAt || a.createdAt || 0)).map(g => ({ type: 'group', id: g.id })),
                ...Object.values(d.artists).map(a => ({ type: 'artist', id: a.id })),
            ];
            return all.filter(r => {
                try { return (M.ticketName(d, r) + '\n' + M.ticketString(d, r)).toLowerCase().replace(/_/g, ' ').includes(q.replace(/_/g, ' ')); }
                catch { return false; }
            }).slice(0, 200);
        }
        let refs = [];
        if (sheetFilter === 'recent') refs = d.recent.filter(r => M.resolveTicket(d, r));
        else if (sheetFilter === 'fav') refs = Object.values(d.groups).filter(g => g.fav).map(g => ({ type: 'group', id: g.id }));
        else if (sheetFilter === 'artists') refs = Object.values(d.artists).map(a => ({ type: 'artist', id: a.id }));
        else if (sheetFilter === 'groups') refs = Object.values(d.groups).sort((a, b) => (b.usedAt || b.createdAt) - (a.usedAt || a.createdAt)).map(g => ({ type: 'group', id: g.id }));
        else refs = Object.values(d.groups).filter(g => g.collections.includes(sheetFilter)).map(g => ({ type: 'group', id: g.id }));
        return refs;
    };
    const listHtml = refs => `<div class="pc-hscroll">${refs.map(r => { const c = M.ticketCover(d, r); return `<button class="pc-mini-stub ${M.sameRef(r, picked) ? 'picked' : ''} ${M.sameRef(r, d.active) ? 'active' : ''}" data-s="pick" ${refAttr(r)}>
              <span class="pc-mini-img">${c ? `<img src="${esc(imgUrl(c))}" alt="">` : ''}</span>
              <b>${esc(M.ticketName(d, r))}</b><small>${r.type === 'group' ? `${d.groups[r.id].members.length} 位画师` : '单个画师'}</small></button>`; }).join('') || `<div class="pc-dim">${query.trim() ? '没搜到，换个词试试' : '这里还没有画师串'}</div>`}</div>`;
    const draw = () => {
        const refs = refsNow();
        const bound = E.boundTicketForCurrent();
        const filters = [['recent', '最近用过'], ['fav', '收藏'], ['groups', '全部画师组'], ['artists', '单个画师'], ...Object.values(d.collections).map(c => [c.id, c.name])];
        back.innerHTML = `<section class="pc-sheet" role="dialog" aria-label="切换画师串">
          <div class="pc-sheet-grip" aria-hidden="true"></div>
          <div class="pc-row-between"><div><h3 class="pc-h3">切换画师串</h3></div>
            <button class="pc-icon-btn" data-s="close" aria-label="关闭">${ICON.close}</button></div>
          <div class="pc-current">${seal('在用')}<div class="pc-grow"><b>${d.active ? esc(M.ticketName(d, d.active)) : '没用画师串'}</b><small>${d.active ? esc(M.ticketString(d, d.active)) : '用的是固定提示词里原来的画师'}</small></div>
            ${d.active ? '<button class="pc-pill dashed" data-s="none">不用画师串</button>' : ''}</div>
          <div class="pc-chips">${filters.map(([k, t]) => `<button class="pc-pill ${sheetFilter === k ? 'on' : 'dashed'}" data-s="filter" data-f="${esc(k)}">${esc(t)}</button>`).join('')}</div>
          <input class="pc-input" data-s-q value="${esc(query)}" placeholder="搜画师串名字或画师" style="margin-top:10px;width:100%" autocomplete="off">
          ${listHtml(refs)}
          ${charName ? `<label class="pc-switch"><input type="checkbox" data-s-check="bind" ${bound ? 'checked' : ''}><span></span>绑定到角色卡「${esc(charName)}」<small>以后打开这个角色卡，自动用这个画师串</small></label>` : ''}
          <label class="pc-switch"><input type="checkbox" data-s-check="rotate" ${d.rotate !== 'off' ? 'checked' : ''}><span></span>每生成一张就换一个<small>从收藏（没有就从最近用过）里随机换</small></label>
          <label class="pc-switch"><input type="checkbox" data-s-check="once" ${d.oneShot ? 'checked' : ''}><span></span>只用一次<small>生成一张后，自动换回原来的画师串</small></label>
          <button class="pc-btn dark big" data-s="apply" ${picked ? '' : 'disabled'}>${seal()}${picked ? (onPick ? `用「${esc(M.ticketName(d, picked))}」` : `切换到「${esc(M.ticketName(d, picked))}」`) : '先选一个画师串'}</button>
        </section>`;
    };
    let onceNext = d.oneShot;
    back.addEventListener('click', ev => {
        // 手机上松手后浏览器会补发一次点击，刚打开的 0.4 秒内不响应点空白处关闭
        if (ev.target === back) { if (Date.now() - openedAt > 400) back.remove(); return; }
        const el = ev.target.closest('[data-s]');
        if (!el) return;
        const s = el.dataset.s;
        if (s === 'close') back.remove();
        if (s === 'filter') { sheetFilter = el.dataset.f; query = ''; draw(); }
        if (s === 'pick') { picked = refFrom(el); const box = back.querySelector('.pc-hscroll'), left = box?.scrollLeft || 0, top = box?.scrollTop || 0; draw(); const nb = back.querySelector('.pc-hscroll'); if (nb) { nb.scrollLeft = left; nb.scrollTop = top; } }
        if (s === 'none') { E.setActive(null); E.bindCurrentCharacter(null); back.remove(); }
        if (s === 'apply' && picked && onPick) { onPick(picked); back.remove(); return; }
        if (s === 'apply' && picked) {
            E.setActive(picked, { oneShot: onceNext });
            if (back.querySelector('[data-s-check="bind"]')?.checked) E.bindCurrentCharacter(picked);
            toastr.success(`已切换到：${M.ticketName(d, picked)}${onceNext ? '（只用一次）' : ''}`, '智库', { timeOut: 1800 });
            back.remove();
        }
    });
    const relist = () => {
        const old = back.querySelector('.pc-hscroll');
        if (!old) return;
        const left = old.scrollLeft, top = old.scrollTop;
        old.outerHTML = listHtml(refsNow());
        const n = back.querySelector('.pc-hscroll');
        if (n) { n.scrollLeft = left; n.scrollTop = top; }
    };
    back.addEventListener('input', ev => { if (!ev.target.matches?.('[data-s-q]')) return; query = ev.target.value; if (!ev.isComposing) relist(); });
    back.addEventListener('compositionend', ev => { if (ev.target.matches?.('[data-s-q]')) { query = ev.target.value; relist(); } });
    back.addEventListener('change', ev => {
        const c = ev.target.dataset.sCheck;
        if (c === 'bind') { if (!ev.target.checked) E.bindCurrentCharacter(null); else if (picked) E.bindCurrentCharacter(picked); }
        if (c === 'rotate') { d.rotate = ev.target.checked ? 'random' : 'off'; d.rotatePool = Object.values(d.groups).some(g => g.fav) ? 'fav' : 'recent'; commit(); }
        if (c === 'once') { onceNext = ev.target.checked; }
    });
    draw();
}

// ═════════════════════ 输入框上方的「当前票」 ═════════════════════

function renderChip() {
    const d = getData();
    let chip = DOC.getElementById('pc-chip');
    if (!d.options.showChip) { chip?.remove(); return; }
    const form = DOC.getElementById('send_form');
    if (!form) return;
    if (!chip) {
        chip = DOC.createElement('button');
        chip.id = 'pc-chip';
        chip.type = 'button';
        chip.addEventListener('click', () => openSwitcher());
        form.parentElement.insertBefore(chip, form);
    }
    chip.innerHTML = `${seal('画')}<span>${d.active ? `画师串：${esc(M.ticketName(d, d.active))}${d.oneShot ? '（只用一次）' : ''}` : '没用画师串 · 点这里选'}</span><b>▾</b>`;
    chip.title = d.active ? M.ticketString(d, d.active) : '点一下切换画师串';
}

// ═════════════════════ 数据 ═════════════════════

function importArtistsFromPresets() {
    const s = zSettings() || {};
    const d = getData();
    let n = 0;
    for (const [name, p] of Object.entries(s.yushe || {})) {
        const text = M.tokenize(p.fixedPrompt || '').filter(t => t.isArtist).map(t => Math.abs(t.weight - 1) < 0.001 ? t.text : `${t.weight}::${t.text}::`).join(', ');
        if (!text || Object.values(d.groups).some(g => g.name === name)) continue;
        if (M.createFromString(d, { name, text, note: '从固定提示词预设导入' })) n++;
    }
    commit();
    return n;
}

function exportData() {
    const blob = new Blob([JSON.stringify({ app: 'piaoce', exportedAt: new Date().toISOString(), data: getData() }, null, 2)], { type: 'application/json' });
    const a = DOC.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `画师库_${new Date().toISOString().slice(0, 10)}.json`;
    pcMount(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ═════════════════════ 界面上的小票根 ═════════════════════

function renderStub() {
    const d = getData();
    let stub = DOC.getElementById('pc-stub');
    if (!d.options.showStub) { stub?.remove(); return; }
    if (!stub) {
        stub = DOC.createElement('button');
        stub.id = 'pc-stub';
        stub.type = 'button';
        const y = Number(localStorage.getItem('piaoce_stub_y'));
        stub.style.top = (y > 40 && y < P.innerHeight - 60 ? y : Math.round(P.innerHeight * 0.42)) + 'px';
        let startY = 0, startTop = 0, moved = false, pressTimer = null, longPressed = false;
        stub.addEventListener('pointerdown', ev => {
            startY = ev.clientY; startTop = stub.offsetTop; moved = false; longPressed = false;
            stub.setPointerCapture(ev.pointerId);
            pressTimer = setTimeout(() => { longPressed = true; openWindow('book'); }, 550);
        });
        stub.addEventListener('pointermove', ev => {
            if (!stub.hasPointerCapture(ev.pointerId)) return;
            const dy = ev.clientY - startY;
            if (Math.abs(dy) > 6) { moved = true; clearTimeout(pressTimer); }
            if (moved) stub.style.top = Math.min(P.innerHeight - 60, Math.max(40, startTop + dy)) + 'px';
        });
        stub.addEventListener('pointerup', () => {
            clearTimeout(pressTimer);
            if (moved) localStorage.setItem('piaoce_stub_y', String(stub.offsetTop));
        });
        stub.addEventListener('click', ev => {
            ev.stopPropagation();
            if (moved || longPressed) { moved = false; longPressed = false; return; }
            openSwitcher();
        });
        stub.addEventListener('contextmenu', ev => ev.preventDefault());
        pcMount(stub);
    }
    stub.innerHTML = `<span class="pc-stub-label">画师串</span><b>${esc(d.active ? M.ticketName(d, d.active) : '未选')}</b>${d.oneShot ? '<em>一次</em>' : ''}`;
    stub.title = d.active ? `当前画师串：${M.ticketString(d, d.active)}\n点一下切换，长按打开画师库` : '点一下选画师串，长按打开画师库';
}

// ═════════════════════ 弹窗小工具 ═════════════════════

function modal(inner) {
    const back = DOC.createElement('div');
    back.className = 'pc-modal-backdrop';
    back.innerHTML = `<div class="pc-modal" role="dialog">${inner}</div>`;
    pcMount(back);
    const box = back.querySelector('.pc-modal');
    box.closeModal = () => back.remove();
    const openedAt = Date.now();
    back.addEventListener('click', ev => { if (ev.target === back && Date.now() - openedAt > 400) back.remove(); });
    setTimeout(() => box.querySelector('textarea, input')?.focus(), 30);
    return box;
}
function promptText(title, value = '', multiline = false) {
    return new Promise(resolve => {
        const box = modal(`<h3 class="pc-h3">${esc(title)}</h3>
          ${multiline ? `<textarea class="pc-textarea mono" data-v>${esc(value)}</textarea>` : `<input class="pc-input" data-v value="${esc(value)}">`}
          <div class="pc-actions"><button class="pc-btn" data-m="no">算了</button><button class="pc-btn dark" data-m="ok">好</button></div>`);
        const done = v => { box.closeModal(); resolve(v); };
        box.addEventListener('click', ev => { const m = ev.target.closest('[data-m]')?.dataset.m; if (m === 'ok') done(box.querySelector('[data-v]').value.trim()); if (m === 'no') done(null); });
        box.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !multiline) done(box.querySelector('[data-v]').value.trim()); });
        box.parentElement.addEventListener('click', ev => { if (ev.target === box.parentElement) resolve(null); });
    });
}
function confirmBox(text, { ok = '好', cancel = '算了' } = {}) {
    return new Promise(resolve => {
        const box = modal(`<p class="pc-confirm">${esc(text)}</p><div class="pc-actions"><button class="pc-btn" data-m="no">${esc(cancel)}</button><button class="pc-btn dark" data-m="ok">${esc(ok)}</button></div>`);
        box.addEventListener('click', ev => { const m = ev.target.closest('[data-m]')?.dataset.m; if (m) { box.closeModal(); resolve(m === 'ok'); } });
        box.parentElement.addEventListener('click', ev => { if (ev.target === box.parentElement) resolve(false); });
    });
}
function chooseBox(title, options) {
    return new Promise(resolve => {
        const box = modal(`<h3 class="pc-h3">${esc(title)}</h3><div class="pc-choose">${options.map((o, i) => `<button class="pc-btn wide" data-i="${i}">${esc(o)}</button>`).join('')}</div><div class="pc-actions"><button class="pc-btn" data-m="no">算了</button></div>`);
        box.addEventListener('click', ev => {
            const b = ev.target.closest('[data-i]');
            if (b) { box.closeModal(); resolve(Number(b.dataset.i)); }
            if (ev.target.closest('[data-m="no"]')) { box.closeModal(); resolve(null); }
        });
    });
}
function openViewer(src, list = []) {
    if (!src) return;
    const all = list.length ? list : [src];
    let i = Math.max(0, all.indexOf(src));
    const back = DOC.createElement('div');
    back.className = 'pc-viewer';
    const draw = () => {
        back.innerHTML = `<img src="${esc(all[i])}" alt="">
          <button class="pc-viewer-x" data-v="x" aria-label="关闭">${ICON.close}</button>
          ${all.length > 1 ? `<button class="pc-viewer-nav l" data-v="-1" aria-label="上一张">‹</button><button class="pc-viewer-nav r" data-v="1" aria-label="下一张">›</button><span class="pc-viewer-n">${i + 1} / ${all.length}</span>` : ''}
          <a class="pc-viewer-dl" href="${esc(all[i])}" download="zhiku_${Date.now()}.png" data-v="dl">下载</a>`;
    };
    const go = n => { i = (i + n + all.length) % all.length; draw(); };
    draw();
    back.addEventListener('click', ev => {
        const v = ev.target.closest('[data-v]')?.dataset.v;
        if (v === 'dl') return;
        if (v === '-1' || v === '1') { ev.stopPropagation(); go(Number(v)); return; }
        if (ev.target.tagName === 'IMG') return; // 点图本身不关
        back.remove();
    });
    let sx = null;
    back.addEventListener('touchstart', ev => { sx = ev.touches[0].clientX; }, { passive: true });
    back.addEventListener('touchend', ev => { if (sx == null) return; const dx = ev.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 50 && all.length > 1) go(dx < 0 ? 1 : -1); });
    pcMount(back);
}

const ICON = {
    close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    back: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
    flag: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>',
};

return { openWindow, closeWindow, openInpaintEditor, openOutfitDesigner, openSwitcher, renderChip, importArtistsFromPresets, exportData, renderStub, adaptFloorToComic, renderFloorComic, openComicBook };
})();

// ───── script-entry.js ─────
const __mod_script_entry = (() => {
/**
 * 画师库 · 酒馆助手脚本版入口
 * 不需要智绘姬：填好 NovelAI key 就能用。
 */
const eventSource = new Proxy({}, { get: (_, k) => { const v = __shim.eventSource[k]; return typeof v === 'function' ? v.bind(__shim.eventSource) : v; }, set: (_, k, v) => { __shim.eventSource[k] = v; return true; } });
const event_types = new Proxy({}, { get: (_, k) => { const v = __shim.event_types[k]; return typeof v === 'function' ? v.bind(__shim.event_types) : v; }, set: (_, k, v) => { __shim.event_types[k] = v; return true; } });
const { loadData, onChange } = __mod_store;
const E = __mod_engine;
const N = __mod_nai;
const UI = __mod_ui;
const C = __mod_chars;
const { getData } = __mod_store;
const cleanups = [];


function injectCss() {
    DOC.getElementById('pc-css')?.remove();
    const style = DOC.createElement('style');
    style.id = 'pc-css';
    style.textContent = "/*\n * 画师票册 · 旅馆票卡风\n * 开着「旅馆票卡」美化时直接用它的颜色和字体变量，没开时用下面的默认值。\n */\n@import url(\"https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;500;700&display=swap\");\n\n:root {\n    --pc-mist: var(--tk-accent, #7ea29c);\n    --pc-ink: var(--tk-ink, #3a2a22);\n    --pc-ink-soft: var(--tk-ink-soft, #6e5a4d);\n    --pc-paper: var(--tk-paper, #f4efe4);\n    --pc-paper-2: var(--cl-paper, #ebe4d2);\n    --pc-paper-user: var(--tk-paper-user, #f1e8d3);\n    --pc-gold: var(--tk-gold, #c98a3e);\n    --pc-danger: var(--cl-danger, #9b4f45);\n    --pc-dash: var(--tk-dash, rgba(58, 42, 34, .55));\n    --pc-font: \"Noto Serif SC\", \"Source Han Serif SC\", \"Songti SC\", \"SimSun\", serif;\n    --pc-font-name: \"Noto Serif SC\", \"Source Han Serif SC\", \"Songti SC\", serif;\n    --pc-font-label: ui-monospace, \"SFMono-Regular\", Menlo, Consolas, \"Noto Sans Mono\", monospace;\n    --pc-shadow: 0 4px 0 rgba(26, 22, 18, .22);\n    --pc-wax: var(--pc-gold);\n}\n\n/* ───────── 外框 ───────── */\nbody.pc-lock { overflow: hidden; }\n.pc-overlay {\n    position: fixed; inset: 0; z-index: 2147480000; display: none;\n    background-color: var(--pc-mist);\n    background-image: radial-gradient(rgba(28, 34, 38, .22) 1px, transparent 1.5px);\n    background-size: 7px 7px;\n    color: var(--pc-ink); font-family: var(--pc-font); font-size: 15px; line-height: 1.6;\n}\n.pc-overlay.open { display: block; }\n.pc-overlay *, .pc-sheet *, .pc-modal * { box-sizing: border-box; }\n.pc-overlay ::-webkit-scrollbar, .pc-sheet ::-webkit-scrollbar, .pc-modal ::-webkit-scrollbar { display: none; }\n.pc-overlay *, .pc-sheet *, .pc-modal * { scrollbar-width: none; }\n\n.pc-shell { height: 100%; max-width: 620px; margin: 0 auto; display: flex; flex-direction: column; }\n.pc-head { padding: max(12px, env(safe-area-inset-top)) 12px 0; flex-shrink: 0; }\n.pc-head-card {\n    position: relative; display: flex; align-items: center; gap: 10px;\n    padding: 10px 12px 10px 16px; background: var(--pc-paper);\n    border: 1.5px solid var(--pc-ink); border-radius: 18px; box-shadow: var(--pc-shadow);\n}\n.pc-title { font-family: var(--pc-font-name); font-weight: 700; font-size: 24px; letter-spacing: 4px; line-height: 1.2; }\n.pc-head-ticket { flex: 1; min-width: 0; display: grid; grid-template-columns: auto auto; grid-template-rows: auto auto; justify-content: end; align-items: center; column-gap: 4px; text-align: right; font-size: 13px; border: 0; background: transparent; color: var(--pc-ink); font-family: var(--pc-font); cursor: pointer; padding: 4px; }\n.pc-head-ticket span:not(.pc-seal) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.pc-head-lab { grid-column: 1 / 3; font-size: 10px; letter-spacing: .12em; color: var(--pc-ink-soft); }\n.pc-head-ticket > span { font-weight: 600; max-width: 34vw; }\n.pc-head-caret { font-size: 10px; color: var(--pc-ink-soft); font-weight: 400; }\n.pc-head-ticket em { font-style: normal; font-size: 11px; color: var(--pc-ink-soft); }\n.pc-nav { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 5px; margin-top: 10px; }\n.pc-nav .pc-pill { padding: 0 4px; }\n.pc-body { flex: 1; overflow-y: auto; padding: 12px 12px 120px; -webkit-overflow-scrolling: touch; }\n\n/* ───────── 基础件 ───────── */\n.pc-label { font-size: 12px; color: var(--pc-ink-soft); margin-top: 10px; display: block; }\n.pc-label:first-child { margin-top: 0; }\n.pc-h2 { margin: 2px 0 6px; font-family: var(--pc-font-name); font-weight: 700; font-size: 22px; letter-spacing: 3px; }\n.pc-h3 { margin: 2px 0 10px; font-family: var(--pc-font-name); font-weight: 700; font-size: 19px; letter-spacing: 2px; }\n.mono, .pc-h2.mono { font-family: var(--pc-font-label); letter-spacing: 0; }\n.pc-dim { color: var(--pc-ink-soft); }\n.small { font-size: 12px; }\n.pc-hint { font-size: 12px; color: var(--pc-ink-soft); margin-top: 6px; }\n.pc-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }\n.pc-mt { margin-top: 14px; }\n.pc-mt-s { margin-top: 10px; }\n.pc-grow { flex: 1; min-width: 0; }\n.span2 { grid-column: span 2; }\n.pc-row-between { display: flex; justify-content: space-between; align-items: center; gap: 8px; }\n\n.pc-card { position: relative; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); border-radius: 18px; box-shadow: var(--pc-shadow); }\n.pc-pad { padding: 14px 16px; }\n.pc-pad-s { padding: 10px 12px; }\n.pc-badge { padding: 4px 12px; border-radius: 999px; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); font-size: 13px; }\n\n.pc-pill, .pc-btn, .pc-icon-btn, .pc-back, .pc-linkish, #pc-chip, .pc-seg button, .pc-stepper button {\n    font-family: var(--pc-font); color: var(--pc-ink); cursor: pointer; -webkit-tap-highlight-color: transparent;\n}\n.pc-pill {\n    flex-shrink: 0; min-height: 36px; padding: 0 14px; border-radius: 999px; font-size: 14px;\n    border: 1.5px solid var(--pc-ink); background: var(--pc-paper);\n}\n.pc-pill.dashed { border-style: dashed; border-color: var(--pc-dash); background: rgba(244, 239, 228, .7); }\n.pc-pill.on { background: var(--pc-ink); color: var(--pc-paper); border-style: solid; border-color: var(--pc-ink); }\n.pc-pill.gold { border: 0; background: rgba(201, 138, 62, .2); }\n.pc-pill.nsfw { border-color: var(--pc-danger); color: #7a3a32; font-family: var(--pc-font-label); }\n.pc-pill.nsfw.on { background: var(--pc-danger); color: #fbf8f0; }\n.pc-nav .pc-pill { width: 100%; }\n\n.pc-btn {\n    display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 16px;\n    border: 1.5px solid var(--pc-ink); border-radius: 999px; background: var(--pc-paper); font-size: 14px;\n    box-shadow: var(--pc-shadow); text-decoration: none;\n}\n.pc-btn.dark { background: var(--pc-ink); color: var(--pc-paper); }\n.pc-btn.big { width: 100%; min-height: 54px; font-size: 17px; }\n.pc-btn.wide { width: 100%; }\n.pc-btn.small { min-height: 32px; padding: 0 12px; font-size: 12px; box-shadow: none; }\n.pc-btn.danger { border-color: var(--pc-danger); color: var(--pc-danger); box-shadow: none; }\n.pc-btn:disabled { opacity: .6; cursor: default; }\n.pc-btn:active, .pc-pill:active { transform: translateY(2px); box-shadow: none; }\n\n.pc-icon-btn {\n    flex-shrink: 0; width: 40px; height: 40px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;\n    border: 1.5px dashed var(--pc-dash); background: rgba(244, 239, 228, .9); font-size: 16px;\n}\n.pc-icon-btn.small { width: 30px; height: 30px; border: 0; background: transparent; }\n.pc-icon-btn.gold { border: 0; background: var(--pc-wax); color: #fbf8f0; font-family: var(--pc-font-name); font-weight: 700; }\n.pc-back {\n    display: inline-flex; align-items: center; gap: 4px; min-height: 40px; padding: 0 14px;\n    border: 1.5px dashed var(--pc-dash); border-radius: 999px; background: rgba(244, 239, 228, .9); font-size: 14px;\n}\n.pc-linkish { border: 0; background: transparent; padding: 4px 0; font-size: 14px; color: #26352f; }\n.pc-card .pc-linkish { color: var(--pc-ink); }\n.pc-linkish.strong { font-weight: 700; color: var(--pc-ink); }\n\n/* 蜡封：贯穿整个插件的记号 */\n.pc-seal {\n    flex-shrink: 0; width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;\n    background: var(--pc-wax);\n    color: #fbf8f0; font-family: var(--pc-font-name); font-weight: 700; font-size: 11px; line-height: 1;\n}\n.pc-head-ticket .pc-seal, .pc-current .pc-seal { width: 30px; height: 30px; font-size: 12px; }\n.pc-on-seam { position: absolute; left: 50%; top: 104px; margin-left: -15px; width: 30px; height: 30px; font-size: 13px; z-index: 2; }\n\n/* 票根缺口分隔：虚线两头各挖一个半圆 */\n.pc-notch { position: relative; height: 0; margin: 12px -16px; border-top: 1.5px dashed rgba(58, 42, 34, .45); }\n.pc-notch i { position: absolute; top: -10px; width: 18px; height: 18px; border-radius: 50%; background: var(--pc-mist); border: 1.5px solid var(--pc-ink); }\n.pc-notch i:first-child { left: -10px; clip-path: inset(0 0 0 50%); }\n.pc-notch i:last-child { right: -10px; clip-path: inset(0 50% 0 0); }\n\n/* 输入 */\n.pc-textarea, .pc-input, .pc-field input, .pc-field select, .pc-title-input {\n    width: 100%; border: 0; border-radius: 12px; background: var(--pc-paper-2); color: var(--pc-ink);\n    font-family: var(--pc-font); font-size: 14px; padding: 10px 12px; outline: none; margin-top: 4px;\n}\n.pc-textarea { min-height: 92px; resize: vertical; line-height: 1.6; }\n.pc-textarea.small { min-height: 64px; }\n.pc-textarea.mono, .pc-input.mono { font-family: var(--pc-font-label); font-size: 13px; }\n.pc-title-input { background: transparent; font-family: var(--pc-font-name); font-weight: 700; font-size: 22px; letter-spacing: 3px; padding: 0; margin: 0; }\n.pc-textarea:focus, .pc-input:focus, .pc-field input:focus, .pc-field select:focus { box-shadow: 0 0 0 2px var(--pc-ink); }\n.pc-overlay ::placeholder, .pc-modal ::placeholder { color: #7c6a5d; opacity: 1; }\n.pc-field { display: block; font-size: 12px; color: var(--pc-ink-soft); }\n.pc-field input, .pc-field select { margin-top: 2px; font-family: var(--pc-font-label); font-size: 13px; color: var(--pc-ink); }\n.pc-grid4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 6px; }\n.pc-grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 12px; }\n.pc-grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }\n.pc-details summary { cursor: pointer; color: var(--pc-ink-soft); font-size: 13px; margin-top: 8px; }\n.pc-search { display: flex; align-items: center; gap: 8px; margin-top: 12px; height: 46px; padding: 0 16px; border: 1.5px dashed var(--pc-dash); border-radius: 999px; background: var(--pc-paper); color: var(--pc-ink); }\n.pc-search input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; font-family: var(--pc-font); font-size: 14px; color: var(--pc-ink); }\n\n.pc-switch { display: flex; align-items: center; gap: 10px; min-height: 42px; font-size: 14px; cursor: pointer; flex-wrap: wrap; }\n.pc-switch small { flex-basis: 100%; padding-left: 56px; margin-top: -6px; font-size: 11px; color: var(--pc-ink-soft); }\n.pc-switch input { position: absolute; opacity: 0; width: 1px; height: 1px; }\n.pc-switch > span { flex-shrink: 0; position: relative; width: 46px; height: 26px; border-radius: 999px; background: rgba(58, 42, 34, .18); }\n.pc-switch > span::after { content: \"\"; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: var(--pc-wax); transition: left .15s; }\n.pc-switch input:checked + span { background: var(--pc-ink); }\n.pc-switch input:checked + span::after { left: 23px; }\n.pc-switch input:focus-visible + span { box-shadow: 0 0 0 2px var(--pc-gold); }\n\n.pc-slider { display: grid; grid-template-columns: 56px 1fr 40px; align-items: center; gap: 8px; font-size: 12px; color: var(--pc-ink-soft); }\n.pc-slider b { font-family: var(--pc-font-label); font-weight: 400; color: var(--pc-ink); }\n.pc-slider input { -webkit-appearance: none; appearance: none; width: 100%; height: 8px; border-radius: 999px; background: rgba(58, 42, 34, .14); outline: none; }\n.pc-slider input::-webkit-slider-thumb { -webkit-appearance: none; width: 22px; height: 22px; border-radius: 50%; background: var(--pc-wax); cursor: pointer; }\n.pc-slider input::-moz-range-thumb { width: 22px; height: 22px; border: 0; border-radius: 50%; background: var(--pc-gold); cursor: pointer; }\n\n.pc-chips { display: flex; gap: 6px; overflow-x: auto; margin-top: 10px; padding-bottom: 2px; }\n.pc-chips.wrap { flex-wrap: wrap; overflow: visible; margin-top: 6px; }\n.pc-chips.tiny { margin-top: 4px; }\n.pc-tagchip { font-size: 11px; padding: 1px 8px; border-radius: 999px; border: 1px dashed var(--pc-dash); }\n.pc-tagchip.nsfw { border-color: var(--pc-danger); color: #7a3a32; font-family: var(--pc-font-label); }\n.pc-quote { margin: 6px 0 0; padding: 10px 12px; border-radius: 12px; background: rgba(201, 138, 62, .16); font-size: 14px; line-height: 1.7; word-break: break-word; }\n.pc-quote.small { font-size: 12px; background: rgba(58, 42, 34, .07); color: var(--pc-ink-soft); }\n.pc-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; }\n.pc-actions.wrap { flex-wrap: wrap; justify-content: flex-start; }\n.pc-seg { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 4px; border-radius: 999px; background: rgba(244, 239, 228, .6); }\n.pc-seg button { min-height: 36px; border: 1.5px solid transparent; border-radius: 999px; background: transparent; font-size: 14px; }\n.pc-seg button.on { border-color: var(--pc-ink); background: var(--pc-paper); font-weight: 700; }\n.pc-empty { padding: 26px 16px; text-align: center; border: 1.5px dashed var(--pc-dash); border-radius: 16px; background: rgba(244, 239, 228, .6); display: flex; flex-direction: column; gap: 4px; }\n.pc-empty span { font-size: 13px; color: var(--pc-ink-soft); }\n\n/* 底部常驻按钮条，下面淡出到雾青底 */\n.pc-bottom-bar {\n    position: fixed; left: 0; right: 0; bottom: 0; z-index: 2; display: flex; gap: 8px; justify-content: center;\n    padding: 40px max(12px, calc(50vw - 298px)) max(18px, env(safe-area-inset-bottom));\n    background: linear-gradient(to bottom, rgba(126, 162, 156, 0), var(--pc-mist) 55%); pointer-events: none;\n}\n.pc-bottom-bar > * { pointer-events: auto; flex: 1; max-width: 320px; }\n\n/* ───────── 票卡（画师 / 画师组） ───────── */\n.pc-ticket { position: relative; min-width: 0; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); border-radius: 16px; box-shadow: var(--pc-shadow); cursor: pointer; }\n.pc-ticket.active { box-shadow: 0 0 0 3px var(--pc-gold), var(--pc-shadow); }\n.pc-ticket-img { height: 120px; border-radius: 14.5px 14.5px 0 0; overflow: hidden; background: #cdbfa8; -webkit-mask-image: linear-gradient(#000 72%, transparent); mask-image: linear-gradient(#000 72%, transparent); display: flex; align-items: center; justify-content: center; }\n.pc-ticket-img img { width: 100%; height: 100%; object-fit: cover; }\n.pc-ticket-img span { font-size: 12px; color: var(--pc-ink-soft); }\n.pc-ticket .pc-notch { margin: 4px 0 0; }\n.pc-ticket-text { padding: 12px 12px 12px; display: flex; flex-direction: column; gap: 3px; min-width: 0; }\n.pc-ticket-text b { font-family: var(--pc-font-name); font-size: 16px; overflow-wrap: anywhere; }\n.pc-ticket-text small { font-size: 12px; line-height: 1.5; color: var(--pc-ink-soft); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-all; }\n.pc-ticket-text em { font-style: normal; font-size: 11px; color: var(--pc-ink-soft); }\n\n.pc-thumbs { display: flex; gap: 8px; overflow-x: auto; margin-top: 10px; padding: 2px; }\n.pc-thumb-wrap { position: relative; flex-shrink: 0; }\n.pc-thumb { position: relative; flex-shrink: 0; width: 92px; height: 120px; border-radius: 12px; border: 1.5px solid var(--pc-ink); overflow: hidden; background: #cdbfa8; cursor: zoom-in; display: flex; align-items: center; justify-content: center; }\n.pc-thumbs.small .pc-thumb { width: 64px; height: 84px; border-radius: 10px; }\n.pc-thumb img { width: 100%; height: 100%; object-fit: cover; }\n.pc-thumb-add { border-style: dashed; border-color: var(--pc-dash); background: transparent; cursor: pointer; font-size: 12px; text-align: center; line-height: 1.4; color: var(--pc-ink); font-family: var(--pc-font); }\n.pc-thumb-empty { cursor: default; }\n.pc-tag-mini { position: absolute; left: 5px; bottom: 5px; padding: 0 6px; border-radius: 999px; background: rgba(244, 239, 228, .92); font-family: var(--pc-font-label); font-size: 9px; color: var(--pc-ink); }\n.pc-nsfw-hide { border-style: dashed; border-color: var(--pc-danger); background: rgba(244, 239, 228, .6); }\n.pc-nsfw-note { font-size: 11px; color: #7a3a32; text-align: center; padding: 4px; }\n.pc-thumb-del { position: absolute; right: -6px; top: -6px; width: 24px; height: 24px; border-radius: 50%; border: 1.5px solid var(--pc-ink); background: var(--pc-paper); color: var(--pc-ink); font-size: 13px; line-height: 1; cursor: pointer; }\n.pc-stepper { display: flex; align-items: center; gap: 2px; border: 1px dashed var(--pc-dash); border-radius: 999px; padding: 2px; flex-shrink: 0; }\n.pc-stepper button { width: 30px; height: 30px; border: 0; border-radius: 50%; background: transparent; font-size: 16px; }\n.pc-stepper span { min-width: 34px; text-align: center; font-family: var(--pc-font-label); font-size: 13px; }\n\n.pc-ticket-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 8px 0 4px; }\n.pc-stub-chip { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 0 4px 0 6px; border-radius: 999px; background: rgba(201, 138, 62, .2); font-size: 14px; }\n.pc-x { width: 26px; height: 26px; border: 0; border-radius: 50%; background: transparent; color: var(--pc-ink-soft); font-size: 16px; cursor: pointer; }\n.pc-result img { display: block; width: 100%; border-radius: 16.5px 16.5px 0 0; cursor: zoom-in; }\n.pc-result .pc-actions { padding: 0 12px 12px; flex-wrap: wrap; }\n\n/* 批量 */\n.pc-batch-cell { position: relative; height: 150px; border-radius: 12px; border: 1.5px dashed var(--pc-dash); background: rgba(244, 239, 228, .6); overflow: hidden; display: flex; align-items: center; justify-content: center; font-size: 12px; color: var(--pc-ink-soft); }\n.pc-batch-cell.done { border-style: solid; border-color: var(--pc-ink); }\n.pc-batch-cell.error { border-color: var(--pc-danger); color: #7a3a32; }\n.pc-batch-cell img { width: 100%; height: 100%; object-fit: cover; }\n.pc-batch-name { position: absolute; left: 5px; right: 5px; bottom: 5px; display: flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; background: rgba(244, 239, 228, .94); font-family: var(--pc-font-label); font-size: 10px; color: var(--pc-ink); white-space: nowrap; overflow: hidden; }\n\n/* 氛围 */\n.pc-hscroll { display: flex; gap: 10px; overflow-x: auto; padding: 4px 2px 8px; margin-top: 10px; }\n.pc-vibe-set { flex-shrink: 0; width: 120px; padding: 8px 8px 10px; border-radius: 14px; background: var(--pc-paper); border: 1.5px dashed var(--pc-dash); display: flex; flex-direction: column; gap: 3px; text-align: left; cursor: pointer; color: var(--pc-ink); font-family: var(--pc-font); }\n.pc-vibe-set.on { border: 1.5px solid var(--pc-ink); box-shadow: var(--pc-shadow); }\n.pc-vibe-set.add { align-items: center; justify-content: center; text-align: center; min-height: 130px; background: rgba(244, 239, 228, .6); }\n.pc-vibe-set small { font-family: var(--pc-font-label); font-size: 10px; color: var(--pc-ink-soft); }\n.pc-mosaic { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; height: 72px; }\n.pc-mosaic i { border-radius: 6px; background: #b8b0a2 center/cover no-repeat; }\n.pc-vibe-row { display: flex; gap: 12px; align-items: center; }\n.pc-vibe-row .pc-thumb { width: 64px; height: 64px; border-radius: 10px; }\n\n/* 大堂：票根横版 */\n.pc-list { display: flex; flex-direction: column; gap: 12px; }\n.pc-lobby-card { position: relative; display: flex; min-height: 136px; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); border-radius: 16px; box-shadow: var(--pc-shadow); }\n.pc-lobby-img { position: relative; width: 104px; flex-shrink: 0; border-radius: 14.5px 0 0 14.5px; overflow: hidden; background: #cdbfa8; display: flex; align-items: center; justify-content: center; cursor: zoom-in; }\n.pc-lobby-img img { width: 100%; height: 100%; object-fit: cover; }\n.pc-lobby-img span { font-size: 12px; color: var(--pc-ink-soft); }\n.pc-lobby-img em { position: absolute; right: 6px; bottom: 6px; font-style: normal; font-family: var(--pc-font-label); font-size: 10px; padding: 0 6px; border-radius: 999px; background: rgba(244, 239, 228, .9); color: var(--pc-ink); }\n.pc-lobby-perf { position: relative; width: 0; border-left: 1.5px dashed rgba(58, 42, 34, .45); }\n.pc-lobby-perf::before, .pc-lobby-perf::after { content: \"\"; position: absolute; left: -9.5px; width: 16px; height: 16px; border-radius: 50%; background: var(--pc-mist); border: 1.5px solid var(--pc-ink); }\n.pc-lobby-perf::before { top: -10px; clip-path: inset(50% 0 0 0); }\n.pc-lobby-perf::after { bottom: -10px; clip-path: inset(0 0 50% 0); }\n.pc-lobby-text { flex: 1; min-width: 0; padding: 8px 12px 10px 14px; display: flex; flex-direction: column; gap: 3px; }\n.pc-lobby-text b { font-family: var(--pc-font-name); font-size: 16px; }\n.pc-lobby-text small { font-size: 12px; color: var(--pc-ink-soft); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-all; }\n\n/* ───────── 输入框上方的「当前票」 ───────── */\n#pc-chip {\n    display: inline-flex; align-items: center; gap: 8px; max-width: calc(100% - 16px); margin: 0 8px 6px; height: 34px; padding: 0 12px 0 6px;\n    border: 1.5px solid var(--pc-ink); border-radius: 999px; background: var(--pc-paper); box-shadow: 0 3px 0 rgba(26, 22, 18, .2);\n    font-size: 13px; align-self: flex-start;\n}\n#pc-chip span:not(.pc-seal) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n#pc-chip b { font-weight: 400; color: var(--pc-ink-soft); }\n.pc-menu-seal { display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: var(--pc-wax); }\n\n/* ───────── 换票抽屉 / 弹窗 / 看大图 ───────── */\n.pc-sheet-backdrop, .pc-modal-backdrop { position: fixed; inset: 0; z-index: 2147480010; background: rgba(28, 34, 38, .4); display: flex; color: var(--pc-ink); font-family: var(--pc-font); }\n.pc-sheet-backdrop { align-items: flex-end; justify-content: center; }\n.pc-sheet {\n    width: 100%; max-width: 620px; max-height: 88vh; overflow-y: auto; padding: 8px 18px max(20px, env(safe-area-inset-bottom));\n    background: var(--pc-paper); border: 1.5px solid var(--pc-ink); border-bottom: 0; border-radius: 24px 24px 0 0;\n    display: flex; flex-direction: column; gap: 6px; animation: pc-up .2s ease-out;\n}\n@keyframes pc-up { from { transform: translateY(30px); opacity: .4; } }\n.pc-sheet-grip { width: 44px; height: 5px; border-radius: 3px; background: rgba(58, 42, 34, .3); margin: 2px auto 6px; }\n.pc-current { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; background: rgba(201, 138, 62, .18); }\n.pc-current b { display: block; font-family: var(--pc-font-name); }\n.pc-current small { display: block; font-size: 12px; color: var(--pc-ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.pc-mini-stub { flex-shrink: 0; width: 112px; padding: 0; border-radius: 14px; background: var(--pc-paper); border: 1.5px dashed var(--pc-dash); display: flex; flex-direction: column; overflow: hidden; cursor: pointer; text-align: left; color: var(--pc-ink); font-family: var(--pc-font); }\n.pc-mini-stub.active { border: 1.5px solid var(--pc-ink); }\n.pc-mini-stub.picked { border: 2.5px solid var(--pc-gold); box-shadow: 0 4px 0 rgba(201, 138, 62, .4); }\n.pc-mini-img { display: block; height: 96px; background: #cdbfa8; }\n.pc-mini-img img { width: 100%; height: 100%; object-fit: cover; }\n.pc-mini-stub b { font-family: var(--pc-font-name); font-size: 13px; padding: 6px 8px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.pc-mini-stub small { font-family: var(--pc-font-label); font-size: 10px; color: var(--pc-ink-soft); padding: 0 8px 8px; }\n\n.pc-modal-backdrop { align-items: center; justify-content: center; padding: 16px; }\n.pc-modal { width: 100%; max-width: 480px; max-height: 90vh; overflow-y: auto; padding: 16px 18px; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); border-radius: 18px; box-shadow: var(--pc-shadow); }\n.pc-confirm { margin: 0; font-size: 15px; line-height: 1.7; }\n.pc-choose { display: flex; flex-direction: column; gap: 8px; }\n.pc-viewer { position: fixed; inset: 0; z-index: 2147480020; background: rgba(20, 18, 16, .88); display: flex; align-items: center; justify-content: center; padding: 12px; cursor: zoom-out; }\n.pc-viewer img { max-width: 100%; max-height: calc(100% - 70px); object-fit: contain; border-radius: 12px; border: 1.5px solid var(--pc-paper); cursor: default; }\n.pc-viewer-x { position: absolute; top: 14px; right: 14px; width: 42px; height: 42px; border-radius: 50%; border: 1.5px solid var(--pc-paper) !important; background: rgba(20,18,16,.6) !important; color: var(--pc-paper) !important; display: grid; place-items: center; cursor: pointer; }\n.pc-viewer-nav { position: absolute; top: 50%; transform: translateY(-50%); width: 40px; height: 56px; border-radius: 20px; border: 0 !important; background: rgba(243,238,226,.18) !important; color: var(--pc-paper) !important; font-size: 26px; cursor: pointer; }\n.pc-viewer-nav.l { left: 8px; } .pc-viewer-nav.r { right: 8px; }\n.pc-viewer-n { position: absolute; bottom: 22px; left: 20px; color: var(--pc-paper); font-size: 13px; letter-spacing: .1em; }\n.pc-viewer-dl { position: absolute; bottom: 14px; right: 16px; padding: 8px 18px; border-radius: 999px; border: 1.5px solid var(--pc-paper); color: var(--pc-paper) !important; text-decoration: none; font-size: 13px; }\n\n@media (max-width: 420px) {\n    .pc-grid4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n    .pc-grid3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n    .pc-head-ticket span:not(.pc-seal) { max-width: 30vw; }\n    .pc-title { font-size: 21px; letter-spacing: 2px; }\n}\n\n/* ═════════ 智绘姬原有设置面板：换成票卡样子 ═════════ */\n#st-chatu8-settings .st-chatu8-modal-backdrop {\n    background-color: var(--pc-mist) !important;\n    background-image: radial-gradient(rgba(28, 34, 38, .22) 1px, transparent 1.5px) !important;\n    background-size: 7px 7px !important;\n}\n#st-chatu8-settings .st-chatu8-modal-content {\n    background: var(--pc-paper) !important; border: 1.5px solid var(--pc-ink) !important; border-radius: 18px !important;\n    box-shadow: var(--pc-shadow) !important; font-family: var(--pc-font); color: var(--pc-ink);\n}\n#st-chatu8-settings .st-chatu8-modal-header h2 { font-family: var(--pc-font-name); letter-spacing: 3px; color: var(--pc-ink) !important; }\n#st-chatu8-settings .st-chatu8-ai-heart-icon,\n#st-chatu8-ai-trigger { display: none !important; }\n#st-chatu8-settings .st-chatu8-nav-link { border-radius: 999px !important; border: 1.5px dashed var(--pc-dash); font-family: var(--pc-font); }\n#st-chatu8-settings .st-chatu8-nav-link.active { background: var(--pc-ink) !important; color: var(--pc-paper) !important; border-style: solid; border-color: var(--pc-ink); }\n#st-chatu8-settings .st-chatu8-settings-section {\n    background: var(--pc-paper) !important; border: 1.5px solid var(--pc-ink) !important; border-radius: 16px !important; box-shadow: var(--pc-shadow) !important;\n}\n#st-chatu8-settings .st-chatu8-settings-section h3 { font-family: var(--pc-font-name); letter-spacing: 2px; border-bottom: 1.5px dashed rgba(58, 42, 34, .45) !important; }\n#st-chatu8-settings .st-chatu8-btn, #st-chatu8-settings .st-chatu8-sidebar-btn {\n    border-radius: 999px !important; border: 1.5px solid var(--pc-ink) !important; background: var(--pc-paper) !important; color: var(--pc-ink) !important;\n    box-shadow: 0 3px 0 rgba(26, 22, 18, .2) !important; font-family: var(--pc-font);\n}\n#st-chatu8-settings .st-chatu8-text-input, #st-chatu8-settings .st-chatu8-select, #st-chatu8-settings textarea {\n    border-radius: 12px !important; border: 0 !important; background: var(--pc-paper-2) !important; color: var(--pc-ink) !important; font-family: var(--pc-font);\n}\n#st-chatu8-settings .st-chatu8-slider { background: rgba(58, 42, 34, .18) !important; }\n#st-chatu8-settings input:checked + .st-chatu8-slider { background: var(--pc-ink) !important; }\n#st-chatu8-settings .st-chatu8-slider::before { background: var(--pc-paper) !important; }\n#st-chatu8-settings input:checked + .st-chatu8-slider::before { background: var(--pc-gold) !important; }\n#st-chatu8-settings ::-webkit-scrollbar { display: none; }\n#st-chatu8-settings * { scrollbar-width: none; }\n\n/* ───────── 界面上的小票根（入口） ───────── */\n#pc-stub {\n    position: fixed; right: 0; z-index: 3000; display: flex; flex-direction: column; align-items: center; gap: 2px;\n    width: 46px; padding: 10px 4px 10px 8px; border: 1.5px solid var(--pc-ink); border-right: 0; border-radius: 12px 0 0 12px;\n    background: var(--pc-paper); color: var(--pc-ink); font-family: var(--pc-font); box-shadow: -2px 3px 0 rgba(26, 22, 18, .2);\n    touch-action: none; cursor: pointer; -webkit-tap-highlight-color: transparent;\n}\n#pc-stub::before {\n    content: \"\"; position: absolute; left: 4px; top: 8px; bottom: 8px; border-left: 1.5px dashed rgba(58, 42, 34, .45);\n}\n#pc-stub .pc-stub-label { font-size: 10px; color: var(--pc-ink-soft); writing-mode: vertical-rl; letter-spacing: 2px; }\n#pc-stub b { font-family: var(--pc-font-name); font-size: 13px; writing-mode: vertical-rl; max-height: 7.5em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: 1px; }\n#pc-stub em { font-style: normal; font-size: 10px; padding: 1px 4px; border-radius: 4px; background: var(--pc-gold); color: #fbf8f0; }\n\n/* 直接放在雾青底上的说明文字要深一点，才看得清 */\n.pc-body > .pc-hint, .pc-body > .pc-chips .pc-dim, .pc-body > .pc-dim { color: #1f2d28; }\n\n.pc-sent { background: #fbf8f0; box-shadow: inset 0 0 0 1.5px var(--pc-ink); }\n.pc-warn { margin-top: 8px; padding: 8px 10px; border-radius: 10px; background: rgba(155, 79, 69, .12); color: #7a3a32; font-size: 13px; line-height: 1.6; }\n\n/* 输入框的占位文字统一颜色（酒馆主题可能会改成别的颜色） */\n.pc-overlay input::placeholder, .pc-overlay textarea::placeholder, .pc-modal input::placeholder, .pc-modal textarea::placeholder { color: #8a7a6d !important; opacity: 1; }\n.pc-field select, .pc-field input { font-family: var(--pc-font) !important; }\n.pc-field input[data-trans=\"url\"], .pc-field input[data-trans=\"key\"], .pc-field select[data-trans=\"model\"], .pc-field input[data-trans=\"model\"] { font-family: var(--pc-font-label) !important; }\n\n/* 酒馆主题会改 textarea / input 的底色、边框和字体，这里锁住 */\n.pc-overlay textarea, .pc-overlay input:not([type=\"checkbox\"]):not([type=\"range\"]):not([type=\"file\"]), .pc-overlay select,\n.pc-sheet-backdrop textarea, .pc-sheet-backdrop input:not([type=\"checkbox\"]):not([type=\"range\"]):not([type=\"file\"]), .pc-sheet-backdrop select,\n.pc-inpaint textarea, .pc-inpaint input:not([type=\"checkbox\"]):not([type=\"range\"]):not([type=\"file\"]),\n.pc-modal textarea, .pc-modal input:not([type=\"checkbox\"]):not([type=\"range\"]):not([type=\"file\"]), .pc-modal select {\n    background: var(--pc-paper-2) !important; color: var(--pc-ink) !important; border: 0 !important; outline: none !important;\n    box-shadow: none !important; font-family: var(--pc-font) !important; -webkit-text-fill-color: var(--pc-ink);\n}\n.pc-overlay .pc-search input:not([type=\"checkbox\"]):not([type=\"range\"]):not([type=\"file\"]) { background: transparent !important; }\n.pc-overlay .pc-dhead input.pc-dtitle:not([type=\"checkbox\"]):not([type=\"range\"]):not([type=\"file\"]) { background: transparent !important; color: var(--pc-paper) !important; -webkit-text-fill-color: var(--pc-paper); font-family: var(--pc-font-name) !important; padding: 0; }\n.pc-sheet-backdrop textarea:focus { box-shadow: 0 0 0 2px var(--pc-ink) !important; }\n.pc-overlay textarea:focus, .pc-overlay input:focus, .pc-overlay select:focus,\n.pc-modal textarea:focus, .pc-modal input:focus { box-shadow: 0 0 0 2px var(--pc-ink) !important; }\n.pc-overlay .pc-sent { background: #fbf8f0 !important; box-shadow: inset 0 0 0 1.5px var(--pc-ink) !important; }\n.pc-overlay .mono, .pc-overlay textarea.mono, .pc-modal textarea.mono { font-family: var(--pc-font-label) !important; font-size: 13px; }\n.pc-sent-box { padding: 0 12px 12px; }\n.pc-sent-box summary { padding: 4px 0; }\n\n/* ───────── 生图页（新版） ───────── */\n.pc-artline { display: flex; align-items: center; gap: 10px; margin-top: 6px; padding: 10px 12px; border-radius: 14px; background: rgba(201, 138, 62, .16); }\n.pc-artline .pc-seal { width: 28px; height: 28px; }\n.pc-artcover { width: 46px; height: 46px; border-radius: 12px; object-fit: cover; object-position: top; border: 1.5px solid var(--pc-ink); flex-shrink: 0; cursor: zoom-in; }\n.pc-artline b { display: block; font-size: 15px; }\n.pc-artline small { display: block; font-size: 11px; color: var(--pc-ink-soft); }\n.pc-artline .pc-pill { min-height: 34px; padding: 0 14px; flex-shrink: 0; }\n.pc-grow { flex: 1; min-width: 0; }\n.pc-textarea.big { min-height: 180px; }\n.pc-cfg { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--pc-ink-soft); }\n.pc-overlay .pc-cfg input { width: 64px !important; margin: 0; border: 0; border-radius: 10px; padding: 7px 8px; background: var(--pc-paper-2) !important; font-family: var(--pc-font-label) !important; }\n.pc-fold { margin-top: 10px; border-radius: 16px; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); box-shadow: var(--pc-shadow); }\n.pc-fold > summary { list-style: none; display: flex; align-items: center; gap: 10px; padding: 12px 16px; cursor: pointer; }\n.pc-fold > summary::-webkit-details-marker { display: none; }\n.pc-fold > summary b { font-size: 15px; white-space: nowrap; }\n.pc-fold > summary i { font-style: normal; flex: 1; min-width: 0; font-size: 12px; color: var(--pc-ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: right; }\n.pc-fold > summary::after { content: \"›\"; font-size: 20px; color: var(--pc-ink-soft); transition: transform .15s; }\n.pc-fold[open] > summary::after { transform: rotate(90deg); }\n.pc-fold-in { padding: 0 16px 14px; }\n.pc-field.span4 { grid-column: span 4; }\n.pc-field.span2 { grid-column: span 2; }\n.pc-seg.three { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 6px; }\n.pc-seg.three button { font-size: 13px; padding: 0 4px; }\n.pc-keyrow { display: flex; gap: 8px; align-items: center; }\n.pc-keyrow input { flex: 1; min-width: 0; }\n.pc-keyrow .pc-pill { min-height: 38px; flex-shrink: 0; }\n.pc-warn-card { background: #f6e3cf; }\n.pc-warn-text { color: var(--pc-danger); }\n.pc-card .pc-seg { background: var(--pc-paper-2); }\n\n/* ───────── 画师库（新版） ───────── */\n.pc-toprow { display: flex; gap: 8px; align-items: center; }\n.pc-toprow .pc-search { flex: 1; margin: 0; min-width: 0; }\n.pc-vt { display: flex; flex-shrink: 0; padding: 3px; border-radius: 999px; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); box-shadow: var(--pc-shadow); }\n.pc-vt button { width: 36px; height: 36px; border: 0; border-radius: 50%; background: transparent; color: var(--pc-ink); display: flex; align-items: center; justify-content: center; cursor: pointer; }\n.pc-vt button svg { width: 17px; height: 17px; }\n.pc-vt button.on { background: var(--pc-ink); color: var(--pc-paper); }\n.pc-add { flex-shrink: 0; width: 46px; height: 46px; border-radius: 50%; border: 0; background: var(--pc-ink); color: var(--pc-paper); font-size: 24px; box-shadow: var(--pc-shadow); cursor: pointer; }\n.pc-use { position: absolute; right: 8px; top: 8px; z-index: 2; width: 34px; height: 34px; border-radius: 50%; border: 1.5px solid var(--pc-ink); background: var(--pc-paper); color: var(--pc-ink); display: flex; align-items: center; justify-content: center; padding: 0; cursor: pointer; }\n.pc-use svg { width: 16px; height: 16px; }\n.pc-use.on { background: var(--pc-gold); border-color: var(--pc-gold); color: #fff; }\n.pc-li .pc-use, .pc-dhead .pc-use { position: static; flex-shrink: 0; }\n.pc-dhead .pc-use { width: 44px; height: 44px; }\n.pc-tip { font-size: 11px; color: var(--pc-paper); opacity: .9; margin-top: 6px; }\n.pc-center { text-align: center; }\n.pc-pill.tiny { min-height: 30px; padding: 0 12px; font-size: 12px; }\n.pc-pill.danger { color: var(--pc-danger); border-color: var(--pc-danger); }\n.pc-ticket .pc-ticket-img { height: 150px; }\n.pc-ticket-text small { -webkit-line-clamp: 1; }\n.pc-li { position: relative; margin-top: 12px; padding: 12px 14px; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); border-radius: 16px; box-shadow: var(--pc-shadow); }\n.pc-li.active { box-shadow: 0 0 0 3px var(--pc-gold), var(--pc-shadow); }\n.pc-li-name { border: 0; background: none; padding: 0; font-family: var(--pc-font-name); font-weight: 700; font-size: 17px; color: var(--pc-ink); cursor: pointer; text-align: left; }\n.pc-li-str { font-size: 12px; color: var(--pc-ink-soft); margin-top: 2px; word-break: break-all; }\n.pc-li-imgs { display: flex; gap: 6px; margin-top: 10px; overflow-x: auto; scrollbar-width: none; }\n.pc-li-imgs::-webkit-scrollbar { display: none; }\n.pc-li-imgs img { width: 64px; height: 88px; object-fit: cover; border-radius: 10px; flex-shrink: 0; cursor: pointer; }\n.pc-textarea.tiny { min-height: 40px; font-size: 13px; padding: 8px 10px; margin-top: 8px; }\n.pc-sheet-img { width: 86px; height: 120px; object-fit: cover; border-radius: 12px; flex-shrink: 0; }\n.pc-sheet-img.add { border: 1.5px dashed var(--pc-dash); background: transparent; font-family: var(--pc-font); font-size: 12px; color: var(--pc-ink); cursor: pointer; }\n.pc-gallery { display: flex; gap: 10px; overflow-x: auto; margin-top: 12px; scrollbar-width: none; }\n.pc-gallery::-webkit-scrollbar { display: none; }\n.pc-gal-item { position: relative; flex-shrink: 0; }\n.pc-gal-item .pc-thumb { width: 150px; height: 220px; border-radius: 14px; }\n.pc-gal-add { flex-shrink: 0; width: 110px; height: 220px; border-radius: 14px; border: 1.5px dashed var(--pc-paper); background: rgba(244, 239, 228, .55); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; font-family: var(--pc-font); font-size: 13px; color: var(--pc-ink); cursor: pointer; }\n.pc-gal-add b { font-size: 26px; font-weight: 400; }\n.pc-tplrow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; font-size: 12px; color: var(--pc-paper); }\n.pc-tplrow .pc-pill { min-height: 30px; padding: 0 12px; font-size: 12px; }\n.pc-dhead { display: flex; align-items: center; gap: 10px; }\n.pc-round { width: 40px; height: 40px; flex-shrink: 0; border-radius: 50%; border: 1.5px solid var(--pc-ink); background: var(--pc-paper); color: var(--pc-ink); font-size: 20px; display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; }\n.pc-round.dashed { border-style: dashed; border-color: var(--pc-dash); background: transparent; }\n.pc-round svg { width: 17px; height: 17px; }\n.pc-dtitle { flex: 1; min-width: 0; margin: 0; font-family: var(--pc-font-name); font-weight: 700; font-size: 22px; letter-spacing: 2px; color: var(--pc-paper); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.pc-overlay input.pc-dtitle { background: transparent !important; color: var(--pc-paper) !important; border: 0 !important; padding: 0; font-family: var(--pc-font-name) !important; }\n.pc-strrow { display: flex; gap: 8px; align-items: flex-start; }\n.pc-strrow p { flex: 1; margin: 6px 0 0; }\n.pc-block { display: block; }\n.pc-mem { display: flex; align-items: center; gap: 10px; padding: 10px 0; }\n.pc-mem + .pc-mem { border-top: 1.5px dashed rgba(58, 42, 34, .16); }\n.pc-mem-av { width: 44px; height: 44px; flex-shrink: 0; border-radius: 12px; overflow: hidden; border: 0; padding: 0; background: #cdbfa8; cursor: pointer; }\n.pc-mem-av img { width: 100%; height: 100%; object-fit: cover; }\n.pc-mem-name { flex: 1; min-width: 0; border: 0; background: none; padding: 0; text-align: left; color: var(--pc-ink); cursor: pointer; }\n.pc-mem-name b { display: block; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.pc-mem-name small { font-size: 11px; color: var(--pc-ink-soft); }\n.pc-icon-btn.on { background: var(--pc-ink); color: var(--pc-paper); }\n.pc-icon-btn svg { width: 18px; height: 18px; }\n.pc-gal-item .pc-thumb-del { right: 6px; top: 6px; }\n.pc-kind { position: absolute; left: 8px; top: 8px; z-index: 2; font-size: 11px; padding: 2px 9px; border-radius: 999px; background: rgba(244, 239, 228, .92); }\n.pc-use.dark.on { background: var(--pc-ink); border-color: var(--pc-ink); }\n.pc-use.static { position: static; }\n.pc-meta { font-size: 11px; color: var(--pc-ink-soft); margin-top: 2px; }\n.pc-pill.blocked { text-decoration: line-through; color: var(--pc-danger); border: 1.5px dashed var(--pc-danger); background: rgba(244, 239, 228, .7); }\n.pc-sort { display: flex; gap: 16px; margin-top: 10px; }\n.pc-sort button { border: 0; background: none; padding: 0; font-family: var(--pc-font); font-size: 13px; color: var(--pc-paper); opacity: .75; cursor: pointer; }\n.pc-sort button.on { opacity: 1; font-weight: 700; }\n.pc-sort button:last-child { margin-left: auto; }\n\n/* ───────── 角色 ───────── */\n.pc-grouplbl { font-size: 12px; font-weight: 700; color: var(--pc-ink-soft); margin-top: 12px; }\n.pc-who { display: flex; align-items: center; gap: 10px; padding: 8px 0; }\n.pc-who + .pc-who { border-top: 1.5px dashed rgba(58, 42, 34, .16); }\n.pc-who-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; border: 0; background: none; padding: 0; text-align: left; color: var(--pc-ink); font-family: var(--pc-font); cursor: pointer; }\n.pc-who-main b { display: block; font-size: 15px; }\n.pc-who-main small { display: block; font-size: 12px; color: var(--pc-ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.pc-av { width: 46px; height: 46px; flex-shrink: 0; border-radius: 50%; overflow: hidden; background: #cdbfa8; display: inline-block; }\n.pc-av img { width: 100%; height: 100%; object-fit: cover; }\n.pc-av.big { width: 56px; height: 56px; border: 1.5px solid var(--pc-ink); }\n.pc-badge-s { font-style: normal; font-weight: 400; font-size: 11px; padding: 1px 8px; margin-left: 6px; border-radius: 999px; background: rgba(201, 138, 62, .22); }\n.pc-switch.only { min-height: 0; gap: 0; flex-shrink: 0; }\n.pc-state { display: inline-block; margin-top: 4px; font-size: 11px; padding: 2px 9px; border-radius: 999px; background: rgba(58, 42, 34, .08); color: var(--pc-ink-soft); font-style: normal; }\n.pc-state.todo { background: rgba(201, 138, 62, .24); color: #7a4a1a; }\n.pc-pairs { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }\n.pc-pair { display: inline-flex; align-items: center; border-radius: 999px; background: var(--pc-paper-2); }\n.pc-pair button { border: 0; background: none; color: var(--pc-ink); cursor: pointer; font-family: var(--pc-font); }\n.pc-pair button:first-child { padding: 6px 4px 6px 12px; font-size: 13px; }\n.pc-pair em { font-style: normal; font-size: 11px; color: var(--pc-ink-soft); margin-left: 6px; }\n.pc-pair-x { width: 26px; height: 26px; font-size: 14px; color: var(--pc-ink-soft) !important; }\n.pc-addrow { display: flex; gap: 8px; margin-top: 10px; }\n.pc-overlay .pc-addrow input { flex: 1; min-width: 0; border: 0 !important; border-radius: 999px; padding: 9px 14px; background: var(--pc-paper-2) !important; font-size: 14px; }\n.pc-addrow .pc-btn { flex: 0 0 auto; min-height: 40px; padding: 0 18px; }\n.pc-chat-img { max-width: 100%; border-radius: 10px; }\n.pc-mes-gen { cursor: pointer; }\n\n/* ───────── 氛围 ───────── */\n.pc-big { font-family: var(--pc-font-name); font-size: 17px; }\n.pc-mosaic4 { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 75px 75px; gap: 2px; border-radius: 14.5px 14.5px 0 0; overflow: hidden; background: #cdbfa8; -webkit-mask-image: linear-gradient(#000 78%, transparent); mask-image: linear-gradient(#000 78%, transparent); }\n.pc-mosaic4 i { display: block; background: rgba(58, 42, 34, .12); }\n.pc-mosaic4 img { width: 100%; height: 100%; object-fit: cover; display: block; }\n.pc-vrow { display: flex; gap: 12px; align-items: center; padding: 10px 0; }\n.pc-vrow + .pc-vrow { border-top: 1.5px dashed rgba(58, 42, 34, .16); }\n.pc-vthumb { width: 56px; height: 56px; flex-shrink: 0; border-radius: 12px; overflow: hidden; background: #cdbfa8; }\n.pc-vthumb img { width: 100%; height: 100%; object-fit: cover; }\n.pc-slider input[type=range] { accent-color: var(--pc-gold); }\n.pc-prog { height: 12px; border-radius: 999px; background: var(--pc-paper-2); overflow: hidden; margin-top: 10px; }\n.pc-prog i { display: block; height: 100%; background: var(--pc-gold); border-radius: 999px; transition: width .3s; }\n.pc-bcell { position: relative; border-radius: 12px; overflow: hidden; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); cursor: default; }\n.pc-bcell.done { cursor: pointer; }\n.pc-bcell img, .pc-bcell > span { display: flex; width: 100%; height: 130px; object-fit: cover; align-items: center; justify-content: center; font-size: 12px; color: var(--pc-ink-soft); }\n.pc-bcell.run > span { background: var(--pc-paper-2); }\n.pc-bcell.error > span { color: var(--pc-danger); }\n.pc-bcell b { display: block; font-size: 11px; padding: 5px 7px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.pc-bpick { position: absolute; right: 6px; top: 6px; width: 24px; height: 24px; border-radius: 50%; border: 1.5px solid #fff; background: rgba(0, 0, 0, .18); color: #fff; font-style: normal; font-size: 13px; display: flex; align-items: center; justify-content: center; }\n.pc-bcell.on { box-shadow: 0 0 0 3px var(--pc-gold); }\n.pc-bcell.on .pc-bpick { background: var(--pc-gold); border-color: var(--pc-gold); }\n.pc-overlay input[type=\"range\"], .pc-sheet-backdrop input[type=\"range\"] { background: transparent !important; border: 0 !important; box-shadow: none !important; accent-color: var(--pc-gold); }\n\n/* ───────── 局部重绘 ───────── */\n.pc-inpaint { z-index: 2147480050; }\n.pc-ip { width: min(560px, 94vw); max-height: 94vh; overflow-y: auto; scrollbar-width: none; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); border-radius: 20px; padding: 16px; color: var(--pc-ink); font-family: var(--pc-font); }\n.pc-ip::-webkit-scrollbar { display: none; }\n.pc-ip-stage { position: relative; margin-top: 10px; border-radius: 12px; overflow: hidden; background: #cdbfa8; }\n.pc-ip-stage canvas { display: block; width: 100%; height: auto; }\n.pc-ip-mask { position: absolute; inset: 0; touch-action: none; cursor: crosshair; }\n.pc-ip-tools { display: flex; align-items: center; gap: 10px; margin-top: 10px; }\n.pc-inpaint { align-items: center; justify-content: center; }\n.pc-overlay select.pc-mini-select { width: auto !important; padding: 4px 10px !important; border-radius: 999px; font-size: 12px !important; margin: 0; }\n\n.pc-inpaint input[type=\"range\"] { background: transparent !important; border: 0 !important; accent-color: var(--pc-gold); }\n.pc-ip * { box-sizing: border-box; }\n\n/* 例图按构图显示：头像 1:1、胸像 3:4、立绘 9:16 */\n.pc-gal-item.shot-head .pc-thumb { width: 160px; height: 160px; }\n.pc-gal-item.shot-bust .pc-thumb { width: 150px; height: 200px; }\n.pc-gal-item.shot-full .pc-thumb { width: 124px; height: 220px; }.shot-random .pc-thumb { width: 180px; height: 140px; }\n.pc-gallery { align-items: flex-end; }\n.pc-shot { position: absolute; left: 6px; bottom: 6px; font-size: 11px; padding: 1px 8px; border-radius: 999px; background: rgba(244, 239, 228, .92); color: var(--pc-ink); }\n.pc-gal-item .pc-tag-mini { display: none; }\n.pc-sample-box .pc-chips { margin-top: 6px; }\n.pc-overlay .pc-use, .pc-sheet-backdrop .pc-use { background: var(--pc-paper) !important; border: 1.5px solid var(--pc-ink) !important; color: var(--pc-ink) !important; opacity: 1 !important; box-shadow: none !important; }\n.pc-overlay .pc-use.on { background: var(--pc-gold) !important; border-color: var(--pc-gold) !important; color: #fff !important; }\n.pc-overlay .pc-use.dark.on { background: var(--pc-ink) !important; border-color: var(--pc-ink) !important; }\n.pc-overlay .pc-use svg { display: block !important; width: 16px !important; height: 16px !important; stroke: currentColor !important; fill: none !important; }\n.pc-overlay .pc-dtitle { font-size: 22px !important; }\n/* 批量结果按构图显示 */\n.pc-bgrid { align-items: start; }\n.pc-bcell img, .pc-bcell > span { height: auto !important; aspect-ratio: 3 / 4; }\n.pc-bcell.shot-head img, .pc-bcell.shot-head > span { aspect-ratio: 1 / 1; }\n.pc-bcell.shot-full img, .pc-bcell.shot-full > span { aspect-ratio: 9 / 16; }.shot-random img, .pc-bcell.shot-random > span { aspect-ratio: 4 / 5; }\n\n/* ───────── 画师黑名单 ───────── */\nmark.pc-ban { background: rgba(155, 79, 69, .18); color: var(--pc-danger); font-weight: 700; border-radius: 4px; padding: 0 2px; text-decoration: line-through; text-decoration-thickness: 1px; }\n.pc-banwarn { margin-top: 6px; padding: 8px 12px; border-radius: 12px; background: rgba(155, 79, 69, .14); color: var(--pc-danger); font-size: 13px; }\n.pc-banwarn b { font-family: var(--pc-font-label); }\n.pc-ticket.banned { box-shadow: 0 0 0 3px var(--pc-danger), var(--pc-shadow); }\n.pc-banbadge { position: absolute; left: 8px; top: 8px; z-index: 2; font-size: 11px; padding: 2px 9px; border-radius: 999px; background: var(--pc-danger); color: #fbf8f0; }\n.pc-mem.banned .pc-mem-name b, .pc-mem.banned .pc-mem-name small { color: var(--pc-danger); }\n.pc-mem.banned .pc-mem-name b { text-decoration: line-through; }\n.pc-ban-card { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; background: #f3dcd6; color: var(--pc-danger); }\n.pc-ban-card .pc-pill { margin-left: auto; }\n.pc-banrow { display: flex; align-items: center; gap: 8px; padding: 8px 0; }\n.pc-banrow + .pc-banrow { border-top: 1.5px dashed rgba(58, 42, 34, .16); }\n.pc-banrow b { color: var(--pc-danger); font-size: 13px; }\n.pc-banrow-note { flex: 1; min-width: 0; text-align: left; border: 0; background: none; padding: 0; font-family: var(--pc-font); font-size: 12px; color: var(--pc-ink-soft); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n/* 多选 */\n.pc-selbar { position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 8px; padding: 8px 12px; border-radius: 14px; background: var(--pc-paper); border: 1.5px solid var(--pc-ink); box-shadow: var(--pc-shadow); font-size: 13px; }\n.pc-selbar span { margin-right: auto; font-weight: 700; }\n.pc-selbar .pc-pill[disabled] { opacity: .45; }\n.pc-pill.danger-solid { background: var(--pc-danger); border-color: var(--pc-danger); color: #fbf8f0; }\n.pc-selbox { position: absolute; right: 8px; top: 8px; z-index: 3; width: 30px; height: 30px; border-radius: 50%; border: 2px solid #fff; background: rgba(0, 0, 0, .22); color: #fff; display: flex; align-items: center; justify-content: center; font-size: 15px; }\n.pc-selbox.on { background: var(--pc-gold); border-color: var(--pc-gold); }\n.pc-selbox.static { position: static; flex-shrink: 0; margin-right: 8px; border-color: var(--pc-ink); background: transparent; color: #fff; cursor: pointer; }\n.pc-selbox.static.on { background: var(--pc-gold); border-color: var(--pc-gold); }\n.pc-btn.danger { color: var(--pc-danger); border-color: var(--pc-danger); }\n.pc-ticket-img img.pc-blur { filter: blur(14px) saturate(.8); transform: scale(1.1); }\n.pc-nsfw-cover { position: absolute; left: 50%; top: 60px; transform: translateX(-50%); font-style: normal; font-family: var(--pc-font-label); font-size: 12px; padding: 2px 10px; border-radius: 999px; background: var(--pc-danger); color: #fbf8f0; }\n.pc-ticket-img { position: relative; }\n.pc-pagetitle { margin: 2px 4px 0; font-family: var(--pc-font-name); font-size: 22px; letter-spacing: 3px; color: var(--pc-paper); }\n.pc-linkdanger { border: 0; background: none; color: var(--pc-danger); font-family: var(--pc-font); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; margin-left: auto; }\n.pc-sp-shots { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 6px; }\n.pc-sp-shots button { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px 4px 10px; border: 1.5px solid var(--pc-ink); border-radius: 14px; background: var(--pc-paper); color: var(--pc-ink); font-family: var(--pc-font); font-size: 14px; cursor: pointer; }\n.pc-sp-shots button i { display: block; border-radius: 4px; background: #cdbfa8; }\n.pc-sp-shots button small { font-size: 11px; color: var(--pc-ink-soft); }\n.pc-sp-shots button.on { background: var(--pc-ink); color: var(--pc-paper); }\n.pc-sp-shots button.on i { background: var(--pc-gold); }\n.pc-sp-shots button.on small { color: rgba(244, 239, 228, .7); }\n.pc-sp-back { z-index: 2147480020; }\n\n/* ───────── 反馈动作 ───────── */\n.pc-btn, .pc-ticket, .pc-gal-add, .pc-add, .pc-round, .pc-li, .pc-pill, .pc-use, .pc-icon-btn, .pc-vt button, .pc-seg button, .pc-sp-shots button, .pc-who-main, .pc-mem-name {\n    transition: transform .12s ease, box-shadow .12s ease, background-color .18s, color .18s; -webkit-tap-highlight-color: transparent;\n}\n.pc-btn:active:not([disabled]), .pc-ticket:active, .pc-gal-add:active, .pc-add:active, .pc-round:active, .pc-li:active { transform: translateY(3px); box-shadow: 0 1px 0 rgba(26, 22, 18, .22); }\n.pc-pill:active, .pc-use:active, .pc-icon-btn:active, .pc-vt button:active, .pc-seg button:active, .pc-sp-shots button:active, .pc-pair button:active { transform: scale(.92); }\n.pc-btn[disabled] { opacity: .55; }\n@keyframes pc-stamp { 0% { transform: scale(1.9) rotate(-14deg); opacity: 0; } 60% { transform: scale(.88) rotate(3deg); opacity: 1; } 100% { transform: scale(1) rotate(0); } }\n.pc-overlay .pc-use.stamp { animation: pc-stamp .36s cubic-bezier(.3, 1.4, .5, 1); }\n/* 导航：深色底块滑动 */\n.pc-nav { position: relative; }\n.pc-nav-ind { position: absolute; top: 0; bottom: 0; left: 0; width: 0; border-radius: 999px; background: var(--pc-ink); transition: left .3s cubic-bezier(.3, 1.25, .45, 1), width .3s, opacity .2s; z-index: 0; pointer-events: none; }\n.pc-nav .pc-pill { position: relative; z-index: 1; }\n.pc-nav .pc-pill.on { background: transparent !important; border-color: var(--pc-ink); }\n/* 换页 */\n.pc-page.from-right { animation: pc-in-r .26s cubic-bezier(.2, .8, .3, 1) both; }\n.pc-page.from-left { animation: pc-in-l .26s cubic-bezier(.2, .8, .3, 1) both; }\n.pc-page.push { animation: pc-push .3s cubic-bezier(.2, .8, .3, 1) both; }\n.pc-page.pop { animation: pc-pop .26s cubic-bezier(.2, .8, .3, 1) both; }\n@keyframes pc-in-r { from { opacity: 0; transform: translateX(26px); } }\n@keyframes pc-in-l { from { opacity: 0; transform: translateX(-26px); } }\n@keyframes pc-push { from { opacity: 0; transform: translateX(60px) scale(.98); } }\n@keyframes pc-pop { from { opacity: 0; transform: translateX(-40px); } }\n.pc-body { overflow-x: hidden; }\n/* 底部面板滑上来 */\n.pc-sheet-backdrop.fresh .pc-sheet { animation: pc-sheet-up .28s cubic-bezier(.2, .9, .3, 1); }\n@keyframes pc-sheet-up { from { transform: translateY(40%); opacity: .4; } }\n.pc-modal { animation: pc-pop-in .22s cubic-bezier(.3, 1.3, .5, 1); }\n@keyframes pc-pop-in { from { transform: scale(.94); opacity: 0; } }\n/* 生成中：点点会动 */\n.pc-busy::after { content: ''; display: inline-block; width: 1.2em; text-align: left; animation: pc-dots 1s steps(1) infinite; }\n@keyframes pc-dots { 0% { content: '·'; } 33% { content: '··'; } 66% { content: '···'; } }\n.pc-gal-add[disabled] { background: linear-gradient(90deg, rgba(244, 239, 228, .45) 0, rgba(255, 255, 255, .85) 50%, rgba(244, 239, 228, .45) 100%); background-size: 300px 100%; animation: pc-shimmer 1.1s linear infinite; }\n@keyframes pc-shimmer { from { background-position: -150px 0; } to { background-position: 150px 0; } }\n@media (prefers-reduced-motion: reduce) { .pc-page, .pc-sheet, .pc-modal, .pc-use.stamp { animation: none !important; } }\n.pc-outmake { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }\n.pc-outmake .pc-btn { flex: 1 1 auto; min-height: 40px; font-size: 14px; }\n.pc-outbox { margin-top: 12px; padding: 12px; border-radius: 14px; background: rgba(201, 138, 62, .1); }\n.pc-outimg { display: block; width: 60%; margin: 10px auto 0; border-radius: 12px; border: 1.5px solid var(--pc-ink); cursor: zoom-in; }\n.pc-od-back { z-index: 2147480030; }\n.pc-odres { margin-top: 12px; padding: 12px; border-radius: 14px; background: rgba(201, 138, 62, .1); }\n.pc-odres .pc-actions .pc-btn { min-height: 38px; font-size: 13px; }\n.pc-subtitle { font-size: 11px; color: var(--pc-ink-soft); letter-spacing: 1px; margin-top: 2px; }\n/* 衣柜 */\n.pc-outhero { position: relative; margin-top: 12px; height: 320px; border-radius: 16px; overflow: hidden; background: #cdbfa8; border: 1.5px solid var(--pc-ink); display: flex; align-items: center; justify-content: center; color: var(--pc-ink-soft); font-size: 13px; }\n.pc-outhero img { width: 100%; height: 100%; object-fit: contain; background: #f6f1e6; cursor: zoom-in; }\n.pc-outhero-btn { position: absolute; right: 10px; bottom: 10px; font-size: 12px; padding: 4px 12px; border-radius: 999px; background: rgba(244, 239, 228, .94); color: var(--pc-ink); cursor: pointer; }\n.pc-outhero-busy { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(28, 34, 38, .45); color: #fff; font-style: normal; font-size: 15px; }\n.pc-outmake label.pc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }\n.pc-btn.wide { width: 100%; }\n";
    style.textContent += `
.pc-li-str.clamp { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.pc-strtoggle { display: inline-block; margin: 6px 0 2px; padding: 3px 12px; border: 1.5px dashed var(--pc-dash); border-radius: 999px; background: transparent; color: var(--pc-ink-soft); font: 12px var(--pc-font); cursor: pointer; }
.pc-addrow { align-items: flex-end; }
.pc-addrow textarea { flex: 1; min-width: 0; border: 0; border-radius: 20px; padding: 9px 14px; background: var(--pc-paper-2); color: var(--pc-ink); font: 14px/1.5 var(--pc-font); resize: none; min-height: 40px; max-height: 160px; field-sizing: content; outline: none; box-sizing: border-box; }
.pc-addrow textarea:focus { box-shadow: 0 0 0 2px var(--pc-ink); }
.pc-share-pick { display: inline-flex; align-items: center; margin-top: 6px; cursor: pointer; }
[data-share-meta]:empty { display: none; }
.pc-outsec { margin-top: 12px; padding: 12px; border-radius: 14px; background: rgba(255, 255, 255, .45); }
.pc-outsec-h { display: flex; align-items: baseline; gap: 8px; }
.pc-outsec-h small { color: var(--pc-ink-soft); font-size: 12px; }
.pc-outsec .pc-pairs { margin-top: 6px; }
.pc-om-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 6px 0; border-bottom: 1.5px dashed rgba(58, 42, 34, .2); }
.pc-om-row .pc-switch { flex: 1 1 160px; min-width: 0; }
.pc-om-row .pc-mini-select { max-width: 55%; min-width: 0; }
.pc-modal { box-sizing: border-box; overflow-x: hidden; }
#pc-root.pc-overlay, .pc-sheet-backdrop, .pc-modal-backdrop { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; height: 100dvh !important; max-width: none !important; max-height: none !important; margin: 0 !important; box-sizing: border-box !important; transform: none !important; filter: none !important; opacity: 1 !important; }
#pc-root.pc-overlay { background-color: #7ea29c !important; background-image: radial-gradient(rgba(28, 34, 38, .22) 1px, transparent 1.5px), linear-gradient(var(--pc-mist), var(--pc-mist)) !important; background-size: 7px 7px, auto !important; }
#pc-root.pc-overlay:not(.open) { display: none !important; }
#pc-root.pc-overlay.open { display: block !important; }
#toast-container { z-index: 2147483600 !important; }
`;
    style.textContent += "\n.pc-comic-wrap{margin:12px 0;padding:10px;border-radius:12px;background:var(--SmartThemeBlurTintColor,rgba(128,128,128,.12));text-shadow:none!important}\n.pc-comic-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;font-size:13px}\n.pc-comic-head b{font-weight:600}\n.pc-comic-btns{display:flex;gap:6px;flex-wrap:wrap}\n.pc-comic-btns button{padding:3px 10px;border-radius:999px;border:1px solid rgba(128,128,128,.35);background:rgba(128,128,128,.12);color:inherit;font-size:12px;cursor:pointer}\n.pc-comic-btns button.danger{color:#d9897e;border-color:rgba(217,137,126,.45)}\n.pc-comic-pages{display:flex;flex-direction:column;gap:12px;align-items:center}\n.pc-comic-page{position:relative;width:fit-content;max-width:100%;border-radius:8px;overflow:hidden;line-height:0;background:#111;box-shadow:0 4px 16px rgba(0,0,0,.22)}\n.pc-comic-art{position:relative;display:block;width:fit-content;max-width:100%;line-height:0}\n.pc-comic-page img{display:block;max-width:100%;max-height:640px;width:auto;height:auto;object-fit:contain;cursor:pointer}\n.pc-comic-bar{display:flex;justify-content:center;gap:6px;flex-wrap:wrap;padding:6px;background:rgba(0,0,0,.62);line-height:1.4}\n.pc-comic-bar button{padding:3px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.12);color:#fff;font-size:12px;cursor:pointer}\n.pc-comic-fold{display:inline-flex;align-items:center;gap:6px;padding:6px 14px;border-radius:8px;border:0;background:rgba(128,128,128,.16);color:inherit;font-size:13px;cursor:pointer}\n.pc-comic-err{padding:8px 12px;border-radius:8px;border:1px solid rgba(220,90,80,.55);background:rgba(220,90,80,.12);font-size:12.5px;line-height:1.6}\n.pc-comic-caps{position:absolute!important;inset:0!important;z-index:2;pointer-events:none;container-type:inline-size;margin:0!important;padding:0!important;overflow:hidden}\n.pc-cpanel-box{position:absolute!important;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;padding:4px 5px;gap:2px;overflow:hidden;pointer-events:none}\n.pc-cp-top{display:flex;flex-direction:column;align-items:flex-start;gap:2px;max-width:100%}\n.pc-cp-bot{display:flex;flex-direction:column;align-items:center;gap:3px;width:100%;max-width:100%}\n.pc-cb2{position:relative;pointer-events:none;box-sizing:border-box;max-width:94%;padding:2px 7px;color:#1d1612!important;text-shadow:none!important;word-break:break-word;font-weight:500!important}\n.pc-cb2.speech{background:rgba(255,255,255,.88);border:1.2px solid rgba(28,24,20,.82);border-radius:10px;box-shadow:0 1px 4px rgba(0,0,0,.22)}\n.pc-cb2.thought{background:rgba(255,255,255,.84);border:1.2px dashed rgba(55,50,45,.82);border-radius:12px}\n.pc-cb2.narr{background:rgba(24,20,18,.82);color:#faf6ee!important;border:1px solid rgba(255,255,255,.22);border-radius:4px;padding:2px 6px}\n.pc-cb2.sfx{background:transparent;border:0;color:#fff!important;font-weight:800!important;text-shadow:-1px -1px 0 #111,1px -1px 0 #111,-1px 1px 0 #111,1px 1px 0 #111!important;padding:0 2px}\n.pc-cbook{position:fixed;inset:0;z-index:41000;background:rgba(12,12,16,.95);color:#f4efe4;display:flex;flex-direction:column;text-shadow:none!important}\n.pc-cbook-top{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border-bottom:1px solid rgba(255,255,255,.12);font-size:13.5px}\n.pc-cbook-top button{padding:5px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.1);color:#fff;font-size:12.5px;cursor:pointer}\n.pc-cbook-stage{flex:1;overflow:auto;display:flex;align-items:center;justify-content:center;padding:12px}\n.pc-cbook-spread{display:flex;align-items:center;justify-content:center;gap:6px;transform-origin:center center;transition:transform .16s ease}\n.pc-cbook-spread .pc-comic-page img{max-height:76vh;max-width:46vw}\n.pc-cbook-single{display:flex;align-items:center;justify-content:center;transform-origin:center center;transition:transform .16s ease}\n.pc-cbook-foot{display:flex;align-items:center;justify-content:center;gap:12px;padding:10px 14px;border-top:1px solid rgba(255,255,255,.12);flex-wrap:wrap}\n.pc-cbook-foot button{padding:6px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.12);color:#fff;font-size:13px;cursor:pointer}\n.pc-cbook-foot button:disabled{opacity:.4;cursor:default}\n.pc-cbook-toc{max-width:560px;width:100%;max-height:76vh;overflow:auto;display:flex;flex-direction:column;gap:8px}\n.pc-cbook-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:rgba(255,255,255,.08)}\n.pc-comic-work textarea{min-height:220px}\n.pc-comic-work .pc-seg{grid-template-columns:repeat(3,minmax(0,1fr))}\n";
    style.textContent += "\n/* ── NAI 4.5 角色权重控件 ── */\n.pc-rw-box{margin-top:10px;padding:10px 12px;border-radius:12px;border:1px solid var(--pc-dash);background:var(--pc-paper-2)}\n.pc-rw-row{display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap}\n.pc-rw-row input[type=\"range\"]{flex:1;min-width:140px;accent-color:var(--pc-gold);cursor:pointer}\n.pc-rw-num{width:72px!important;padding:4px 8px!important;text-align:center;font-family:var(--pc-font-label);font-size:13px!important;border-radius:8px;border:1px solid var(--pc-dash);background:var(--pc-paper);color:var(--pc-ink)}\n.pc-set-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px}\n.pc-set-head .pc-pagetitle{margin:0}\n\n/* ── 外观主题色块选项 ── */\n.pc-theme-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px;margin-top:6px}\n.pc-theme-btn{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:12px;border:1.5px solid var(--pc-dash);background:var(--pc-paper);color:var(--pc-ink);font-size:13px;cursor:pointer;text-align:left;transition:border-color .15s,background-color .15s}\n.pc-theme-btn.on{border-color:var(--pc-gold);background:var(--pc-paper-2);font-weight:600}\n.pc-theme-dot{width:16px;height:16px;flex:none;border-radius:50%;border:1px solid rgba(128,128,128,.45)}\n\n/* ── Claude 暖纸白日主题（复刻上游 0.9.59 day.css） ── */\nhtml.pc-day-claude:not(.pc-night) :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){\n  color-scheme:light;\n  --pc-mist:#f1efe8!important;\n  --pc-paper:#faf9f5!important;\n  --pc-paper-2:#ebe8df!important;\n  --pc-paper-user:#e6e2d8!important;\n  --pc-ink:#332f2a!important;\n  --pc-ink-soft:#635d54!important;\n  --pc-gold:#a84c32!important;\n  --pc-wax:#a84c32!important;\n  --pc-dash:#d4cfc3!important;\n  --pc-danger:#982f25!important;\n  accent-color:#a84c32;\n}\nhtml.pc-day-claude:not(.pc-night) #pc-root{background-color:#f1efe8!important;background-image:radial-gradient(rgba(51,47,42,.08) 1px,transparent 1px)!important}\nhtml.pc-day-claude:not(.pc-night) #pc-root :is(.pc-btn.dark,.pc-switch input:checked+span,.pc-pill.on,.pc-seg button.on,.pc-use.on),\nhtml.pc-day-claude:not(.pc-night) :is(.pc-modal-backdrop,.pc-sheet-backdrop) .pc-btn.dark{\n  background:#a84c32!important;color:#faf9f5!important;border-color:transparent!important;\n}\nhtml.pc-day-claude:not(.pc-night) #pc-root .pc-nav-ind{background:#a84c32!important}\nhtml.pc-day-claude:not(.pc-night) #pc-root .pc-nav .pc-pill.on{background:transparent!important;color:#faf9f5!important;border-color:#a84c32!important}\n\n/* ── 夜间主题：Claude 深色 / Nature 暗绿 / 曜石极简 ── */\nhtml.pc-night :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){\n  color-scheme:dark;\n  --pc-shadow:0 4px 12px rgba(0,0,0,.42);\n}\nhtml.pc-night.pc-nt-claude :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){\n  --pc-mist:#141413!important;--pc-paper:#1a1918!important;--pc-paper-2:#262624!important;--pc-paper-user:#1f1e1d!important;\n  --pc-ink:#faf9f5!important;--pc-ink-soft:#b0aea5!important;--pc-gold:#d97757!important;--pc-wax:#d97757!important;\n  --pc-dash:#3d3d3a!important;--pc-danger:#efa099!important;--pc-strong-bg:#d97757;--pc-strong-fg:#141413;\n}\nhtml.pc-night.pc-nt-nature :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){\n  --pc-mist:#191f1e!important;--pc-paper:#232b29!important;--pc-paper-2:#323e39!important;--pc-paper-user:#2c3632!important;\n  --pc-ink:#edf1e8!important;--pc-ink-soft:#becbbd!important;--pc-gold:#b1d2b2!important;--pc-wax:#b1d2b2!important;\n  --pc-dash:rgba(237,241,232,.22)!important;--pc-danger:#efa099!important;--pc-strong-bg:#b1d2b2;--pc-strong-fg:#17291c;\n}\nhtml.pc-night.pc-nt-mono :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){\n  --pc-mist:#141518!important;--pc-paper:#1d1f24!important;--pc-paper-2:#282b32!important;--pc-paper-user:#23262c!important;\n  --pc-ink:#f0f1f4!important;--pc-ink-soft:#a6acb8!important;--pc-gold:#d4a359!important;--pc-wax:#d4a359!important;\n  --pc-dash:rgba(240,241,244,.22)!important;--pc-danger:#f09a93!important;--pc-strong-bg:#f0f1f4;--pc-strong-fg:#141518;\n}\nhtml.pc-night #pc-root{background-color:var(--pc-mist)!important;background-image:radial-gradient(rgba(255,255,255,.04) 1px,transparent 1px)!important}\nhtml.pc-night #pc-root :is(.pc-card,.pc-fold,.pc-sheet,.pc-modal,.pc-ticket,.pc-who,.pc-outbox,.pc-odres){background:var(--pc-paper)!important;color:var(--pc-ink)!important;border-color:var(--pc-dash)!important}\nhtml.pc-night #pc-root :is(.pc-input,.pc-textarea,select.pc-input,.pc-quote,.pc-mini-select){background:var(--pc-paper-2)!important;color:var(--pc-ink)!important;border-color:var(--pc-dash)!important}\nhtml.pc-night #pc-root :is(.pc-btn,.pc-pill,.pc-round,.pc-icon-btn,.pc-seg button,.pc-sp-shots button,.pc-gal-add){background:var(--pc-paper-2)!important;color:var(--pc-ink)!important;border-color:var(--pc-dash)!important}\nhtml.pc-night #pc-root :is(.pc-btn.dark,.pc-pill.on,.pc-seg button.on,.pc-sp-shots button.on,.pc-use.on,.pc-switch input:checked+span),\nhtml.pc-night :is(.pc-modal-backdrop,.pc-sheet-backdrop) .pc-btn.dark{\n  background:var(--pc-strong-bg,var(--pc-gold))!important;color:var(--pc-strong-fg,#141413)!important;border-color:transparent!important;\n}\nhtml.pc-night #pc-root .pc-nav-ind{background:var(--pc-strong-bg,var(--pc-gold))!important}\nhtml.pc-night #pc-root .pc-nav .pc-pill.on{background:transparent!important;color:var(--pc-strong-fg,#141413)!important;border-color:var(--pc-strong-bg,var(--pc-gold))!important}\nhtml.pc-night #pc-root .pc-switch input:not(:checked)+span{background:#3d3d3a!important}\nhtml.pc-night #pc-root .pc-switch input:checked+span::after{background:var(--pc-strong-fg,#141413)!important}\nhtml.pc-night #pc-stub,html.pc-night #pc-chip{background:var(--pc-paper)!important;color:var(--pc-ink)!important;border-color:var(--pc-dash)!important}\nhtml.pc-night #pc-root .pc-pagetitle{color:var(--pc-ink)!important;text-shadow:none!important}\nhtml.pc-night #pc-root .pc-dim,html.pc-night #pc-root .pc-hint,html.pc-night #pc-root small{color:var(--pc-ink-soft)!important}\n";
    DOC.head.appendChild(style);
    cleanups.push(() => style.remove());
}

// 聊天里每一楼加一个「生图」小按钮
function attachMesButton(mes) {
    if (!mes) return;
    const box = mes.querySelector('.extraMesButtons') || mes.querySelector('.mes_buttons');
    if (!box || box.querySelector('.pc-mes-gen')) return;
    const cm = DOC.createElement('div');
    cm.className = 'mes_button pc-mes-comic fa-solid fa-book-open interactable';
    cm.title = '智库：把这一楼画成漫画';
    cm.tabIndex = 0;
    box.prepend(cm);
    const o = DOC.createElement('div');
    o.className = 'mes_button pc-mes-outfit fa-solid fa-shirt interactable';
    o.title = '智库：按这一楼的剧情设计服装';
    o.tabIndex = 0;
    box.prepend(o);
    const b = DOC.createElement('div');
    b.className = 'mes_button pc-mes-gen fa-solid fa-image interactable';
    b.title = '智库：请在对应提示词旁点击生成';
    b.tabIndex = 0;
    box.prepend(b);
}
function addMesButtons(targetId) {
    if (Number.isInteger(targetId)) {
        const mes = DOC.querySelector(`#chat .mes[mesid="${targetId}"]`);
        if (mes) { __mod_marker.decorate(targetId); attachMesButton(mes); UI.renderFloorComic(targetId); }
        return;
    }
    __mod_marker.decorateAll();
    DOC.querySelectorAll('#chat .mes').forEach(m => { attachMesButton(m); const mid = Number(m.getAttribute('mesid')); if (Number.isFinite(mid)) UI.renderFloorComic(mid); });
}
let mesBtnTimer = null, mesBtnFull = false;
const mesBtnQueue = new Set();
function scheduleMesButtons(id) {
    const n = Number(id);
    if (id !== undefined && Number.isInteger(n) && n >= 0) mesBtnQueue.add(n);
    else mesBtnFull = true;
    if (mesBtnQueue.size > 6) mesBtnFull = true;
    if (mesBtnTimer !== null) return;
    mesBtnTimer = setTimeout(() => {
        mesBtnTimer = null;
        const full = mesBtnFull;
        const ids = full ? [] : [...mesBtnQueue];
        mesBtnFull = false;
        mesBtnQueue.clear();
        if (full) addMesButtons();
        else for (const mid of ids) addMesButtons(mid);
    }, 60);
}
const genning = new Set();
async function genFor(mesId) { await __mod_marker.process(mesId, { manual: true }); }

function onChatClick(ev) {
    const cm = ev.target.closest?.('.pc-mes-comic');
    if (cm) {
        ev.stopPropagation();
        const id = Number(cm.closest('.mes')?.getAttribute('mesid'));
        if (Number.isFinite(id)) void UI.adaptFloorToComic(id);
        return;
    }
    const o = ev.target.closest?.('.pc-mes-outfit');
    if (o) {
        ev.stopPropagation();
        const id = Number(o.closest('.mes')?.getAttribute('mesid'));
        if (Number.isFinite(id)) UI.openOutfitDesigner({ mesId: id });
        return;
    }
    const b = ev.target.closest?.('.pc-mes-gen');
    if (!b) return;
    ev.stopPropagation();
    const id = Number(b.closest('.mes')?.getAttribute('mesid'));
    if (Number.isFinite(id)) genFor(id);
}

function addMenuButton() {
    DOC.getElementById('pc-menu-btn')?.remove();
    const menu = DOC.getElementById('extensionsMenu');
    if (!menu) return;
    const item = DOC.createElement('div');
    item.id = 'pc-menu-btn';
    item.className = 'list-group-item flex-container flexGap5 interactable';
    item.tabIndex = 0;
    item.innerHTML = '<i class="fa-solid fa-image fa-fw" aria-hidden="true"></i><span>智库</span>';
    item.addEventListener('click', () => UI.openWindow());
    menu.appendChild(item);
    cleanups.push(() => item.remove());
}

async function start() {
    // 上一次脚本留下的东西先清掉（重载脚本时）
    // 已经有一份在运行（比如脚本被导入了两次），先让旧的退出
    P.__piaoceCleanup?.();
    for (const id of ['pc-root', 'pc-stub', 'pc-chip', 'pc-menu-btn']) DOC.getElementById(id)?.remove();

    injectCss();
    const compactStyle=DOC.createElement('style');compactStyle.id='pc-compact-image-style';compactStyle.textContent=".mes_text .pc-marker-slot{display:flex;gap:8px;margin:6px 0;padding:4px 8px;border-radius:6px;width:fit-content;max-width:100%;font-size:12px;line-height:1.5}.mes_text .pc-marker-slot summary,.mes_text .pc-image-actions summary{font-size:12px;cursor:pointer}.mes_text .pc-marker-generate,.mes_text .pc-image-actions button{font-size:12px;line-height:1.5;padding:3px 8px;min-height:28px;width:auto;margin:0}.mes_text .pc-marker-slot pre,.mes_text .pc-image-actions pre{font:12px/1.5 sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;max-height:140px;overflow:auto;scrollbar-width:none}.mes_text .pc-image-actions pre::-webkit-scrollbar{display:none}.mes_text .pc-chat-img{display:block;max-width:min(100%,360px);max-height:480px;object-fit:contain;cursor:zoom-in}.pc-image-actions{display:flex;align-items:start;gap:8px;flex-wrap:wrap;margin:4px 0 8px}.pc-image-actions details{max-width:100%}.pc-image-preview{position:fixed;inset:0;z-index:40000;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center}.pc-image-preview img{max-width:95vw;max-height:90vh;object-fit:contain}.pc-image-preview button{position:absolute;right:16px;top:16px;padding:8px 16px}";DOC.head.append(compactStyle);cleanups.push(()=>compactStyle.remove());
    const markerStyle=DOC.createElement('style');markerStyle.id='pc-marker-ui-style';
    markerStyle.textContent='.pc-marker-slot{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;margin:10px 0;padding:12px;border-radius:12px;background:var(--SmartThemeBlurTintColor,rgba(0,0,0,.15));border:1px solid var(--SmartThemeBorderColor,rgba(128,128,128,.35))}.pc-marker-slot details{flex:1;min-width:120px}.pc-marker-slot summary{cursor:pointer;font-size:14px}.pc-marker-slot pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto;font-size:13px;margin:10px 0 0;scrollbar-width:none}.pc-marker-slot pre::-webkit-scrollbar{display:none}.pc-marker-generate{cursor:pointer;padding:6px 12px;border-radius:8px;color:inherit;background:var(--SmartThemeBlurTintColor,transparent);border:1px solid var(--SmartThemeBorderColor,#888);font:inherit}.pc-marker-generate:disabled{opacity:.6;cursor:wait}#pc-menu-btn .pc-menu-picture{display:inline-flex;align-items:center;justify-content:center;font-size:22px;width:26px;line-height:1}';
    /* reference-marker-ui */ markerStyle.textContent += "/* Button styles adapted from st-chatu8/styles/send_data.css; original attribution retained in README. */\n.mes_text .pc-marker-slot .pc-marker-generate {\n    display: inline-block;\n    padding: 6px 12px;\n    background-color: var(--st-chatu8-accent-primary, #4a90d9);\n    color: var(--st-chatu8-text-highlight, white);\n    border: 1px solid var(--st-chatu8-border-color, transparent);\n    border-radius: 4px;\n    cursor: pointer;\n    font-size: 14px;\n    margin-left: 0;\n    font-family: inherit;\n    line-height: 1.4;\n    text-decoration: none;\n    box-sizing: border-box;\n    transition: all 0.3s ease;\n}\n\n.mes_text .pc-marker-slot .pc-marker-generate:hover {\n    background-color: var(--st-chatu8-accent-secondary, #357abd);\n}\n\n\n\n.mes_text .pc-marker-slot{display:flex;align-items:center;gap:6px;flex-wrap:wrap;width:auto;padding:0;border:0;background:transparent;margin:8px 0}\n.mes_text .pc-marker-slot>details:not(.pc-result-collapse){flex:0 1 auto;min-width:0;max-width:100%}\n.mes_text .pc-marker-slot summary{font-size:13px;line-height:1.4}\n.mes_text .pc-marker-slot pre{font:13px/1.5 sans-serif;max-height:140px;overflow:auto;white-space:pre-wrap;scrollbar-width:none}\n.mes_text .pc-marker-slot pre::-webkit-scrollbar{display:none}\n.mes_text .pc-marker-slot .pc-result-collapse{flex-basis:100%;margin:8px 0;border-radius:8px;background:transparent;border:none}\n.mes_text .pc-result-collapse>summary{display:flex;align-items:center;gap:8px;padding:8px 12px;cursor:pointer;user-select:none;background:linear-gradient(135deg,rgba(74,144,226,.15),rgba(74,144,226,.08));font-size:13px;color:#a8c8f0;border-radius:8px}\n.mes_text .pc-result-collapse>summary:before{content:'▸'}\n.mes_text .pc-result-collapse[open]>summary:before{content:'▾'}\n.mes_text .pc-result-image{display:block;max-width:100%;max-height:520px;object-fit:contain;cursor:zoom-in;touch-action:pan-y}\n.pc-image-preview{position:fixed;inset:0;z-index:40000;background:rgba(0,0,0,.95);display:flex;align-items:center;justify-content:center}\n.pc-image-dialog{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center;width:min(96vw,850px);max-height:96vh;overflow:auto;background:#1a1a2e;color:#fff;padding:12px;border-radius:8px;scrollbar-width:none}\n.pc-image-dialog::-webkit-scrollbar{display:none}\n.pc-image-dialog img{flex-basis:100%;max-width:100%;max-height:75vh;object-fit:contain}\n.pc-image-dialog textarea{flex-basis:100%;width:100%;min-height:160px;font:14px/1.5 sans-serif;scrollbar-width:none}\n.pc-image-dialog button{position:static;padding:6px 12px;min-height:32px;width:auto;font-size:14px}\n.pc-lightbox{flex-direction:column;background:rgba(0,0,0,.94);padding:0;overflow:hidden;user-select:none}\n.pc-lightbox-stage{flex:1;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none;position:relative}\n.pc-lightbox-img{max-width:96vw;max-height:86vh;width:auto;height:auto;object-fit:contain;transform-origin:center center;will-change:transform;pointer-events:none;border-radius:4px;box-shadow:0 8px 36px rgba(0,0,0,.6)}\n.pc-lightbox-bar{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);display:flex;align-items:center;flex-wrap:wrap;justify-content:center;gap:6px;max-width:96vw;padding:8px 12px;border-radius:12px;background:rgba(20,22,30,.84);backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.15);z-index:40001}\n.pc-lb-btn{position:static!important;display:inline-flex;align-items:center;justify-content:center;padding:6px 11px;min-height:32px;min-width:34px;border-radius:8px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;font-size:13px;line-height:1.2;text-decoration:none;cursor:pointer;white-space:nowrap}\n.pc-lb-btn:hover{background:rgba(255,255,255,.2)}\n.pc-lb-danger{border-color:rgba(240,90,90,.45);color:#ffb3b3}\n.pc-lb-close{background:rgba(74,144,217,.35);border-color:rgba(74,144,217,.65)}\n\n/* v1.0.6 极简图片卡片（方案 C：角标 ··· + 底部多版本小点 + 居中显示 + 深浅主题自适应） */\n.mes_text .pc-marker-slot.pc-slot-c{display:block!important;width:auto!important;max-width:100%!important;margin:10px 0!important;padding:0!important;border:0!important;background:transparent!important;font-size:13px;line-height:1.5;text-shadow:none!important}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-hidden,.mes_text .pc-marker-slot.pc-slot-c [hidden]{display:none!important}\n.mes_text .pc-marker-slot.pc-slot-c>.pc-result-collapse{display:block;margin:0!important;padding:0!important;border:0!important;background:transparent!important}\n.mes_text .pc-marker-slot.pc-slot-c>.pc-result-collapse>summary{display:none!important}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-frame{position:relative;width:fit-content;max-width:100%;margin:0 auto;border-radius:10px;overflow:hidden;line-height:0}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-frame .pc-result-image{display:block;margin:0;max-width:100%;max-height:520px;object-fit:contain;cursor:zoom-in}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-more{position:absolute;top:8px;right:8px;width:auto!important;height:auto!important;min-height:0!important;margin:0!important;padding:2px 10px 4px!important;border:0!important;border-radius:7px!important;background:rgba(0,0,0,.52)!important;color:#fff!important;font:15px/1.3 sans-serif!important;letter-spacing:.12em;cursor:pointer;box-shadow:none!important;opacity:.92;text-shadow:none!important}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-more.on{background:rgba(0,0,0,.78)!important;opacity:1}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-dots{position:absolute;left:0;right:0;bottom:8px;display:flex;justify-content:center;gap:6px;line-height:0}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-dot{width:7px!important;height:7px!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;border-radius:4px!important;background:rgba(255,255,255,.5)!important;cursor:pointer;box-shadow:none!important;transition:width .15s ease}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-dot.on{width:18px!important;background:#fff!important}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-status{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:4px 14px;border-radius:7px;background:rgba(0,0,0,.68);color:#fff;font:13px/1.6 sans-serif;white-space:nowrap}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-row{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-title{opacity:.75}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-row .pc-marker-generate{width:auto!important;min-height:0!important;margin:0!important;padding:5px 14px!important;border:1px solid rgba(128,128,128,.3)!important;border-radius:8px!important;background:var(--SmartThemeBlurTintColor,rgba(128,128,128,.2))!important;color:var(--SmartThemeBodyColor,inherit)!important;font:inherit!important;font-size:13px!important;line-height:1.5!important;box-shadow:none!important}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-row .pc-marker-generate:hover{background:rgba(128,128,128,.32)!important}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-row button.pc-c-more{position:static!important;background:rgba(128,128,128,.22)!important;color:var(--SmartThemeBodyColor,inherit)!important}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-folded{display:block;width:auto!important;min-height:0!important;margin:0 auto!important;padding:6px 14px!important;border:1px solid rgba(128,128,128,.25)!important;border-radius:8px!important;background:var(--SmartThemeBlurTintColor,rgba(128,128,128,.16))!important;color:var(--SmartThemeBodyColor,inherit)!important;font:inherit!important;font-size:13px!important;cursor:pointer;box-shadow:none!important;text-shadow:none!important}\n.mes_text .pc-marker-slot.pc-slot-c .pc-c-menu{max-width:min(100%,420px);margin:8px auto 0;padding:4px 0;border-radius:10px;border:1px solid rgba(128,128,128,.24);background:var(--SmartThemeBlurTintColor,rgba(24,26,34,.85));overflow:hidden}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-item{display:flex!important;justify-content:space-between;align-items:baseline;gap:12px;width:100%!important;min-height:0!important;margin:0!important;padding:9px 14px!important;border:0!important;border-radius:0!important;background:transparent!important;color:var(--SmartThemeBodyColor,inherit)!important;font:inherit!important;font-size:13.5px!important;text-align:left!important;cursor:pointer;box-shadow:none!important;text-shadow:none!important}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-item:hover{background:rgba(128,128,128,.18)!important}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-item:disabled{opacity:.45;cursor:default}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-item small{font-size:12px;opacity:.68;text-align:right;color:inherit}\n.mes_text .pc-marker-slot.pc-slot-c button.pc-c-item.pc-c-del{color:#e67e73!important}\n/* 纸页风格修改提示词面板 */\n.pc-image-preview .pc-image-dialog.pc-c-panel{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:0;position:relative;width:min(94vw,520px);max-height:calc(100dvh - 32px);padding:20px 20px 18px;border-radius:16px;background:var(--pc-paper,#f4efe4);color:var(--pc-ink,#3a2a22);font-family:var(--pc-font,serif);box-shadow:0 18px 50px rgba(0,0,0,.35);box-sizing:border-box}\n.pc-c-panel .pc-c-head{font-family:var(--pc-font-name,var(--pc-font,serif));font-size:19px;font-weight:600;letter-spacing:.04em;line-height:1.3;padding-right:56px}\n.pc-c-panel .pc-c-label{margin-top:14px;font-family:var(--pc-font-label,monospace);font-size:11px;letter-spacing:.2em;color:var(--pc-ink-soft,#6e5a4d)}\n.pc-image-dialog.pc-c-panel textarea{flex:none;width:100%;box-sizing:border-box;margin-top:8px;padding:10px 12px!important;border:0!important;border-radius:10px!important;outline:none!important;background:var(--pc-paper-2,#ebe4d2)!important;color:var(--pc-ink,#3a2a22)!important;box-shadow:none!important;min-height:140px;max-height:42vh;resize:vertical;font:12.5px/1.6 var(--pc-font-label,monospace)}\n.pc-c-panel .pc-c-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}\n.pc-image-dialog.pc-c-panel button.pc-c-btn{width:auto;min-height:0;margin:0;padding:7px 18px;border-radius:999px;border:1px solid var(--pc-ink,#3a2a22);background:var(--pc-ink,#3a2a22);color:var(--pc-paper,#f4efe4);font:500 14px/1.4 var(--pc-font,serif);letter-spacing:.04em;cursor:pointer;box-shadow:none}\n.pc-image-dialog.pc-c-panel button.pc-c-btn.soft{background:transparent;color:var(--pc-ink,#3a2a22);border-color:var(--pc-dash,rgba(58,42,34,.45))}\n.pc-image-dialog.pc-c-panel button.pc-c-btn.danger{background:transparent;color:#b8453a;border-color:rgba(184,69,58,.45)}\n.pc-image-dialog.pc-c-panel button.pc-c-close{position:absolute;top:16px;right:16px;width:auto;min-height:0;margin:0;padding:3px 10px;border:0;border-radius:999px;background:var(--pc-paper-2,#ebe4d2);color:var(--pc-ink-soft,#6e5a4d);font:13px/1.5 var(--pc-font,serif);cursor:pointer;box-shadow:none}\n";
    DOC.head.appendChild(markerStyle);cleanups.push(()=>markerStyle.remove());
    await loadData();
    if (getData().options.markerAuto === undefined) getData().options.markerAuto = true;
    if (getData().options.markerCharExpand === undefined) getData().options.markerCharExpand = true;
    if (getData().options.charAutoBlocks === undefined) getData().options.charAutoBlocks = true;
    if (getData().options.charBlockToast === undefined) getData().options.charBlockToast = true;
    if (getData().options.markerResultExpand === undefined) getData().options.markerResultExpand = true;
    if (getData().options.markerStream === undefined) getData().options.markerStream = true;
    __mod_chars.invalidateCharState();
    const charMacro = installCharMacro(SillyTavern.getContext(), {
        text: () => __mod_chars.characterMacroText(),
        log: message => console.warn(message),
    });
    cleanups.push(() => charMacro.uninstall());
    __mod_marker.syncRegex();
    setTimeout(() => __mod_marker.refresh(), 0);
    cleanups.push(() => {__mod_marker.stop();__mod_nai.stopQueue();});
    // 第一次用：装过智绘姬的话，把 NovelAI key 和画师搬过来
    const ns = N.settings();
    if (!ns.__imported) {
        ns.__imported = true;
        if (!N.isReady() && N.importFromZhihuiji()) toastr.info('已从智绘姬搬来 NovelAI key 和生图设置', '智库');
        N.save();
    }
    addMenuButton();
    UI.renderChip();
    UI.renderStub();
    cleanups.push(onChange(() => { UI.renderChip(); UI.renderStub(); }));

    let chatTimer = null;
    const onChat = () => {
        __mod_marker.pregenReset?.();
        if (chatTimer !== null) clearTimeout(chatTimer);
        chatTimer = setTimeout(() => { chatTimer = null; __mod_chars.invalidateCharState(); UI.renderChip(); UI.renderStub(); E.applyBindingOnChatChange(); scheduleMesButtons(); }, 250);
    };
    const onVisHide = () => { if (DOC.visibilityState === 'hidden') void __mod_store.flush(); };
    const onPageHide = () => { void __mod_store.flush(); };
    DOC.addEventListener('visibilitychange', onVisHide);
    P.addEventListener?.('pagehide', onPageHide);
    cleanups.push(() => { DOC.removeEventListener('visibilitychange', onVisHide); P.removeEventListener?.('pagehide', onPageHide); });
    DOC.addEventListener('click', onChatClick, true);
    cleanups.push(() => {
        if (chatTimer !== null) clearTimeout(chatTimer);
        if (mesBtnTimer !== null) clearTimeout(mesBtnTimer);
        DOC.removeEventListener('click', onChatClick, true);
        DOC.querySelectorAll('.pc-mes-gen, .pc-mes-outfit, .pc-mes-comic, .pc-comic-host').forEach(n => n.remove()); DOC.getElementById('pc-cbook')?.remove();
    });
    const onRendered = id => { scheduleMesButtons(id); };
    const onUserRendered = id => { scheduleMesButtons(id); };
    const onEdited = id => { scheduleMesButtons(id); __mod_chars.invalidateCharState(); void __mod_chars.applyCharacterBlocks(Number(id)); };
    const onSwiped = id => { scheduleMesButtons(id); __mod_chars.invalidateCharState(); void __mod_chars.applyCharacterBlocks(Number(id)); };
    const onDeleted = () => { __mod_chars.invalidateCharState(); };
    const onCharMsg = id => {
        const n = Number(id);
        scheduleMesButtons(n);
        setTimeout(async () => {
            try { await __mod_chars.applyCharacterBlocks(n); } catch (e) { console.warn('[智库] 角色块解析', e); }
            await __mod_marker.process(n);
        }, 0);
    };
    for (const [ev, fn] of [[event_types.USER_MESSAGE_RENDERED, onUserRendered], [event_types.CHARACTER_MESSAGE_RENDERED, onCharMsg], [event_types.MORE_MESSAGES_LOADED, onRendered], [event_types.MESSAGE_UPDATED, onEdited], [event_types.MESSAGE_SWIPED, onSwiped], [event_types.MESSAGE_DELETED, onDeleted]]) {
        if (!ev) continue;
        eventSource.on(ev, fn);
        cleanups.push(() => eventSource.removeListener?.(ev, fn));
    }
    addMesButtons();
    const streamEvent = event_types.STREAM_TOKEN_RECEIVED || 'stream_token_received';
    let streamTimer = null, streamBusy = false, streamClosed = false, lastStreamText = '';
    const cancelStreamTimer = () => { if (streamTimer !== null) { clearTimeout(streamTimer); streamTimer = null; } };
    const onStreamToken = (payload) => {
        if (streamClosed) return;
        const text = typeof payload === 'string' ? payload : (typeof payload?.text === 'string' ? payload.text : (typeof payload?.content === 'string' ? payload.content : ''));
        if (text) lastStreamText = text;
        if (streamTimer !== null) return;
        streamTimer = setTimeout(() => {
            streamTimer = null;
            if (streamBusy || streamClosed) return;
            streamBusy = true;
            const snap = lastStreamText;
            Promise.resolve(__mod_marker.pregenSweep?.(snap)).catch(e => console.warn('[智库] 流式预生成', e)).finally(() => { streamBusy = false; });
        }, 180);
    };
    eventSource.on(streamEvent, onStreamToken);
    cleanups.push(() => { cancelStreamTimer(); eventSource.removeListener?.(streamEvent, onStreamToken); });
    const genStartEvent = event_types.GENERATION_STARTED || 'generation_started';
    const onGenerationStarted = () => { streamClosed = false; cancelStreamTimer(); lastStreamText = ''; __mod_marker.pregenReset?.(); };
    eventSource.on(genStartEvent, onGenerationStarted);
    cleanups.push(() => eventSource.removeListener?.(genStartEvent, onGenerationStarted));
    const genEndEvent = event_types.GENERATION_ENDED || 'generation_ended';
    const onGenerationEnded = () => { streamClosed = true; cancelStreamTimer(); lastStreamText = ''; };
    eventSource.on(genEndEvent, onGenerationEnded);
    cleanups.push(() => eventSource.removeListener?.(genEndEvent, onGenerationEnded));
    const genStopEvent = event_types.GENERATION_STOPPED || 'generation_stopped';
    const onGenerationStopped = () => { streamClosed = true; cancelStreamTimer(); lastStreamText = ''; };
    eventSource.on(genStopEvent, onGenerationStopped);
    cleanups.push(() => eventSource.removeListener?.(genStopEvent, onGenerationStopped));
    eventSource.on(event_types.CHAT_CHANGED, onChat);
    cleanups.push(() => eventSource.removeListener?.(event_types.CHAT_CHANGED, onChat));
    E.applyBindingOnChatChange();
    {
        const detectHostDark = () => {
            try {
                const st = P.getComputedStyle?.(DOC.body);
                const raw = st?.getPropertyValue?.('--SmartThemeBodyColor')?.trim();
                const cvs = DOC.createElement?.('canvas');
                const g = cvs?.getContext?.('2d');
                if (g && (raw || st?.color)) {
                    g.fillStyle = raw || st.color;
                    g.fillRect(0, 0, 1, 1);
                    const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
                    return 0.2126 * r + 0.7152 * gr + 0.0722 * b > 140;
                }
            } catch {}
            return !!P.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
        };
        const htmlEl = DOC.documentElement;
        const applyTheme = () => {
            if (!htmlEl?.classList) return;
            const st = resolveThemeClasses(getData().options, detectHostDark());
            htmlEl.classList.toggle('pc-night', st.dark);
            htmlEl.classList.toggle('pc-day-claude', !st.dark && st.dayTheme === 'claude');
            for (const k of Object.keys(ZHIKU_NIGHT_THEMES)) htmlEl.classList.toggle('pc-nt-' + k, k === st.nightTheme);
        };
        applyTheme();
        cleanups.push(onChange(applyTheme));
        let hostObs = null;
        if (typeof P.MutationObserver === 'function') {
            hostObs = new P.MutationObserver(() => {
                if ((getData().options.nightMode || 'auto') === 'auto') applyTheme();
            });
            for (const node of [htmlEl, DOC.body]) {
                if (node) try { hostObs.observe(node, { attributes: true, attributeFilter: ['class', 'style'] }); } catch {}
            }
        }
        cleanups.push(() => {
            hostObs?.disconnect?.();
            if (htmlEl?.classList) {
                htmlEl.classList.remove('pc-night', 'pc-day-claude');
                for (const k of Object.keys(ZHIKU_NIGHT_THEMES)) htmlEl.classList.remove('pc-nt-' + k);
            }
        });
    }

    cleanups.push(() => {
        for (const id of ['pc-root', 'pc-stub', 'pc-chip']) DOC.getElementById(id)?.remove();
        DOC.querySelectorAll('.pc-sheet-backdrop, .pc-modal-backdrop, .pc-viewer').forEach(n => n.remove());
        DOC.body.classList.remove('pc-lock');
    });
    const myCleanup = () => {
        while (cleanups.length) { try { cleanups.pop()?.(); } catch { /* 忽略 */ } }
        if (P.__piaoceCleanup === myCleanup) P.__piaoceCleanup = null;
    };
    ownCleanup = myCleanup;
    P.__piaoceCleanup = myCleanup;

    // Native settings entry; no Tavern Helper globals.
    const settingsRoot = DOC.getElementById('extensions_settings2') || DOC.getElementById('extensions_settings');
    if (settingsRoot) {
        DOC.getElementById('zhiku-extension-settings')?.remove();
        const panel = DOC.createElement('div');
        panel.id = 'zhiku-extension-settings';
        panel.innerHTML = '<div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>智库</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><label class="checkbox_label" style="display:flex;padding:12px 0;font-weight:600"><input type="checkbox" data-zhiku="auto"><span>开启标记自动生图</span></label><div class="inline-drawer-content"><p>画师库、生图与共享上传</p><div class="flex-container flexGap5"><button type="button" class="menu_button" data-zhiku="open">打开智库</button><button type="button" class="menu_button" data-zhiku="switch">切换画师串</button></div></div></div>';
        panel.querySelector('[data-zhiku="open"]').addEventListener('click', () => UI.openWindow());
        panel.querySelector('[data-zhiku="switch"]').addEventListener('click', () => UI.openSwitcher());
        const autoToggle=panel.querySelector('[data-zhiku="auto"]');
        const syncAuto=()=>{autoToggle.checked=getData().options.markerAuto !== false;};
        syncAuto();
        autoToggle.addEventListener('change',()=>{getData().options.markerAuto=autoToggle.checked;__mod_store.commit({silent:true});});
        cleanups.push(onChange(syncAuto));
        settingsRoot.appendChild(panel);
        cleanups.push(() => panel.remove());
    }

    if (N.isReady()) toastr.success('打开方式：扩展设置里的「打开智库」、魔棒菜单里的「智库」、界面右边的小票根。', '智库已加载', { timeOut: 6000 });
    else toastr.info('第一次用：打开智库 → 设置，填 NovelAI key。', '智库已加载', { timeOut: 8000 });
    console.log('[智库] 脚本已加载');
}

let ownCleanup = null;
return {
    start,
    async stop() {
        await __mod_store.flush();
        ownCleanup?.();
        while (cleanups.length) { try { cleanups.pop()?.(); } catch {} }
    }
};
})();
return {
    start: update => { pcManualUpdate = typeof update === 'function' ? update : null; return __mod_script_entry.start(); },
    async stop() {
        try { await __mod_script_entry.stop(); }
        finally { for (const id of timers) window.clearTimeout(id); timers.clear(); stopped = true; }
    }
};

}
