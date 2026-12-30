import assert from 'node:assert/strict';

const COMIC_CSS = `
.pc-comic-wrap{margin:12px 0;padding:10px;border-radius:12px;background:var(--SmartThemeBlurTintColor,rgba(128,128,128,.12));text-shadow:none!important}
.pc-comic-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;font-size:13px}
.pc-comic-head b{font-weight:600}
.pc-comic-btns{display:flex;gap:6px;flex-wrap:wrap}
.pc-comic-btns button{padding:3px 10px;border-radius:999px;border:1px solid rgba(128,128,128,.35);background:rgba(128,128,128,.12);color:inherit;font-size:12px;cursor:pointer}
.pc-comic-btns button.danger{color:#d9897e;border-color:rgba(217,137,126,.45)}
.pc-comic-pages{display:flex;flex-direction:column;gap:12px;align-items:center}
.pc-comic-page{position:relative;width:fit-content;max-width:100%;border-radius:8px;overflow:hidden;line-height:0;background:#111;box-shadow:0 4px 16px rgba(0,0,0,.22)}
.pc-comic-art{position:relative;display:block;width:fit-content;max-width:100%;line-height:0}
.pc-comic-page img{display:block;max-width:100%;max-height:640px;width:auto;height:auto;object-fit:contain;cursor:pointer}
.pc-comic-bar{display:flex;justify-content:center;gap:6px;flex-wrap:wrap;padding:6px;background:rgba(0,0,0,.62);line-height:1.4}
.pc-comic-bar button{padding:3px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.12);color:#fff;font-size:12px;cursor:pointer}
.pc-comic-fold{display:inline-flex;align-items:center;gap:6px;padding:6px 14px;border-radius:8px;border:0;background:rgba(128,128,128,.16);color:inherit;font-size:13px;cursor:pointer}
.pc-comic-err{padding:8px 12px;border-radius:8px;border:1px solid rgba(220,90,80,.55);background:rgba(220,90,80,.12);font-size:12.5px;line-height:1.6}
.pc-comic-caps{position:absolute!important;inset:0!important;z-index:2;pointer-events:none;container-type:inline-size;margin:0!important;padding:0!important;overflow:hidden}
.pc-cpanel-box{position:absolute!important;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;padding:4px 5px;gap:2px;overflow:hidden;pointer-events:none}
.pc-cp-top{display:flex;flex-direction:column;align-items:flex-start;gap:2px;max-width:100%}
.pc-cp-bot{display:flex;flex-direction:column;align-items:center;gap:3px;width:100%;max-width:100%}
.pc-cb2{position:relative;pointer-events:none;box-sizing:border-box;max-width:94%;padding:2px 7px;color:#1d1612!important;text-shadow:none!important;word-break:break-word;font-weight:500!important}
.pc-cb2.speech{background:rgba(255,255,255,.88);border:1.2px solid rgba(28,24,20,.82);border-radius:10px;box-shadow:0 1px 4px rgba(0,0,0,.22)}
.pc-cb2.thought{background:rgba(255,255,255,.84);border:1.2px dashed rgba(55,50,45,.82);border-radius:12px}
.pc-cb2.narr{background:rgba(24,20,18,.82);color:#faf6ee!important;border:1px solid rgba(255,255,255,.22);border-radius:4px;padding:2px 6px}
.pc-cb2.sfx{background:transparent;border:0;color:#fff!important;font-weight:800!important;text-shadow:-1px -1px 0 #111,1px -1px 0 #111,-1px 1px 0 #111,1px 1px 0 #111!important;padding:0 2px}
.pc-cbook{position:fixed;inset:0;z-index:41000;background:rgba(12,12,16,.95);color:#f4efe4;display:flex;flex-direction:column;text-shadow:none!important}
.pc-cbook-top{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border-bottom:1px solid rgba(255,255,255,.12);font-size:13.5px}
.pc-cbook-top button{padding:5px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.1);color:#fff;font-size:12.5px;cursor:pointer}
.pc-cbook-stage{flex:1;overflow:auto;display:flex;align-items:center;justify-content:center;padding:12px}
.pc-cbook-spread{display:flex;align-items:center;justify-content:center;gap:6px;transform-origin:center center;transition:transform .16s ease}
.pc-cbook-spread .pc-comic-page img{max-height:76vh;max-width:46vw}
.pc-cbook-single{display:flex;align-items:center;justify-content:center;transform-origin:center center;transition:transform .16s ease}
.pc-cbook-foot{display:flex;align-items:center;justify-content:center;gap:12px;padding:10px 14px;border-top:1px solid rgba(255,255,255,.12);flex-wrap:wrap}
.pc-cbook-foot button{padding:6px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.12);color:#fff;font-size:13px;cursor:pointer}
.pc-cbook-foot button:disabled{opacity:.4;cursor:default}
.pc-cbook-toc{max-width:560px;width:100%;max-height:76vh;overflow:auto;display:flex;flex-direction:column;gap:8px}
.pc-cbook-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:rgba(255,255,255,.08)}
.pc-comic-work textarea{min-height:220px}
.pc-comic-work .pc-seg{grid-template-columns:repeat(3,minmax(0,1fr))}
`;

