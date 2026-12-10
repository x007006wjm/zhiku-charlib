import assert from 'node:assert/strict';

/**
 * 例图改为 Danbooru（备用 AIBooru / 内置精选池）+ 插件 AI 随机抽取少女角色与构图：
 * - 移除设置页、单串弹窗、批量页的「例图提示词」编辑与预览入口
 * - 新增「随机」构图（头像 / 胸像 / 立绘 / 随机 四选多选；批量页支持「本批共用同一套词」）
 * - 正面固定词沿用主预设；画师串页填入专属负面词时直接替换主预设 UCP（含 V5 tag_hint_uc_preset 置 0）
 */
export function applyDanbooruSample(src) {
    let s = src;
    function patch(a, b) {
        const count = s.split(a).length - 1;
        assert.equal(count, 1, `[apply-danbooru-sample] anchor match count=${count}: ${a.slice(0, 90)}`);
        s = s.replace(a, () => b);
    }

    // 1. 模型层：SHOTS 增加 random，shotOf 兼容 img.shot 与 random 后缀
    patch(
`const SHOTS = {
    head: { name: '头像', width: 1024, height: 1024, ratio: '1:1' },
    bust: { name: '胸像', width: 896, height: 1152, ratio: '3:4' },
    full: { name: '立绘', width: 768, height: 1344, ratio: '9:16' },
};`,
`const SHOTS = {
    head: { name: '头像', width: 1024, height: 1024, ratio: '1:1' },
    bust: { name: '胸像', width: 896, height: 1152, ratio: '3:4' },
    full: { name: '立绘', width: 768, height: 1344, ratio: '9:16' },
    random: { name: '随机', width: 832, height: 1216, ratio: '随机' },
};`
    );

    patch(
`function shotOf(data, img) {
    const t = data.templates[img.template];
    if (t?.shot) return t.shot;
    const m = /_(head|bust|full)$/.exec(img.template || '');
    return m ? m[1] : 'bust';
}`,
`function shotOf(data, img) {
    if (img?.shot && SHOTS[img.shot]) return img.shot;
    const m = /_(head|bust|full|random)$/.exec(img?.template || '');
    if (m && SHOTS[m[1]]) return m[1];
    const t = data?.templates?.[img?.template];
    if (t?.shot && SHOTS[t.shot]) return t.shot;
    return 'bust';
}`
    );

    // 2. NovelAI 参数层：例图使用画师串专属负面词替换主预设时，V5 不再附带全局 UC preset 提示
    patch(
        'function buildParameters({ positive, negative, width, height, seed, chars = [], refs = null, director = null }) {',
        'function buildParameters({ positive, negative, width, height, seed, chars = [], refs = null, director = null, replaceUcp = false }) {'
    );
    patch(
        '        p.tag_hint_uc_preset = { heavy: 1, furryfocus: 2, light: 3, humanfocus: 4 }[k] ?? 0;',
        '        p.tag_hint_uc_preset = replaceUcp ? 0 : ({ heavy: 1, furryfocus: 2, light: 3, humanfocus: 4 }[k] ?? 0);'
    );

    // 3. 翻译 / AI 层：askLLM 支持可选 temperature（默认仍 0.3），新增 rollSamplePrompt
    patch(
`async function askLLM(system, user, { maxTokens = 800 } = {}) {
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
        res = await fetch(\`\${api.url}/chat/completions\`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(api.key ? { Authorization: \`Bearer \${api.key}\` } : {}) },
            body: JSON.stringify({ model: api.model, messages, temperature: 0.3, stream: false }),
        });
    } else {
        res = await fetch('/api/backends/chat-completions/generate', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                chat_completion_source: 'custom',
                custom_url: api.url,
                custom_include_headers: api.key ? \`Authorization: "Bearer \${api.key.replace(/"/g, '\\\\"')}"\` : '',
                model: api.model, messages, temperature: 0.3, stream: false, max_tokens: maxTokens,
            }),
        });
    }`,
`async function askLLM(system, user, { maxTokens = 800, temperature = 0.3 } = {}) {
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
        res = await fetch(\`\${api.url}/chat/completions\`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(api.key ? { Authorization: \`Bearer \${api.key}\` } : {}) },
            body: JSON.stringify({ model: api.model, messages, temperature, stream: false }),
        });
    } else {
        res = await fetch('/api/backends/chat-completions/generate', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                chat_completion_source: 'custom',
                custom_url: api.url,
                custom_include_headers: api.key ? \`Authorization: "Bearer \${api.key.replace(/"/g, '\\\\"')}"\` : '',
                model: api.model, messages, temperature, stream: false, max_tokens: maxTokens,
            }),
        });
    }`
    );
    patch(
        'translatePairLabels, identifyCanon, extractCastFromText };',
        'translatePairLabels, identifyCanon, extractCastFromText, rollSamplePrompt };'
    );
    patch(
        'return { hasChinese, apiProfiles, activeApiId, currentApi, askLLM,',
`const recentSampleChars = [];
async function rollSamplePrompt(templateId) {
    return rollDanbooruSample({
        templateId,
        askLLM,
        pickJson,
        fetchImpl: (...args) => fetch(...args),
        recentChars: recentSampleChars,
    });
}
return { hasChinese, apiProfiles, activeApiId, currentApi, askLLM,`
    );

    // 4. 生图引擎层：generateSample 沿用主预设正面固定词、专属负面词直接替换主预设 UCP
    patch(
`/** 生成一张例图：画师串 + 例图模板（不带氛围和角色） */
async function generateSample({ fixed, template, neg = '' }) {
    const { positive, negative } = composeStudio({ pos: joinTags([fixed, template.positive]), neg: joinTags([neg, template.negative]) });
    return run({ noVibe: true, positive, negative, width: Number(template.width) || undefined, height: Number(template.height) || undefined });
}`,
`/** 生成一张例图：画师串 + Danbooru/AI 随机少女构图（正面固定词沿用主预设；画师串填了专属负面词时直接替换主预设） */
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
}`
    );

    patch(
`async function saveImageTo(ref, dataUrl, { nsfw = false, templateId = '' } = {}) {
    const d = getData();
    const t = M.resolveTicket(d, ref);
    if (!t) throw new Error('这个画师 / 画师组已经被删掉了');
    const id = M.uid('i_');
    const { path } = await uploadImage(dataUrl, \`\${ref.type}_\${ref.id}_\${id}\`);
    t.item.images.push({ id, path, nsfw: !!nsfw, template: templateId, createdAt: Date.now() });
    commit();
    return id;
}

async function makeSampleFor(ref, templateId) {
    const d = getData();
    const tpl = d.templates[templateId] || d.templates.sfw_bust;
    const fixed = M.ticketString(d, ref);
    const image = await generateSample({ fixed, template: tpl, neg: M.ticketNeg(d, ref) });
    await saveImageTo(ref, image, { nsfw: tpl.nsfw, templateId: tpl.id });
    return image;
}

function createBatch(jobs, { onUpdate } = {}) {
    const state = {
        jobs: jobs.map(j => ({ ...j, status: 'wait', error: '', image: '' })),
        paused: false, stopped: false, running: false,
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
                job.image = await makeSampleFor(job.ref, job.templateId);
                job.status = 'done';
            } catch (e) {
                job.status = 'error'; job.error = e.message || String(e);
            }
            tick();
        }
        state.running = false; tick();
    };`,
`async function saveImageTo(ref, dataUrl, { nsfw = false, templateId = '', shot = '', character = '', prompt = '', source = '' } = {}) {
    const d = getData();
    const t = M.resolveTicket(d, ref);
    if (!t) throw new Error('这个画师 / 画师组已经被删掉了');
    const id = M.uid('i_');
    const { path } = await uploadImage(dataUrl, \`\${ref.type}_\${ref.id}_\${id}\`);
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
    };`
    );

    // 5. UI 状态与样式
    patch(
`    batch: { text: '', rating: 'sfw', shot: 'all', skipExisting: true, state: null },
    sample: { rating: 'sfw', shots: new Set(['bust']) },`,
`    batch: { text: '', rating: 'sfw', shot: 'random', skipExisting: true, sharePrompt: false, state: null },
    sample: { rating: 'sfw', shots: new Set(['random']) },`
    );

    patch(
        '.pc-sp-shots { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 6px; }',
        '.pc-sp-shots { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 6px; }'
    );
    patch(
        '.shot-full .pc-thumb { width: 124px; height: 220px; }',
        '.shot-full .pc-thumb { width: 124px; height: 220px; }.shot-random .pc-thumb { width: 180px; height: 140px; }'
    );
    patch(
        '.shot-full img, .pc-bcell.shot-full > span { aspect-ratio: 9 / 16; }',
        '.shot-full img, .pc-bcell.shot-full > span { aspect-ratio: 9 / 16; }.shot-random img, .pc-bcell.shot-random > span { aspect-ratio: 4 / 5; }'
    );

    // 6. 画廊：兼容 random 构图并在 tooltip 里附上抽到的角色与提示词
    patch(
`    const order = { head: 0, bust: 1, full: 2 };
    const imgs = [...it.images].sort((a, b) => order[M.shotOf(d, a)] - order[M.shotOf(d, b)]);
    return \`<div class="pc-gallery">\${imgs.map(i => { const sh = M.shotOf(d, i); return \`<div class="pc-gal-item shot-\${sh}">\${thumb(i, { showNsfw: true })}<span class="pc-shot">\${i.nsfw ? 'NSFW ' : ''}\${M.SHOTS[sh].name}</span><button class="pc-thumb-del" data-act="delimg" \${refAttr(ref)} data-img="\${i.id}" aria-label="删除这张例图">×</button></div>\`; }).join('')}`,
`    const order = { head: 0, bust: 1, full: 2, random: 3 };
    const imgs = [...it.images].sort((a, b) => (order[M.shotOf(d, a)] ?? 9) - (order[M.shotOf(d, b)] ?? 9));
    return \`<div class="pc-gallery">\${imgs.map(i => { const sh = M.shotOf(d, i); const tip = [i.character ? '角色：' + i.character : '', i.prompt || ''].filter(Boolean).join('\\n'); return \`<div class="pc-gal-item shot-\${sh}" \${tip ? \`title="\${esc(tip)}"\` : ''}>\${thumb(i, { showNsfw: true })}<span class="pc-shot">\${i.nsfw ? 'NSFW ' : ''}\${(M.SHOTS[sh] || M.SHOTS.random).name}</span><button class="pc-thumb-del" data-act="delimg" \${refAttr(ref)} data-img="\${i.id}" aria-label="删除这张例图">×</button></div>\`; }).join('')}`
    );

    // 7. 单串/批量构图选择器与弹窗：去掉「改提示词」，加入「随机」构图与来源提示
    patch(
`/** 例图：SFW/NSFW × 头像/胸像/立绘 */
function sampleChooser(scope) {
    const o = scope === 'batch' ? ui.batch : ui.sample;
    const ratings = scope === 'batch' ? [['sfw', 'SFW'], ['nsfw', 'NSFW'], ['both', '两种']] : [['sfw', 'SFW'], ['nsfw', 'NSFW']];
    const shots = [...Object.entries(M.SHOTS).map(([k, v]) => [k, \`\${v.name} \${v.ratio}\`]), ['all', '三种都要']];
    return \`<div class="pc-chips wrap">\${ratings.map(([k, t]) => \`<button class="pc-pill tiny \${o.rating === k ? 'on' : 'dashed'} \${k === 'nsfw' ? 'nsfw' : ''}" data-act="pickrating" data-scope="\${scope}" data-v="\${k}">\${t}</button>\`).join('')}</div>
      <div class="pc-chips wrap">\${shots.map(([k, t]) => \`<button class="pc-pill tiny \${o.shot === k ? 'on' : 'dashed'}" data-act="pickshot" data-scope="\${scope}" data-v="\${k}">\${t}</button>\`).join('')}
      <button class="pc-pill tiny dashed" data-act="edittpl" data-scope="\${scope}">改提示词</button></div>\`;
}
/** 生成例图：先弹小面板选 SFW/NSFW 和构图 */
function openSamplePicker(ref, redraw) {
    const d = getData();
    DOC.querySelector('.pc-sp-back')?.remove();
    const back = DOC.createElement('div');
    back.className = 'pc-sheet-backdrop pc-sp-back fresh'; setTimeout(() => back.classList.remove('fresh'), 400);
    const openedAt = Date.now();
    const shapes = { head: [22, 22], bust: [20, 27], full: [15, 27] };
    const draw = () => {
        const n = chosenTemplates('sample').length;
        back.innerHTML = \`<section class="pc-sheet pc-sp">
          <div class="pc-sheet-grip" aria-hidden="true"></div>
          <h3 class="pc-h3" style="margin:0">生成例图 · \${esc(M.ticketName(d, ref))}</h3>
          <div class="pc-label">内容</div>
          <div class="pc-seg">\${[['sfw', 'SFW'], ['nsfw', 'NSFW']].map(([k, t]) => \`<button class="\${ui.sample.rating === k ? 'on' : ''}" data-sp="rating" data-v="\${k}">\${t}</button>\`).join('')}</div>
          <div class="pc-label">构图（可以多选）</div>
          <div class="pc-sp-shots">\${Object.entries(M.SHOTS).map(([k, v]) => \`<button class="\${ui.sample.shots.has(k) ? 'on' : ''}" data-sp="shot" data-v="\${k}"><i style="width:\${shapes[k][0]}px;height:\${shapes[k][1]}px"></i>\${v.name}<small>\${v.ratio}</small></button>\`).join('')}</div>
          <div class="pc-row-between pc-mt-s"><button class="pc-linkish" data-sp="tpl">改提示词</button><span class="pc-dim small">会生成 \${n} 张</span></div>
          <button class="pc-btn dark big pc-mt-s" data-sp="go" \${n ? '' : 'disabled'}>\${seal()}\${n ? '开始生成' : '先选一种构图'}</button>
        </section>\`;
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
        if (k === 'tpl') { back.remove(); await openTemplateEditor(chosenTemplates('sample')[0] || 'sfw_bust'); }
        if (k === 'go') {
            const tpls = chosenTemplates('sample');
            back.remove();
            ui.busyRefs.add(ref.id); redraw();
            try { for (const t of tpls) { await E.makeSampleFor(ref, t); redraw(); } toastr.success(\`例图已保存（\${tpls.length} 张）\`, '智库', { timeOut: 1800 }); }
            catch (e) { toastr.error(e.message, '生成例图失败'); }
            finally { ui.busyRefs.delete(ref.id); redraw(); }
        }
    });
}

/** 选中的组合对应哪些模板 id */
function chosenTemplates(scope) {
    const o = scope === 'batch' ? ui.batch : ui.sample;
    const rs = o.rating === 'both' ? ['sfw', 'nsfw'] : [o.rating];
    const ss = scope === 'batch' ? (o.shot === 'all' ? Object.keys(M.SHOTS) : [o.shot]) : Object.keys(M.SHOTS).filter(k => o.shots.has(k));
    return rs.flatMap(r => ss.map(sh => \`\${r}_\${sh}\`)).filter(id => getData().templates[id]);
}`,
`/** 例图：SFW/NSFW × 头像/胸像/立绘/随机 */
function sampleChooser(scope) {
    const o = scope === 'batch' ? ui.batch : ui.sample;
    const ratings = scope === 'batch' ? [['sfw', 'SFW'], ['nsfw', 'NSFW'], ['both', '两种']] : [['sfw', 'SFW'], ['nsfw', 'NSFW']];
    const shots = [
        ...Object.entries(M.SHOTS).map(([k, v]) => [k, k === 'random' ? '随机构图' : \`\${v.name} \${v.ratio}\`]),
        ['all', '三种都要'],
    ];
    return \`<div class="pc-chips wrap">\${ratings.map(([k, t]) => \`<button class="pc-pill tiny \${o.rating === k ? 'on' : 'dashed'} \${k === 'nsfw' ? 'nsfw' : ''}" data-act="pickrating" data-scope="\${scope}" data-v="\${k}">\${t}</button>\`).join('')}</div>
      <div class="pc-chips wrap">\${shots.map(([k, t]) => \`<button class="pc-pill tiny \${o.shot === k ? 'on' : 'dashed'}" data-act="pickshot" data-scope="\${scope}" data-v="\${k}">\${t}</button>\`).join('')}</div>\`;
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
        back.innerHTML = \`<section class="pc-sheet pc-sp">
          <div class="pc-sheet-grip" aria-hidden="true"></div>
          <h3 class="pc-h3" style="margin:0">生成例图 · \${esc(M.ticketName(d, ref))}</h3>
          <div class="pc-label">内容</div>
          <div class="pc-seg">\${[['sfw', 'SFW'], ['nsfw', 'NSFW']].map(([k, t]) => \`<button class="\${ui.sample.rating === k ? 'on' : ''}" data-sp="rating" data-v="\${k}">\${t}</button>\`).join('')}</div>
          <div class="pc-label">构图（可以多选）</div>
          <div class="pc-sp-shots">\${Object.entries(M.SHOTS).map(([k, v]) => \`<button class="\${ui.sample.shots.has(k) ? 'on' : ''}" data-sp="shot" data-v="\${k}"><i style="width:\${shapes[k][0]}px;height:\${shapes[k][1]}px;\${k === 'random' ? 'border:1.5px dashed currentColor;background:transparent;transform:rotate(-6deg)' : ''}"></i>\${v.name}<small>\${k === 'random' ? 'AI定' : v.ratio}</small></button>\`).join('')}</div>
          <div class="pc-row-between pc-mt-s"><span class="pc-dim small">AI 从 Danbooru 随机抽少女与构图</span><span class="pc-dim small">会生成 \${n} 张</span></div>
          <div class="pc-dim small" style="margin-top:4px">\${hasOwnNeg ? '负面词将使用本串专属负面（替换主预设）' : '固定正负面词沿用主预设'}</div>
          <button class="pc-btn dark big pc-mt-s" data-sp="go" \${n ? '' : 'disabled'}>\${seal()}\${n ? '开始生成' : '先选一种构图'}</button>
        </section>\`;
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
                toastr.success(\`例图已保存（\${tpls.length} 张\${chars ? '：' + chars : ''}\${fb}）\`, '智库', { timeOut: 2800 });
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
    return rs.flatMap(r => ss.filter(sh => SAMPLE_SHOTS[sh]).map(sh => \`\${r}_\${sh}\`));
}`
    );

    // 8. 批量生成例图页：移除旧提示词折叠块，新增「本批共用同一套词」开关
    patch(
`    const tplText = tpls.map(t => d.templates[t]?.positive).filter(Boolean).join(' / ');`,
`    const batchMeta = id => parseSampleTemplateId(id);`
    );
    patch(
`    <div class="pc-grid2 pc-mt pc-bgrid">\${st.jobs.map((j, i) => \`<div class="pc-bcell shot-\${d.templates[j.templateId]?.shot || 'bust'} \${j.picked ? 'on' : ''} \${j.status}" \${j.status === 'done' ? \`data-act="batchpick" data-i="\${i}"\` : ''} title="\${esc(j.error)}">
        \${j.image ? \`<img src="\${esc(j.image)}" alt="">\` : \`<span>\${{ wait: '排队', run: '<span class="pc-busy">生成中</span>', error: '失败', skip: '已有，跳过' }[j.status] || ''}</span>\`}
        \${j.status === 'done' ? \`<i class="pc-bpick">\${j.picked ? '✓' : ''}</i>\` : ''}
        <b class="mono">\${esc(M.ticketName(d, j.ref))} · \${esc(d.templates[j.templateId]?.name || '')}</b></div>\`).join('')}</div>`,
`    <div class="pc-grid2 pc-mt pc-bgrid">\${st.jobs.map((j, i) => { const bm = batchMeta(j.templateId); const tip = j.error || [j.character ? '角色：' + j.character : '', j.prompt || ''].filter(Boolean).join('\\n'); return \`<div class="pc-bcell shot-\${bm.shot} \${j.picked ? 'on' : ''} \${j.status}" \${j.status === 'done' ? \`data-act="batchpick" data-i="\${i}"\` : ''} title="\${esc(tip)}">
        \${j.image ? \`<img src="\${esc(j.image)}" alt="">\` : \`<span>\${{ wait: '排队', run: '<span class="pc-busy">生成中</span>', error: '失败', skip: '已有，跳过' }[j.status] || ''}</span>\`}
        \${j.status === 'done' ? \`<i class="pc-bpick">\${j.picked ? '✓' : ''}</i>\` : ''}
        <b class="mono">\${esc(M.ticketName(d, j.ref))} · \${esc(bm.name)}\${j.character ? ' · ' + esc(j.character) : ''}</b></div>\`; }).join('')}</div>`
    );
    patch(
`      \${label('用哪种提示词')}
      \${sampleChooser('batch')}
      <label class="pc-switch"><input type="checkbox" data-bind-check="batch.skipExisting" \${b.skipExisting ? 'checked' : ''}><span></span>已经有这种例图的画师跳过</label>
      <div class="pc-row-between"><span>共 \${names.length} 位画师，会生成 <b>\${count}</b> 张</span><span class="pc-dim small">会用掉 NovelAI 点数</span></div>
    </section>
    <details class="pc-fold"><summary><b>例图提示词</b><i>\${esc(tplText)}</i></summary><div class="pc-fold-in">
      \${tpls.map(t => \`<div class="pc-label">\${esc(d.templates[t]?.name)}</div><p class="pc-quote small mono">正面：\${esc(d.templates[t]?.positive)}<br>负面：\${esc(d.templates[t]?.negative)}</p>\`).join('')}
      <button class="pc-btn" data-act="edittpl" data-scope="batch">改提示词</button></div></details>`,
`      \${label('分级与构图')}
      \${sampleChooser('batch')}
      <label class="pc-switch"><input type="checkbox" data-bind-check="batch.skipExisting" \${b.skipExisting ? 'checked' : ''}><span></span>已经有这种例图的画师跳过</label>
      <label class="pc-switch"><input type="checkbox" data-bind-check="batch.sharePrompt" \${b.sharePrompt ? 'checked' : ''}><span></span>本批共用同一套词<small>关闭时每张各自用 AI 从 Danbooru 重抽；开启后同构图共用角色与构图，方便横向对比画风</small></label>
      <div class="pc-hint" style="margin-top:6px">由「设置 → 翻译和 AI」当前接口从 Danbooru 随机抽少女角色与构图；固定词沿用主预设，填了专属负面词的画师串自动替换主预设负面。</div>
      <div class="pc-row-between"><span>共 \${names.length} 位画师，会生成 <b>\${count}</b> 张</span><span class="pc-dim small">会用掉 NovelAI 点数</span></div>
    </section>`
    );

    patch(
`    if (old?.running) {
        // 正在生成：排到后面
        for (const j of jobs) old.jobs.push({ ...j, status: j.skip ? 'skip' : 'wait', error: '', image: '' });
        toastr.info(\`已排到后面，共 \${old.jobs.length} 张\`, '批量生成例图');
    } else {
        const st = E.createBatch(jobs, { onUpdate: () => { if (ui.view === 'batch') render(); } });`,
`    if (old?.running) {
        // 正在生成：排到后面
        old.sharePrompt = !!ui.batch.sharePrompt;
        for (const j of jobs) old.jobs.push({ ...j, status: j.skip ? 'skip' : 'wait', error: '', image: '', character: '', prompt: '' });
        toastr.info(\`已排到后面，共 \${old.jobs.length} 张\`, '批量生成例图');
    } else {
        const st = E.createBatch(jobs, { onUpdate: () => { if (ui.view === 'batch') render(); }, sharePrompt: !!ui.batch.sharePrompt });`
    );

    // 9. 设置页与事件分发：彻底移除旧「例图提示词」设置与编辑器，并修复 samplemembers 的 shot 传递
    patch(
`    const tpl = setFold('tpl', '例图提示词', '头像 · 胸像 · 立绘', \`
      <div class="pc-dim small">头像 1:1、胸像 3:4、立绘 9:16，SFW 和 NSFW 各一套。</div>
      <button class="pc-btn pc-mt-s" data-act="edittplid" data-tpl="sfw_head">编辑例图提示词</button>\`);

`,
        ''
    );
    patch('${chat}${nai}${ai}${tpl}${entry}${share}${ban}${data}${about}', '${chat}${nai}${ai}${entry}${share}${ban}${data}${about}');
    patch("            case 'edittpl': await openTemplateEditor(chosenTemplates(el.dataset.scope || 'sample')[0] || 'sfw_bust'); break;\n", '');
    patch("            case 'edittplid': await openTemplateEditor(el.dataset.tpl); break;\n", '');
    patch(
        'ui.batch.rating = ui.sample.rating; ui.batch.shot = ui.sample.shot;',
        "ui.batch.rating = ui.sample.rating; ui.batch.shot = ui.sample.shots.size === 1 ? [...ui.sample.shots][0] : 'all';"
    );

    const edStart = s.indexOf('async function openTemplateEditor(tplId) {');
    const edEnd = s.indexOf('\n// ═════════════════════ 换票抽屉 ═════════════════════', edStart);
    assert(edStart > 0 && edEnd > edStart, '[apply-danbooru-sample] openTemplateEditor bounds not found');
    s = s.slice(0, edStart) + s.slice(edEnd + 1);

    return s;
}
