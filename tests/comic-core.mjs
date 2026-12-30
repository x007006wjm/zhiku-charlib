import assert from 'node:assert/strict';
import {
    buildComicAdaptRequest,
    buildComicGenRequest,
    buildComicNegative,
    buildComicPagePrompt,
    comicLineKind,
    extractComicBlocks,
    extractComicStory,
    normalizeComicPages,
    panelBoxesFor,
    parseComicAdaptOutput,
    parseComicSectionPage,
    renderComicBubblesHtml,
    stripComicPositiveCounts,
    validateComicReply,
} from '../src/comic-core.js';

// 1) 负面词清理：黑白模式去除 monochrome/greyscale/comic/sequence，插件叠字加上 text/speech bubble
const bwNeg = buildComicNegative('lowres, monochrome, greyscale, comic, sequence, outline, multiple scenes, bad hands', { monochrome: true, overlayText: true });
assert.ok(!/\bmonochrome\b/i.test(bwNeg));
assert.ok(!/\bgreyscale\b/i.test(bwNeg));
assert.ok(!/\bcomic\b/i.test(bwNeg));
assert.ok(!/\bsequence\b/i.test(bwNeg));
assert.ok(!/\bmultiple scenes\b/i.test(bwNeg));
assert.ok(/\bcolor\b/i.test(bwNeg));
assert.ok(/\bspeech bubble\b/i.test(bwNeg));

// 2) 画风串人数词过滤
assert.equal(stripComicPositiveCounts('artist:foo, 1girl, solo, year 2024'), 'artist:foo, year 2024');

// 3) 干净正文提取：彻底剥离 <details> 状态栏、思考块、生图标记与角色块
const dirtyMes = `<think>内部推理不要画</think>
<details><summary>状态栏</summary>好感度: 99, 地点: 虚空神殿, 装备: 圣剑</details>
<人物>蜜尔: golden hair</人物>
image###1boy, unrelated###
她端起热茶抿了一口，笑着说：“外面下雪了呢。”`;
const story = extractComicStory(dirtyMes);
assert.ok(!story.includes('虚空神殿'));
assert.ok(!story.includes('内部推理'));
assert.ok(!story.includes('unrelated'));
assert.ok(story.includes('外面下雪了呢'));

// 4) 漫画台分段协议解析 + 格位计算 + 分角色 chars 拆解
const sampleOutput = `<comic_plan>第 1 页：两格，P1 窗外飘雪，P2 少女微笑端茶。</comic_plan>
<image>
@page
rating:general, 1girl, comic page, 2 panels, vertical layout, snowy afternoon, warm indoor light
@panel P1
top half, wide shot, wooden cafe window, snow falling outside
@panel P2
bottom half, upper body, warm teacup on table
@character C1
girl, $蜜尔$, sitting, holding teacup, gentle smile
@negative
sad, crying
Text: 「外面下雪了呢。」
（真暖和啊）
</image>`;

const nativeBlocks = extractComicBlocks(sampleOutput);
assert.equal(nativeBlocks.length, 1);
assert.ok(nativeBlocks[0].plan.includes('窗外飘雪'));

const parsedPages = parseComicAdaptOutput(sampleOutput);
assert.equal(parsedPages.length, 1);
const pg = parsedPages[0];
assert.equal(pg.panels.length, 2);
assert.equal(pg.chars.length, 1);
assert.equal(pg.boxes.length, 2);
assert.equal(pg.boxes[0].y, 0);
assert.equal(pg.boxes[1].y, 0.5);
assert.deepEqual(pg.panels[1].lines, ['「外面下雪了呢。」', '（真暖和啊）']);

// 5) 组装出图请求：绕开主预设 UCP 冲突、noVibe & replaceUcp、展开分角色 $名字$
const req = buildComicGenRequest(pg, {
    stylePrompt: 'artist:bar, 1boy, solo',
    styleNeg: 'comic, border, ugly',
    aqt: 'very aesthetic, no text',
    monochrome: true,
    overlayText: true,
    canSplit: true,
    expand: s => s.replace('$蜜尔$', 'long blonde hair, cat ears, gothic lolita dress'),
});
assert.equal(req.noVibe, true);
assert.equal(req.replaceUcp, true);
assert.ok(req.positive.includes('artist:bar'));
assert.ok(!/\b1boy\b/i.test(req.positive));
assert.ok(req.positive.includes('wooden cafe window'));
assert.ok(req.positive.includes('monochrome'));
assert.equal(req.chars.length, 1);
assert.ok(req.chars[0].prompt.includes('long blonde hair, cat ears'));
assert.equal(req.chars[0].uc, 'sad, crying');
assert.ok(!/\bcomic\b/i.test(req.negative));
assert.ok(!/\bborder\b/i.test(req.negative));
assert.ok(/\bugly\b/i.test(req.negative));

