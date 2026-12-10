import assert from 'node:assert/strict';
import {
    extractBooruCandidates,
    fetchDanbooruPool,
    normalizeBooruTag,
    parseSampleTemplateId,
    rememberSampleChar,
    resolveSampleDimensions,
    resolveSampleNegative,
    rollDanbooruSample,
    sanitizeSampleTags,
} from '../src/danbooru-sample.js';

// 1. 专属负面词替换主预设 UCP；留空时沿用主预设 UCP
assert.deepEqual(
    resolveSampleNegative({ ticketNeg: 'bad hands, ugly', presetUcp: 'lowres, worst quality' }),
    { negative: 'bad hands, ugly', usedTicketNeg: true },
);
assert.deepEqual(
    resolveSampleNegative({ ticketNeg: '   ', presetUcp: 'lowres, nsfw, worst quality' }),
    { negative: 'nsfw, lowres, worst quality', usedTicketNeg: false },
);
assert.deepEqual(
    resolveSampleNegative({ ticketNeg: '（仅提示）', presetUcp: 'lowres, bad anatomy' }),
    { negative: 'lowres, bad anatomy', usedTicketNeg: false },
);

// 2. 模板 ID 解析与随机画幅解析
assert.deepEqual(parseSampleTemplateId('nsfw_random').shot, 'random');
assert.equal(parseSampleTemplateId('nsfw_random').nsfw, true);
assert.equal(parseSampleTemplateId('sfw_head').width, 1024);
assert.deepEqual(resolveSampleDimensions({ shot: 'full', frameKey: 'landscape' }), {
    shot: 'full', width: 768, height: 1344, label: '立绘 9:16',
});
assert.deepEqual(resolveSampleDimensions({ shot: 'random', frameKey: 'landscape' }), {
    shot: 'random', width: 1216, height: 832, label: '横图 3:2',
});
assert.equal(resolveSampleDimensions({ shot: 'random', frameKey: 'unknown', rng: () => 0 }).width, 832);

// 3. 标签清洗与 SFW/NSFW 约束
assert.equal(normalizeBooruTag('fern_(sousou_no_frieren)'), 'fern (sousou no frieren)');
assert.equal(normalizeBooruTag('artist:foo'), '');
assert.equal(normalizeBooruTag('masterpiece'), '');
assert.equal(normalizeBooruTag('hatsune_miku_(cosplay)'), '');

const sfwClean = sanitizeSampleTags({
    character: 'frieren',
    nsfw: false,
    rawTags: 'artist:someone, masterpiece, nsfw, nude, 1girl, solo, frieren, 1boy, sunset, rooftop, floating hair, looking back, gentle smile, 中文杂质',
});
assert.equal(sfwClean.character, 'frieren');
assert.equal(sfwClean.positive, '1girl, solo, frieren, sunset, rooftop, floating hair, looking back, gentle smile');

const nsfwClean = sanitizeSampleTags({
    character: 'misono_mika',
    nsfw: true,
    rawTags: 'misono mika, bedroom, white sheets, lying, blush, parted lips, warm lighting',
});
assert.equal(nsfwClean.positive.startsWith('nsfw, 1girl, solo, misono mika,'), true);

// 4. Danbooru 候选过滤（排除多男/多人/黑白漫画、延后近期角色）
const extracted = extractBooruCandidates({
    posts: [
        { tag_string_character: 'misono_mika', tag_string_general: '1girl solo rooftop sunset wind' },
        { tag_string_character: 'some_guy', tag_string_general: '1boy solo rooftop' },
        { tag_string_character: 'comic_girl', tag_string_general: '1girl solo 4koma monochrome' },
    ],
    tags: [
        { name: 'hatsune_miku', category: 4, post_count: 150000 },
        { name: 'tiny_tag', category: 4, post_count: 20 },
        { name: 'deprecated_girl', category: 4, post_count: 5000, is_deprecated: true },
    ],
    recentChars: ['hatsune miku'],
    rng: () => 0,
});
assert.deepEqual(extracted.characters, ['misono mika', 'hatsune miku']);
assert.ok(extracted.moodTags.includes('rooftop'));

// 5. 在线拉取失败时自动退回内置少女角色池
const fbPool = await fetchDanbooruPool({
    nsfw: false,
    fetchImpl: async () => { throw new Error('network down'); },
    recentChars: ['frieren'],
});
assert.equal(fbPool.source, 'fallback');
assert.ok(fbPool.characters.length >= 20);
assert.notEqual(fbPool.characters[0], 'frieren');

// 6. 主源 Danbooru 失败切 AIBooru 备用
const seenUrls = [];
const aiPool = await fetchDanbooruPool({
    nsfw: true,
    rng: () => 0.1,
    fetchImpl: async url => {
        seenUrls.push(url);
        if (url.includes('danbooru.donmai.us')) return { ok: false, status: 403 };
        if (url.includes('/tags.json')) {
            return {
                ok: true,
                json: async () => ['rem', 'emilia', 'saber', 'frieren', 'elaina', 'kitagawa_marin'].map(name => ({ name, category: 4, post_count: 8000 })),
            };
        }
        return { ok: true, json: async () => [] };
    },
});
assert.equal(aiPool.source, 'aibooru');
assert.ok(seenUrls.some(u => u.includes('1girl%20rating%3Ae')));

// 7. 完整 rollDanbooruSample（含 JSON 输出、去重记录、高 temperature、以及纯 tag 文本容错）
const recent = [];
let seenTemp = null;
const res = await rollDanbooruSample({
    templateId: 'sfw_random',
    recentChars: recent,
    fetchImpl: async () => { throw new Error('offline'); },
    pickJson: raw => JSON.parse(raw),
    askLLM: async (_sys, _user, opts) => {
        seenTemp = opts.temperature;
        return JSON.stringify({
            character: 'tokisaki_kurumi',
            frame: 'landscape',
            tags: '1girl, solo, tokisaki kurumi, clock tower, golden hour, gothic dress, from below, floating hair, smirk',
        });
    },
});
assert.equal(seenTemp, 0.95);
assert.equal(res.character, 'tokisaki kurumi');
assert.equal(res.width, 1216);
assert.equal(res.height, 832);
assert.equal(res.actualShot, 'random');
assert.deepEqual(recent, ['tokisaki kurumi']);

const plainRes = await rollDanbooruSample({
    templateId: 'sfw_head',
    recentChars: recent,
    fetchImpl: async () => { throw new Error('offline'); },
    pickJson: () => { throw new Error('not json'); },
    askLLM: async () => '1girl, solo, violet evergarden, close-up, portrait, dappled sunlight, blue eyes, gentle smile, wind',
});
assert.equal(plainRes.character, 'violet evergarden');
assert.equal(plainRes.width, 1024);

rememberSampleChar(recent, 'tokisaki kurumi', 2);
assert.deepEqual(recent, ['violet evergarden', 'tokisaki kurumi']);

console.log('danbooru-sample ok');
