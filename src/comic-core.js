// 漫画核心版纯逻辑模块：干净正文剥离、漫画台 @page/@panel/@character 协议解析与改编、
// 冲突词清洗、分角色出图请求组装、格位坐标估算与前端叠字气泡生成（同时兼容旧版 JSON 页面数据）。

export const COMIC_DEFAULT_NEGATIVE = 'lowres, artistic error, worst quality, bad quality, jpeg artifacts, very displeasing, watermark, signature, logo, bad anatomy, bad hands, mismatched pupils, @_@';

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
export function stripComicPositiveCounts(pos) {
    return splitComicTags(pos).filter(t => !COMIC_COUNT_TAG_RE.test(bareComicTag(t))).join(', ');
}

/** 去掉会破坏分格/留白/黑白网点的负面词；插件叠字/无对白时自动屏蔽 NAI 自己画字 */
export function buildComicNegative(baseNeg, { monochrome = true, overlayText = true } = {}) {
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
export function extractComicStory(mes, { startTag = 'image###', endTag = '###' } = {}) {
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
export function extractComicBlocks(text) {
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
export function panelBoxesFromSections(data) {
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
export function parseComicSectionPage(inner, { title = '', plan = '', id = '' } = {}) {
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
export function buildComicAdaptRequest(story, { pages = 'auto', panels = '3-4', cast = '', before = '', monochrome = true, extra = '' } = {}) {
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
export function validateComicReply(rawText, { single = false } = {}) {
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
export function parseComicAdaptOutput(rawText) {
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
export function comicLineKind(line) {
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
export function panelBoxesFor(count) {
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
export function normalizeComicPages(raw) {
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
export function buildComicPagePrompt(page, { stylePrompt = '', monochrome = true, expand = v => v } = {}) {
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
export function buildComicGenRequest(page, {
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
export function renderComicBubblesHtml(page, { esc = s => String(s), fontSize = 'clamp(8px,2.7cqw,12px)', vertical = false, show = true } = {}) {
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
