// 例图随机抽签纯逻辑模块：从 Danbooru（备用 AIBooru / 内置精选池）拉取热门少女角色与构图灵感，
// 交由插件 AI 模型组合成干净的 NovelAI Danbooru 标签；负面词在画师串填入专属负面时直接替换主预设。

export const SAMPLE_SHOTS = {
    head: { name: '头像', width: 1024, height: 1024, ratio: '1:1', framingHint: '头像特写（portrait / close-up / face focus，突出面部神态、发丝与近景光影）' },
    bust: { name: '胸像', width: 896, height: 1152, ratio: '3:4', framingHint: '胸像或半身（upper body / cowboy shot，带自然手部动作、服饰细节与景深背景）' },
    full: { name: '立绘', width: 768, height: 1344, ratio: '9:16', framingHint: '全身立绘（full body，写出完整穿搭、鞋袜腿部与生动站姿/坐姿/动态动作）' },
    random: { name: '随机', width: 832, height: 1216, ratio: '随机', framingHint: '完全随机构图、镜头角度（如 from above / from below / from side / dutch angle）与景别' },
};

export const SAMPLE_RANDOM_FRAMES = {
    portrait: { width: 832, height: 1216, shot: 'bust', label: '竖图 2:3' },
    bust: { width: 896, height: 1152, shot: 'bust', label: '胸像 3:4' },
    tall: { width: 768, height: 1344, shot: 'full', label: '长竖 9:16' },
    square: { width: 1024, height: 1024, shot: 'head', label: '方图 1:1' },
    landscape: { width: 1216, height: 832, shot: 'random', label: '横图 3:2' },
};

export const SAMPLE_BOORU_ENDPOINTS = [
    { name: 'danbooru', base: 'https://danbooru.donmai.us' },
    { name: 'aibooru', base: 'https://aibooru.online' },
];

export const SAMPLE_FALLBACK_CHARACTERS = [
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

export function normalizeBooruTag(raw) {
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

export function parseSampleTemplateId(templateId) {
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

export function extractBooruCandidates({ posts = [], tags = [], recentChars = [], rng = Math.random } = {}) {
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

export function buildFallbackSamplePool({ nsfw = false, recentChars = [], rng = Math.random } = {}) {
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

export async function fetchDanbooruPool({ nsfw = false, fetchImpl = globalThis.fetch, recentChars = [], rng = Math.random, timeoutMs = 6500, endpoints = SAMPLE_BOORU_ENDPOINTS } = {}) {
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

export function buildSampleLlmPrompt({ nsfw = false, shot = 'bust', pool, recentChars = [] }) {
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

export function sanitizeSampleTags({ rawTags, character = '', nsfw = false }) {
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

export function resolveSampleDimensions({ shot = 'bust', frameKey = '', rng = Math.random } = {}) {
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
export function resolveSampleNegative({ ticketNeg = '', presetUcp = '' } = {}) {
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

export function rememberSampleChar(recentChars, character, limit = 40) {
    if (!Array.isArray(recentChars)) return;
    const k = sampleKey(character);
    if (!k) return;
    for (let i = recentChars.length - 1; i >= 0; i--) {
        if (sampleKey(recentChars[i]) === k) recentChars.splice(i, 1);
    }
    recentChars.push(String(character).trim());
    if (recentChars.length > limit) recentChars.splice(0, recentChars.length - limit);
}

export async function rollDanbooruSample({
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