// V3 / 酒馆降级模式：把 chars 合并进主 positive，不丢角色外貌
const flatReq = buildComicGenRequest(pg, {
    stylePrompt: 'artist:bar',
    monochrome: false,
    overlayText: true,
    canSplit: false,
    expand: s => s.replace('$蜜尔$', 'long blonde hair, cat ears'),
});
assert.equal(flatReq.chars.length, 0);
assert.ok(flatReq.positive.includes('long blonde hair, cat ears'));

// 6) 跨页自动横图
const spreadPg = parseComicSectionPage(`@page\nrating:general, 1girl, double-page spread, starry sky\n@panel P1\nwide shot, hill`);
assert.equal(spreadPg.ok, true);
assert.equal(spreadPg.spread, true);
const spreadReq = buildComicGenRequest(spreadPg, { width: 832, height: 1216 });
assert.equal(spreadReq.width, 1216);
assert.equal(spreadReq.height, 832);

// 7) 改编请求包含角色资料、前情与不对称分格/双驱动指引；彩漫负面自动去网点
const adaptReq = buildComicAdaptRequest(story, { cast: '- 蜜尔：blonde hair, cat ears', before: '上一楼：刚进咖啡馆', pages: '2', panels: '3-4', monochrome: false });
assert.ok(adaptReq.user.includes('blonde hair, cat ears'));
assert.ok(adaptReq.user.includes('刚进咖啡馆'));
assert.ok(adaptReq.system.includes('@character'));
assert.ok(adaptReq.system.includes('asymmetric panels'));
assert.ok(adaptReq.system.includes('-1::looking at viewer::'));
const colorNeg = buildComicNegative('lowres, bad hands', { monochrome: false, overlayText: true });
assert.ok(/\bscreentone\b/i.test(colorNeg));
assert.ok(/\bchromatic aberration\b/i.test(colorNeg));

// 不对称宽窄格位坐标按比例切分（wide > narrow）
const asymPg = parseComicSectionPage(`@page\n1girl, 1boy, comic page, 3 panels, asymmetric panels\n@panel P1\ntop left narrow panel, hand close-up\n@panel P2\ntop right wide panel, corridor\n@panel P3\nbottom wide panel, face close-up`);
assert.equal(asymPg.ok, true);
assert.equal(asymPg.boxes.length, 3);
assert.ok(asymPg.boxes[1].w > asymPg.boxes[0].w);
assert.equal(asymPg.boxes[2].w, 1);

// 8) 对白分类与旧 JSON 兼容（不丢弃逐格 visual）
assert.deepEqual(comicLineKind('「等一下！」'), { kind: 'speech', text: '等一下！' });
assert.deepEqual(comicLineKind('（她居然笑了…）'), { kind: 'thought', text: '她居然笑了…' });
assert.deepEqual(comicLineKind('咚！'), { kind: 'sfx', text: '咚！' });
assert.deepEqual(comicLineKind('雨声渐大，走廊陷入沉默。'), { kind: 'narr', text: '雨声渐大，走廊陷入沉默。' });

const jsonPages = normalizeComicPages({
    pages: [{
        title: '雨夜重逢',
        prompt: 'rainy night',
        panels: [
            { visual: 'upper body, $白雪$, rain, umbrella', lines: ['「你回来了。」', '（心跳好快）'] },
            { visual: 'close-up, eyes, tear', lines: ['雨滴落在伞面。'] },
        ],
    }],
});
assert.equal(jsonPages.length, 1);
assert.ok(jsonPages[0].prompt.includes('rain, umbrella'));
assert.ok(jsonPages[0].prompt.includes('close-up, eyes, tear'));
assert.equal(panelBoxesFor(4).length, 4);

const legacyPrompt = buildComicPagePrompt(jsonPages[0], {
    stylePrompt: 'artist:foo',
    monochrome: true,
    expand: s => s.replace('$白雪$', '1girl, silver hair'),
});
assert.ok(legacyPrompt.includes('monochrome, greyscale'));
assert.ok(legacyPrompt.includes('1girl, silver hair'));
assert.ok(legacyPrompt.includes('2koma'));

const html = renderComicBubblesHtml(pg, { fontSize: 'clamp(8px,2.7cqw,12px)', vertical: false, show: true });
assert.ok(html.includes('pc-comic-caps'));
assert.ok(html.includes('pc-cpanel-box'));
assert.ok(html.includes('pc-cb2 speech'));
assert.ok(html.includes('pc-cb2 thought'));
assert.equal(renderComicBubblesHtml(pg, { show: false }), '');

// 9) 重编前严格校验：截断的 <image> 或未闭合标签必须抛错，绝不覆盖旧漫画页
assert.throws(() => validateComicReply('<comic_plan>第 1 页</comic_plan><image>\n@page\n1girl, comic page'), /未写完|缺少/);
assert.throws(() => validateComicReply('<image>\n@page\n1girl, comic\n@panel P1\n</image>'), /末尾只有标题/);
const fullWidthOk = validateComicReply('＜image＞\n＠page 1girl, comic page, 1 panel\n＠panel P1: wide shot, cafe\n＜/image＞');
assert.equal(fullWidthOk.validated, true);
assert.equal(parseComicAdaptOutput(fullWidthOk.text).length, 1);

console.log('comic-core tests passed');