/**
 * 漫画核心版（v1.0.8 全面修复漫画台协议、负面词隔离、参考图隔离、角色资料喂入与实际发送查看）：
 * 1) 顶部导航新增「漫画」页（黑白/彩色、页数、格数、尺寸、对白叠字与字号、独立画风、AI 额外要求、打开漫画书）
 * 2) 每楼按钮栏新增 📖「画成漫画」手动触发按钮（不碰酒馆预设，结果独立存在 msg.extra.zhikuComic）
 * 3) 正文自带 <image>@page…</image> 时直接解析出图；否则提取干净正文 + 本聊天/全局角色完整外貌 + 上楼前情交给 AI 改编漫画台分段协议
 * 4) 彻底绕开主预设 UCP 冲突与氛围/角色参考图串图（noVibe: true, replaceUcp: true），原生拆出 NovelAI 分角色 chars
 * 5) 单页提供三页签「本页分镜 / 分镜规划 / 实际发送」工作台，一眼核对实际发给 NovelAI 的提示词
 */
export function applyComicCore(s) {
    const patch = (a, b) => {
        assert.equal(s.split(a).length, 2, 'applyComicCore anchor mismatch: ' + a.slice(0, 90));
        s = s.replace(a, () => b);
    };

    // ── 0. 让 E.generateFull 支持透传 noVibe 与 replaceUcp（漫画出图必须隔离参考图与全局 UCP 预设）
    patch(
        `async function generateFull({ positive, negative, chars = [], width, height, director }) {\n    return run({ positive, negative, chars, width, height, director });\n}`,
        `async function generateFull({ positive, negative, chars = [], width, height, director, noVibe = false, replaceUcp = false }) {\n    return run({ positive, negative, chars, width, height, director, noVibe, replaceUcp });\n}`
    );

    // ── 1. 顶部导航栏增加「漫画」
    patch(
        `const navs = [['studio', '生图'], ['book', '画师库'], ['vibe', '氛围'], ['cast', '角色'], ['lobby', '共享']];`,
        `const navs = [['studio', '生图'], ['comic', '漫画'], ['book', '画师库'], ['vibe', '氛围'], ['cast', '角色'], ['lobby', '共享']];`
    );
    patch(
        `const VIEWS = { cast: viewCast, chatlib: viewChatLib, charhist: viewChatHist, charedit: viewCharEdit, outfit: viewOutfit, studio: viewStudio,`,
        `const VIEWS = { cast: viewCast, chatlib: viewChatLib, charhist: viewChatHist, charedit: viewCharEdit, outfit: viewOutfit, studio: viewStudio, comic: viewComic,`
    );

    // ── 2. 漫画设置读写 + 漫画页 UI + 核心改编/生图/楼层渲染/工作台/漫画书阅读器
    patch(
        `function viewStudio(d) {`,
`const ctx = () => P.SillyTavern?.getContext?.() || {};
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
        const aliasTxt = Array.isArray(aliases) && aliases.length ? \`（别名：\${aliases.join('、')}）\` : '';
        const tags = [look, outfit].map(x => String(x || '').trim()).filter(Boolean).join(', ');
        const desc = [tags, nl ? \`自然语言外貌：\${nl}\` : ''].filter(Boolean).join('；') || '（未登记外貌，请严格按正文描写）';
        lines.push(\`- \${cleanName}\${aliasTxt}：\${desc}\`);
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
    return lines.join('\\n');
}
function viewComic(d) {
    const co = comicOpts(d);
    const { groups, artists } = comicStyleOptions(d);
    const chat = ctx()?.chat || [];
    const drawnFloors = chat.filter(m => m?.extra?.zhikuComic?.pages?.length).length;
    const tavernWarn = N.settings().naiMode === 'tavern'
        ? '<div class="pc-banwarn pc-mt-s">⚠ 当前为「用酒馆里的 key」，不支持分角色定位（会自动降级合并到主提示词）；推荐改成「填我的 key」或第三方站点以获得最佳漫画台分格效果。</div>'
        : '';
    return \`
    <section class="pc-card pc-pad">
      <div class="pc-row-between"><h2 class="pc-h2" style="margin:0">漫画（核心版）</h2><button class="pc-btn dark" data-act="opencomicbook">📖 翻看本聊天漫画书\${drawnFloors ? \`（\${drawnFloors} 楼）\` : ''}</button></div>
      <div class="pc-dim small pc-mt-s">在聊天任意一楼点右上角 📖「画成漫画」，会先剥离状态栏与思考块、带入本聊天和全局角色完整外貌，按漫画台 @page/@panel/@character 协议逐页分角色出图（若该楼已自带 &lt;image&gt;@page…&lt;/image&gt; 则直接画）；不修改正文，不注入酒馆预设。</div>
      \${tavernWarn}
    </section>
    <section class="pc-card pc-pad pc-mt">
      <b>漫画画面与分镜设置</b>
      <div class="pc-seg pc-mt-s">
        <button class="\${co.monochrome ? 'on' : ''}" data-act="comicopt" data-k="monochrome" data-v="1">黑白网点日漫</button>
        <button class="\${!co.monochrome ? 'on' : ''}" data-act="comicopt" data-k="monochrome" data-v="0">彩色漫画</button>
      </div>
      <div class="pc-grid2 pc-mt-s" style="gap:8px">
        <label class="pc-field"><span>每楼画几页</span><select class="pc-input" data-comicopt="pages">
          \${[['auto', '自动（按剧情长短 1~5 页）'], ['1', '1 页'], ['2', '2 页'], ['3', '3 页'], ['4', '4 页'], ['6', '6 页'], ['8', '8 页']].map(([v, t]) => \`<option value="\${v}" \${co.pages === v ? 'selected' : ''}>\${t}</option>\`).join('')}
        </select></label>
        <label class="pc-field"><span>每页几格</span><select class="pc-input" data-comicopt="panels">
          \${[['1-2', '1–2 格（大格精细）'], ['3-4', '3–4 格（推荐）'], ['5-6', '5–6 格（紧凑）']].map(([v, t]) => \`<option value="\${v}" \${co.panels === v ? 'selected' : ''}>\${t}</option>\`).join('')}
        </select></label>
        <label class="pc-field"><span>页面尺寸（跨页自动横图）</span><select class="pc-input" data-comicopt="size">
          \${[['832x1216', '竖页 832×1216（推荐）'], ['1216x832', '横页 1216×832'], ['1024x1024', '方页 1024×1024']].map(([v, t]) => \`<option value="\${v}" \${co.size === v ? 'selected' : ''}>\${t}</option>\`).join('')}
        </select></label>
        <label class="pc-field"><span>对白显示</span><select class="pc-input" data-comicopt="bubble">
          \${[['overlay', '插件本地叠字（推荐，无乱码）'], ['off', '不要对白（纯画面）']].map(([v, t]) => \`<option value="\${v}" \${co.bubble === v ? 'selected' : ''}>\${t}</option>\`).join('')}
        </select></label>
        <label class="pc-field"><span>叠字字号</span><select class="pc-input" data-comicopt="fontSize">
          \${[['xs', '特小'], ['sm', '小（默认）'], ['md', '中'], ['lg', '大']].map(([v, t]) => \`<option value="\${v}" \${co.fontSize === v ? 'selected' : ''}>\${t}</option>\`).join('')}
        </select></label>
      </div>
      <label class="pc-field pc-mt-s"><span>漫画画风（默认跟正文画师串）</span><select class="pc-input" data-comicopt="styleRef">
        <option value="">跟正文画师串走</option>
        \${groups.length ? \`<optgroup label="画师组">\${groups.map(g => \`<option value="\${esc(g.val)}" \${co.styleRef === g.val ? 'selected' : ''}>\${esc(g.name)}</option>\`).join('')}</optgroup>\` : ''}
        \${artists.length ? \`<optgroup label="单个画师">\${artists.map(a => \`<option value="\${esc(a.val)}" \${co.styleRef === a.val ? 'selected' : ''}>\${esc(a.name)}</option>\`).join('')}</optgroup>\` : ''}
      </select></label>
      <label class="pc-field pc-mt-s"><span>给 AI 的额外改编要求（可空）</span><textarea class="pc-textarea small" data-comicopt="extraReq" placeholder="比如：多用人物面部特写、情感细腻、留白多一点…">\${esc(co.extraReq)}</textarea></label>
    </section>
    <div style="height:24px"></div>\`;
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
    renderFloorComic(mesId, onlyPageIdx != null ? \`准备重画第 \${onlyPageIdx + 1} 页…\` : resumeOnly ? '继续绘制未完成页…' : '改编分镜中…');
    try {
        let store = msg.extra?.zhikuComic;
        const needAdapt = !resumeOnly && (onlyPageIdx == null ? (forceReadapt || !store?.pages?.length) : !store?.pages?.[onlyPageIdx]);
        if (needAdapt) {
            let pages = [];
            const nativeBlocks = !forceReadapt ? extractComicBlocks(msg.mes) : [];
            if (nativeBlocks.length) {
                pages = nativeBlocks
                    .map((b, i) => parseComicSectionPage(b.inner, { plan: b.plan, id: \`pg_\${i + 1}\` }))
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
                    if (prevStory) { before = \`上一楼（\${pm.name || (pm.is_user ? 'User' : 'Char')}）：\${prevStory.slice(-1200)}\`; break; }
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
            renderFloorComic(mesId, \`正在绘制第 \${idx + 1} / \${store.pages.length} 页…\`);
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
                const { url } = await __mod_store.uploadImage(imgData, \`comic_\${mesId}_\${idx}_\${Date.now()}\`);
                pg.url = url;
                pg.error = '';
                pg.monochrome = mono;
                pg.sent = { positive: req.positive, negative: req.negative, chars: req.chars, size: \`\${req.width}×\${req.height}\` };
                drawnNow++;
                await c.saveChat();
                renderFloorComic(mesId);
            } catch (pageErr) {
                pg.error = pageErr?.message || String(pageErr);
                await c.saveChat();
                throw new Error(\`第 \${idx + 1} 页绘制失败（\${pg.error}），已暂停剩余页面并保留已画好的页，点「继续画未完成」即可断点续画\`);
            }
        }
        toastr.success(\`漫画绘制完成（\${drawnNow} 页）\`, '智库 · 漫画', { timeOut: 2500 });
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
    const box = modal(\`<div class="pc-comic-work">
      <h3 class="pc-h3">第 \${pageIdx + 1} / \${store.pages.length} 页</h3>
      <div class="pc-hint">\${pg.sent ? \`上次出图：\${esc(pg.sent.size || '')} · \${pg.sent.chars?.length || 0} 个分角色\` : '这一页还没出过图'}</div>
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
    </div>\`);
    const ta = box.querySelector('[data-cwtext]');
    const say = m => { box.querySelector('[data-cwmsg]').textContent = m; };
    const formatSent = () => {
        if (!pg.sent) return '（还没有发过生图请求，画完一次后即可查看）';
        const charsTxt = (pg.sent.chars || []).map((ch, i) => \`【分角色 \${i + 1}】\${ch.center ? \` (\${ch.center.x},\${ch.center.y})\` : ''}\\n\${ch.prompt}\${ch.uc ? \`\\n不要：\${ch.uc}\` : ''}\`).join('\\n\\n');
        return \`【主正面】\\n\${pg.sent.positive || ''}\\n\\n【负面】\\n\${pg.sent.negative || ''}\${charsTxt ? '\\n\\n' + charsTxt : ''}\`;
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
        if (/^\s*@(?:page|position)\b/i.test(trimmed)) {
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
    const mes = DOC.querySelector(\`#chat .mes[mesid="\${Number(mesId)}"] .mes_text\`);
    const msg = ctx()?.chat?.[mesId];
    if (!mes || !msg) return;
    let host = mes.querySelector('.pc-comic-host');
    const store = msg.extra?.zhikuComic;
    if (!store?.pages?.length && !statusText && !errorText) { host?.remove(); return; }
    if (!host) { host = DOC.createElement('div'); host.className = 'pc-comic-host'; mes.appendChild(host); }
    const co = comicOpts();
    if (errorText && !store?.pages?.length) {
        host.innerHTML = \`<div class="pc-comic-wrap"><div class="pc-comic-err">漫画改编失败：\${esc(errorText)}<div class="pc-comic-btns" style="margin-top:6px"><button type="button" data-cm="retry">再试一次</button><button type="button" data-cm="dismiss">关闭</button></div></div></div>\`;
        host.onclick = ev => {
            const act = ev.target.closest('[data-cm]')?.dataset.cm;
            if (act === 'retry') void adaptFloorToComic(mesId);
            if (act === 'dismiss') host.remove();
        };
        return;
    }
    if (store?.collapsed && !statusText) {
        host.innerHTML = \`<div class="pc-comic-wrap" style="padding:6px 10px"><button type="button" class="pc-comic-fold" data-cm="expand">📖 漫画 · \${store.pages.length} 页（点开）</button></div>\`;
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
    host.innerHTML = \`<div class="pc-comic-wrap">
      <div class="pc-comic-head"><b>📖 漫画\${pages.length ? \` · \${pages.length} 页\` : ''}\${statusText ? \` · \${esc(statusText)}\` : ''}</b>
        <div class="pc-comic-btns">
          \${pendingCount && !comicBusyFloors.has(mesId) ? \`<button type="button" data-cm="resume">▶ 继续画未完成（\${pendingCount}）</button>\` : ''}
          <button type="button" data-cm="book">漫画书</button>
          <button type="button" data-cm="toggletext">\${store?.hideText ? '显示对白' : '隐藏对白'}</button>
          <button type="button" data-cm="readapt" \${comicBusyFloors.has(mesId) ? 'disabled' : ''}>重编这楼</button>
          <button type="button" data-cm="collapse">收起</button>
          <button type="button" class="danger" data-cm="del">删掉漫画</button>
        </div>
      </div>
      \${errorText ? \`<div class="pc-comic-err" style="margin-bottom:8px">\${esc(errorText)}</div>\` : ''}
      <div class="pc-comic-pages">\${pages.map((pg, i) => \`<div class="pc-comic-page" data-cpg="\${i}">
        \${pg.url ? \`<div class="pc-comic-art"><img src="\${esc(pg.url)}" loading="lazy" alt="第 \${i + 1} 页">\${renderComicBubblesHtml(pg, { esc, fontSize: fs, vertical: false, show: showBubble })}</div>\`
            : \`<div style="padding:28px 20px;color:#ccc;font-size:13px;line-height:1.6;text-align:center">第 \${i + 1} 页\${pg.error ? '绘制失败：' + esc(pg.error) : '等待绘制…'}<div style="margin-top:8px"><button type="button" data-cm="redraw" data-pi="\${i}" style="padding:4px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;cursor:pointer;font-size:12px">\${pg.error ? '重试这一页' : '绘制这一页'}</button></div></div>\`}
        <div class="pc-comic-bar" hidden>
          <button type="button" data-cm="redraw" data-pi="\${i}">重画这页</button>
          <button type="button" data-cm="editpg" data-pi="\${i}">分镜 / 实际发送</button>
          \${pg.url ? \`<button type="button" data-cm="zoom" data-pi="\${i}">放大看</button>\` : ''}
        </div>
      </div>\`).join('')}</div>
    </div>\`;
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
                a.download = \`漫画_第\${aItem.fid + 1}楼_P\${aItem.pidx + 1}.png\`;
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
            a.download = \`漫画双页_\${cur + 1}-\${cur + 2}.png\`;
            DOC.body.appendChild(a); a.click(); a.remove();
            toastr.success('双页拼图已开始下载', '智库 · 漫画', { timeOut: 1800 });
        } catch (err) {
            toastr.error(err?.message || '下载失败', '智库 · 漫画');
        }
    };
    const renderPageCard = item => \`<div class="pc-comic-page" style="max-height:80vh"><div class="pc-comic-art"><img src="\${esc(item.pg.url)}" style="max-height:78vh">\${renderComicBubblesHtml(item.pg, { esc, fontSize: fs, vertical: false, show: co.bubble !== 'off' && !hideText })}</div></div>\`;
    const draw = () => {
        items = collect();
        if (cur >= items.length) cur = Math.max(0, items.length - 1);
        if (spreadMode && cur % 2 === 1 && cur > 0) cur--;
        const now = items[cur];
        const next = spreadMode ? items[cur + 1] : null;
        const pageLabel = now && !showToc
            ? (next ? \` · 第 \${cur + 1}–\${cur + 2} / \${items.length} 页（双页）\` : \` · 第 \${now.fid + 1} 楼 P\${now.pidx + 1}（\${cur + 1}/\${items.length}）\`)
            : '';
        el.innerHTML = \`
          <div class="pc-cbook-top">
            <b>📖 漫画书\${pageLabel}</b>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" data-cb="toc">\${showToc ? '回正文' : '目录'}</button>
              \${!showToc && now ? \`<button type="button" data-cb="spread">\${spreadMode ? '单页' : '双页摊开'}</button><button type="button" data-cb="text">\${hideText ? '显对白' : '藏对白'}</button><button type="button" data-cb="dl">\${next ? '下载双页' : '下载'}</button><button type="button" data-cb="zoom">全屏看</button>\` : ''}
              <button type="button" data-cb="close">关闭</button>
            </div>
          </div>
          <div class="pc-cbook-stage">
            \${showToc ? \`<div class="pc-cbook-toc">\${chat.map((m, fid) => {
                if (!m || m.is_system || m.is_user) return '';
                const allPg = m.extra?.zhikuComic?.pages || [];
                const cnt = allPg.filter(p => p.url).length;
                const todo = allPg.length - cnt;
                const snippet = extractComicStory(m.mes || '').slice(0, 38);
                return \`<div class="pc-cbook-row">
                  <div style="min-width:0;flex:1"><b>第 \${fid + 1} 楼 · \${esc(m.name || '')}</b><div style="font-size:12px;opacity:.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">\${esc(snippet)}</div></div>
                  <div style="display:flex;gap:6px">
                    \${cnt ? \`<button type="button" data-cb="jump" data-fid="\${fid}">翻看（\${cnt} 页）</button>\` : ''}
                    \${todo > 0 ? \`<button type="button" data-cb="resumefloor" data-fid="\${fid}">续画（\${todo}）</button>\` : (!cnt ? \`<button type="button" data-cb="drawfloor" data-fid="\${fid}">画成漫画</button>\` : '')}
                  </div>
                </div>\`;
            }).join('') || '<div style="opacity:.7">当前聊天还没有角色回复</div>'}</div>\`
            : now ? (spreadMode && next
                ? \`<div class="pc-cbook-spread" style="transform:scale(\${zoomScale})">\${renderPageCard(now)}\${renderPageCard(next)}</div>\`
                : \`<div class="pc-cbook-single" style="transform:scale(\${zoomScale})">\${renderPageCard(now)}</div>\`)
            : '<div style="opacity:.7">还没有画好的漫画页，点右上角「目录」挑一楼来画吧。</div>'}
          </div>
          \${!showToc && now ? \`<div class="pc-cbook-foot">
            \${items.length > 1 ? \`<button type="button" data-cb="prev" \${cur <= 0 ? 'disabled' : ''}>‹ 上一\${spreadMode ? '摊' : '页'}</button><span>\${next ? \`\${cur + 1}–\${cur + 2}\` : cur + 1} / \${items.length}</span><button type="button" data-cb="next" \${cur + step() >= items.length ? 'disabled' : ''}>下一\${spreadMode ? '摊' : '页'} ›</button>\` : ''}
            <button type="button" data-cb="zout" \${zoomScale <= 0.5 ? 'disabled' : ''}>−</button>
            <button type="button" data-cb="zreset">\${Math.round(zoomScale * 100)}%</button>
            <button type="button" data-cb="zin" \${zoomScale >= 2.5 ? 'disabled' : ''}>＋</button>
          </div>\` : ''}\`;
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

function viewStudio(d) {`
    );

    // ── 3. 漫画页事件与选项保存
    patch(
        `            case 'refreshquota': void refreshQuota(true); break;`,
        `            case 'refreshquota': void refreshQuota(true); break;
            case 'opencomicbook': openComicBook(); break;
            case 'comicopt': {
                const co = d.options.comic ||= {};
                co[el.dataset.k] = el.dataset.k === 'monochrome' ? el.dataset.v === '1' : el.dataset.v;
                commit(); render();
                break;
            }`
    );
    patch(
        `    if (el.dataset.pickwi !== undefined) { d.options.pickWi = el.checked; commit({ silent: true }); return; }`,
        `    if (el.dataset.pickwi !== undefined) { d.options.pickWi = el.checked; commit({ silent: true }); return; }
    if (el.dataset.comicopt) { const co = d.options.comic ||= {}; co[el.dataset.comicopt] = el.value; commit({ silent: true }); return; }`
    );
    patch(
        `    if (el.dataset.charcanonTag !== undefined)`,
        `    if (el.dataset.comicopt) { const co = d.options.comic ||= {}; co[el.dataset.comicopt] = el.value; commit({ silent: true }); return; }
    if (el.dataset.charcanonTag !== undefined)`
    );

    // ── 4. 样式注入 + 楼层 📖「画成漫画」按钮 + 楼层漫画自动渲染 + 导出给入口调用
    patch(
        `    DOC.head.appendChild(style);`,
        `    style.textContent += ${JSON.stringify(COMIC_CSS)};\n    DOC.head.appendChild(style);`
    );
    patch(
        `return { openWindow, closeWindow, openInpaintEditor, openOutfitDesigner, openSwitcher, renderChip, importArtistsFromPresets, exportData, renderStub };`,
        `return { openWindow, closeWindow, openInpaintEditor, openOutfitDesigner, openSwitcher, renderChip, importArtistsFromPresets, exportData, renderStub, adaptFloorToComic, renderFloorComic, openComicBook };`
    );
    patch(
        `    const o = DOC.createElement('div');
    o.className = 'mes_button pc-mes-outfit fa-solid fa-shirt interactable';`,
        `    const cm = DOC.createElement('div');
    cm.className = 'mes_button pc-mes-comic fa-solid fa-book-open interactable';
    cm.title = '智库：把这一楼画成漫画';
    cm.tabIndex = 0;
    box.prepend(cm);
    const o = DOC.createElement('div');
    o.className = 'mes_button pc-mes-outfit fa-solid fa-shirt interactable';`
    );
    patch(
        `        if (mes) { __mod_marker.decorate(targetId); attachMesButton(mes); }`,
        `        if (mes) { __mod_marker.decorate(targetId); attachMesButton(mes); UI.renderFloorComic(targetId); }`
    );
    patch(
        `    DOC.querySelectorAll('#chat .mes').forEach(attachMesButton);`,
        `    DOC.querySelectorAll('#chat .mes').forEach(m => { attachMesButton(m); const mid = Number(m.getAttribute('mesid')); if (Number.isFinite(mid)) UI.renderFloorComic(mid); });`
    );
    patch(
        `function onChatClick(ev) {
    const o = ev.target.closest?.('.pc-mes-outfit');`,
        `function onChatClick(ev) {
    const cm = ev.target.closest?.('.pc-mes-comic');
    if (cm) {
        ev.stopPropagation();
        const id = Number(cm.closest('.mes')?.getAttribute('mesid'));
        if (Number.isFinite(id)) void UI.adaptFloorToComic(id);
        return;
    }
    const o = ev.target.closest?.('.pc-mes-outfit');`
    );
    patch(
        `DOC.querySelectorAll('.pc-mes-gen, .pc-mes-outfit').forEach(n => n.remove());`,
        `DOC.querySelectorAll('.pc-mes-gen, .pc-mes-outfit, .pc-mes-comic, .pc-comic-host').forEach(n => n.remove()); DOC.getElementById('pc-cbook')?.remove();`
    );

    return s;
}
