import assert from 'node:assert/strict';

const THEME_AND_WEIGHT_CSS = `
/* ── NAI 4.5 角色权重控件 ── */
.pc-rw-box{margin-top:10px;padding:10px 12px;border-radius:12px;border:1px solid var(--pc-dash);background:var(--pc-paper-2)}
.pc-rw-row{display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap}
.pc-rw-row input[type="range"]{flex:1;min-width:140px;accent-color:var(--pc-gold);cursor:pointer}
.pc-rw-num{width:72px!important;padding:4px 8px!important;text-align:center;font-family:var(--pc-font-label);font-size:13px!important;border-radius:8px;border:1px solid var(--pc-dash);background:var(--pc-paper);color:var(--pc-ink)}
.pc-set-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px}
.pc-set-head .pc-pagetitle{margin:0}

/* ── 外观主题色块选项 ── */
.pc-theme-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:8px;margin-top:6px}
.pc-theme-btn{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:12px;border:1.5px solid var(--pc-dash);background:var(--pc-paper);color:var(--pc-ink);font-size:13px;cursor:pointer;text-align:left;transition:border-color .15s,background-color .15s}
.pc-theme-btn.on{border-color:var(--pc-gold);background:var(--pc-paper-2);font-weight:600}
.pc-theme-dot{width:16px;height:16px;flex:none;border-radius:50%;border:1px solid rgba(128,128,128,.45)}

/* ── Claude 暖纸白日主题（复刻上游 0.9.59 day.css） ── */
html.pc-day-claude:not(.pc-night) :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){
  color-scheme:light;
  --pc-mist:#f1efe8!important;
  --pc-paper:#faf9f5!important;
  --pc-paper-2:#ebe8df!important;
  --pc-paper-user:#e6e2d8!important;
  --pc-ink:#332f2a!important;
  --pc-ink-soft:#635d54!important;
  --pc-gold:#a84c32!important;
  --pc-wax:#a84c32!important;
  --pc-dash:#d4cfc3!important;
  --pc-danger:#982f25!important;
  accent-color:#a84c32;
}
html.pc-day-claude:not(.pc-night) #pc-root{background-color:#f1efe8!important;background-image:radial-gradient(rgba(51,47,42,.08) 1px,transparent 1px)!important}
html.pc-day-claude:not(.pc-night) #pc-root :is(.pc-btn.dark,.pc-switch input:checked+span,.pc-pill.on,.pc-seg button.on,.pc-use.on),
html.pc-day-claude:not(.pc-night) :is(.pc-modal-backdrop,.pc-sheet-backdrop) .pc-btn.dark{
  background:#a84c32!important;color:#faf9f5!important;border-color:transparent!important;
}
html.pc-day-claude:not(.pc-night) #pc-root .pc-nav-ind{background:#a84c32!important}
html.pc-day-claude:not(.pc-night) #pc-root .pc-nav .pc-pill.on{background:transparent!important;color:#faf9f5!important;border-color:#a84c32!important}

/* ── 夜间主题：Claude 深色 / Nature 暗绿 / 曜石极简 ── */
html.pc-night :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){
  color-scheme:dark;
  --pc-shadow:0 4px 12px rgba(0,0,0,.42);
}
html.pc-night.pc-nt-claude :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){
  --pc-mist:#141413!important;--pc-paper:#1a1918!important;--pc-paper-2:#262624!important;--pc-paper-user:#1f1e1d!important;
  --pc-ink:#faf9f5!important;--pc-ink-soft:#b0aea5!important;--pc-gold:#d97757!important;--pc-wax:#d97757!important;
  --pc-dash:#3d3d3a!important;--pc-danger:#efa099!important;--pc-strong-bg:#d97757;--pc-strong-fg:#141413;
}
html.pc-night.pc-nt-nature :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){
  --pc-mist:#191f1e!important;--pc-paper:#232b29!important;--pc-paper-2:#323e39!important;--pc-paper-user:#2c3632!important;
  --pc-ink:#edf1e8!important;--pc-ink-soft:#becbbd!important;--pc-gold:#b1d2b2!important;--pc-wax:#b1d2b2!important;
  --pc-dash:rgba(237,241,232,.22)!important;--pc-danger:#efa099!important;--pc-strong-bg:#b1d2b2;--pc-strong-fg:#17291c;
}
html.pc-night.pc-nt-mono :is(#pc-root,.pc-sheet-backdrop,.pc-modal-backdrop,.pc-image-dialog.pc-c-panel,#pc-stub,#pc-chip){
  --pc-mist:#141518!important;--pc-paper:#1d1f24!important;--pc-paper-2:#282b32!important;--pc-paper-user:#23262c!important;
  --pc-ink:#f0f1f4!important;--pc-ink-soft:#a6acb8!important;--pc-gold:#d4a359!important;--pc-wax:#d4a359!important;
  --pc-dash:rgba(240,241,244,.22)!important;--pc-danger:#f09a93!important;--pc-strong-bg:#f0f1f4;--pc-strong-fg:#141518;
}
html.pc-night #pc-root{background-color:var(--pc-mist)!important;background-image:radial-gradient(rgba(255,255,255,.04) 1px,transparent 1px)!important}
html.pc-night #pc-root :is(.pc-card,.pc-fold,.pc-sheet,.pc-modal,.pc-ticket,.pc-who,.pc-outbox,.pc-odres){background:var(--pc-paper)!important;color:var(--pc-ink)!important;border-color:var(--pc-dash)!important}
html.pc-night #pc-root :is(.pc-input,.pc-textarea,select.pc-input,.pc-quote,.pc-mini-select){background:var(--pc-paper-2)!important;color:var(--pc-ink)!important;border-color:var(--pc-dash)!important}
html.pc-night #pc-root :is(.pc-btn,.pc-pill,.pc-round,.pc-icon-btn,.pc-seg button,.pc-sp-shots button,.pc-gal-add){background:var(--pc-paper-2)!important;color:var(--pc-ink)!important;border-color:var(--pc-dash)!important}
html.pc-night #pc-root :is(.pc-btn.dark,.pc-pill.on,.pc-seg button.on,.pc-sp-shots button.on,.pc-use.on,.pc-switch input:checked+span),
html.pc-night :is(.pc-modal-backdrop,.pc-sheet-backdrop) .pc-btn.dark{
  background:var(--pc-strong-bg,var(--pc-gold))!important;color:var(--pc-strong-fg,#141413)!important;border-color:transparent!important;
}
html.pc-night #pc-root .pc-nav-ind{background:var(--pc-strong-bg,var(--pc-gold))!important}
html.pc-night #pc-root .pc-nav .pc-pill.on{background:transparent!important;color:var(--pc-strong-fg,#141413)!important;border-color:var(--pc-strong-bg,var(--pc-gold))!important}
html.pc-night #pc-root .pc-switch input:not(:checked)+span{background:#3d3d3a!important}
html.pc-night #pc-root .pc-switch input:checked+span::after{background:var(--pc-strong-fg,#141413)!important}
html.pc-night #pc-stub,html.pc-night #pc-chip{background:var(--pc-paper)!important;color:var(--pc-ink)!important;border-color:var(--pc-dash)!important}
html.pc-night #pc-root .pc-pagetitle{color:var(--pc-ink)!important;text-shadow:none!important}
html.pc-night #pc-root .pc-dim,html.pc-night #pc-root .pc-hint,html.pc-night #pc-root small{color:var(--pc-ink-soft)!important}
`;

/**
 * v1.0.9 升级补丁：
 * 1) 插件内一键检查并更新（复用酒馆 /api/extensions/update，挂在设置页顶栏与「关于」名片）
 * 2) NAI 4.5 正文聊天角色权重滑条 + 两位小数直输（作用于 JSON 标记查库与聊天生图角色词）
 * 3) 日/夜外观主题配色（跟随酒馆自动深浅 + 经典纸页 / Claude 暖纸 + Claude 深色 / Nature 暗绿 / 曜石极简）
 */
export function applyV109Upgrades(src) {
    let s = src;
    function patch(a, b) {
        const count = s.split(a).length - 1;
        assert.equal(count, 1, `[apply-v109-upgrades] anchor match count=${count}: ${a.slice(0, 90)}`);
        s = s.replace(a, () => b);
    }

    // 1. 接收 index.js 传入的 updateZhiku 回调
    patch(
        'const __mod_ui = (() => {',
        'let pcManualUpdate = null;\nconst __mod_ui = (() => {'
    );
    patch(
        'start: () => __mod_script_entry.start(),',
        'start: update => { pcManualUpdate = typeof update === \'function\' ? update : null; return __mod_script_entry.start(); },'
    );

    // 2. NAI 4.5 正文角色权重缩放接入 __mod_chars（buildChatPrompt & markerPlanFor）
    patch(
`function buildChatPrompt(scene, picks) {
    const d = getData();
    const artist = d.active ? M.ticketString(d, d.active) : '';`,
`function chatRoleScale(options = getData().options) {
    return parseChatRoleScale(options?.chatRoleWeight);
}
function applyNai45RoleWeight(tags) {
    const scale = chatRoleScale();
    if (scale === 1 || !tags || !isNai45CharWeightModel(N.settings())) return tags;
    return scaleCharacterTags(tags, scale, M.tokenize);
}
function buildChatPrompt(scene, picks) {
    const d = getData();
    const artist = d.active ? M.ticketString(d, d.active) : '';`
    );
    patch(
        'const flat = M.mergeTags(base, ...picks.map(p => [fixedTags(p.char), p.tags].filter(Boolean).join(\', \')));',
        'const flat = M.mergeTags(base, ...picks.map(p => [applyNai45RoleWeight(fixedTags(p.char)), p.tags].filter(Boolean).join(\', \')));'
    );
    patch(
        'chars: picks.map(p => ({ prompt: soloize([fixedTags(p.char), p.tags].filter(Boolean).join(\', \')), uc: p.char.negative || \'\', center: { x: snap(p.x), y: snap(p.y) } })),',
        'chars: picks.map(p => ({ prompt: soloize([applyNai45RoleWeight(fixedTags(p.char)), p.tags].filter(Boolean).join(\', \')), uc: p.char.negative || \'\', center: { x: snap(p.x), y: snap(p.y) } })),',
    );
    patch(
`        return {
            tags: fixedTagsOf(found),
            appearanceTags: typeof canonLookTags === 'function' ? canonLookTags(found, tagText(found.appearance)) : tagText(found.appearance),
            outfitTags: found.outfitMode === 'fixed' ? tagText(currentOutfitOf(found)?.tags) : '',
            nl: String(found.nl || '').trim(),
            uc: String(found.negative || '').trim(),
            nsfwBody: String(found.nsfwBody || '').trim(),
            charRef: String(found.charRef || ''),
        };`,
`        const rawApp = typeof canonLookTags === 'function' ? canonLookTags(found, tagText(found.appearance)) : tagText(found.appearance);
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
        };`
    );
    patch(
        'fixedTags, canSplit, buildChatPrompt,',
        'fixedTags, canSplit, chatRoleScale, buildChatPrompt,'
    );

    // 3. 注入外观配色与权重控件 CSS
    patch(
        `    DOC.head.appendChild(style);`,
        `    style.textContent += ${JSON.stringify(THEME_AND_WEIGHT_CSS)};\n    DOC.head.appendChild(style);`
    );

    // 4. 设置页 UI：顶栏「检查并更新」+ 文生图标记「NAI 4.5 角色权重」+ 「外观配色」折叠卡 + 「关于」一键更新
    patch(
        `      <label class="pc-field"><span>标记生图额外负面词</span><input data-optstr="chatNegative" value="\${esc(d.options.chatNegative || '')}"></label>\`);`,
        `      <label class="pc-field"><span>标记生图额外负面词</span><input data-optstr="chatNegative" value="\${esc(d.options.chatNegative || '')}"></label>
      <div class="pc-rw-box">
        <div class="pc-row-between"><b>正文角色权重（NAI 4.5）</b><span class="pc-dim small" data-rw-val>\${formatChatRoleScale(d.options.chatRoleWeight)} ×</span></div>
        <div class="pc-rw-row">
          <input type="range" min="0.5" max="2" step="0.05" value="\${parseChatRoleScale(d.options.chatRoleWeight)}" data-rw-range aria-label="正文角色权重滑条">
          <input type="number" class="pc-rw-num" min="0.5" max="2" step="0.05" value="\${formatChatRoleScale(d.options.chatRoleWeight)}" data-rw-num aria-label="正文角色权重数值">
          <button type="button" class="pc-pill dashed tiny" data-act="rwreset">重置 1.0</button>
        </div>
        <div class="pc-dim small" style="margin-top:4px">仅对 NAI 4.5（非酒馆通道）生效；自动缩放角色库外貌与固定衣服权重（跳过 1girl/1boy/solo 等人数词），支持 0.50～2.00 两位小数直输。</div>
      </div>\`);`
    );

    patch(
`    const entry = setFold('entry', '入口', ['魔棒', d.options.showStub ? '小票根' : '', d.options.showChip ? '输入框上方' : ''].filter(Boolean).join(' · '), \`
      \${sw('showStub', '界面上显示小票根', '点一下切换画师串，长按打开画师库，可以上下拖动')}
      \${sw('showChip', '聊天输入框上方显示当前画师串')}
      <div class="pc-hint">魔棒菜单里一直有「画师库」。</div>\`);`,
`    const entry = setFold('entry', '入口', ['魔棒', d.options.showStub ? '小票根' : '', d.options.showChip ? '输入框上方' : ''].filter(Boolean).join(' · '), \`
      \${sw('showStub', '界面上显示小票根', '点一下切换画师串，长按打开画师库，可以上下拖动')}
      \${sw('showChip', '聊天输入框上方显示当前画师串')}
      <div class="pc-hint">魔棒菜单里一直有「画师库」。</div>\`);

    const thState = resolveThemeClasses(d.options, false);
    const modeNames = { auto: '跟随酒馆', day: '始终浅色', night: '始终深色' };
    const theme = setFold('theme', '外观配色', \`\${modeNames[thState.mode]} · \${ZHIKU_DAY_THEMES[thState.dayTheme].name} / \${ZHIKU_NIGHT_THEMES[thState.nightTheme].name}\`, \`
      <div class="pc-label" style="margin-top:0">明暗模式</div>
      <div class="pc-seg three">\${[['auto', '跟随酒馆'], ['day', '始终浅色'], ['night', '始终深色']].map(([k, t]) => \`<button type="button" class="\${thState.mode === k ? 'on' : ''}" data-act="setnightmode" data-v="\${k}">\${t}</button>\`).join('')}</div>
      <div class="pc-label">浅色配色</div>
      <div class="pc-theme-grid">\${Object.values(ZHIKU_DAY_THEMES).map(t => \`<button type="button" class="pc-theme-btn \${thState.dayTheme === t.id ? 'on' : ''}" data-act="setdaytheme" data-v="\${t.id}"><span class="pc-theme-dot" style="background:\${t.swatchBg};box-shadow:inset 0 0 0 4px \${t.swatchAccent}"></span><span>\${esc(t.name)}</span></button>\`).join('')}</div>
      <div class="pc-label">深色配色</div>
      <div class="pc-theme-grid">\${Object.values(ZHIKU_NIGHT_THEMES).map(t => \`<button type="button" class="pc-theme-btn \${thState.nightTheme === t.id ? 'on' : ''}" data-act="setnighttheme" data-v="\${t.id}"><span class="pc-theme-dot" style="background:\${t.paper};box-shadow:inset 0 0 0 4px \${t.gold}"></span><span>\${esc(t.name)}</span></button>\`).join('')}</div>
      <div class="pc-hint">切换立即生效；选「跟随酒馆」时会自动检测当前酒馆主题明暗并实时同步。</div>\`);`
    );

    patch(
        `<div class="pc-actions wrap"><a class="pc-btn dark" href="https://github.com/x007006wjm/zhiku-charlib" target="_blank" rel="noopener">仓库 / 更新</a><a class="pc-btn" href="https://github.com/damoshen123/st-chatu8" target="_blank" rel="noopener">智绘姬原仓库</a></div>`,
        `<div class="pc-actions wrap"><button type="button" class="pc-btn dark" data-act="updatezhiku" \${ui.updating ? 'disabled' : ''}>\${ui.updating ? '正在检查更新…' : '一键检查更新'}</button><a class="pc-btn" href="https://github.com/x007006wjm/zhiku-charlib" target="_blank" rel="noopener">GitHub 仓库</a><a class="pc-btn" href="https://github.com/damoshen123/st-chatu8" target="_blank" rel="noopener">智绘姬原仓库</a></div>`
    );

    patch(
        `return \`<h2 class="pc-pagetitle">设置</h2>`,
        `return \`<div class="pc-set-head"><h2 class="pc-pagetitle">设置</h2><button type="button" class="pc-pill dashed tiny" data-act="updatezhiku" \${ui.updating ? 'disabled' : ''}>\${ui.updating ? '更新中…' : '↻ 更新智库 · v' + esc(globalThis.__PC_VERSION || '')}</button></div>`
    );

    patch(
        '${chat}${nai}${ai}${entry}${share}${ban}${data}${about}',
        '${chat}${nai}${ai}${theme}${entry}${share}${ban}${data}${about}'
    );

    // 5. 事件处理：一键更新 / 重置角色权重 / 切换外观主题 / 角色权重滑条与小数直输
    patch(
        `            case 'opencomicbook': openComicBook(); break;`,
        `            case 'opencomicbook': openComicBook(); break;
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
                    const ver = typeof res === 'object' && res?.version ? \`（v\${res.version}）\` : '';
                    if (updated) {
                        toastr.success(\`智库已更新\${ver}，刷新页面后生效\`, '智库', { timeOut: 5000 });
                        if (await confirmBox(\`智库已更新到最新版\${ver}，现在刷新酒馆页面生效吗？\`, { ok: '立即刷新', cancel: '稍后再刷' })) {
                            P.location?.reload?.();
                        }
                    } else {
                        toastr.info(\`当前已是最新版本（v\${globalThis.__PC_VERSION || ''}）\`, '智库', { timeOut: 2500 });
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
            case 'setnighttheme': { d.options.nightTheme = el.dataset.v; commit({ immediate: true }); render(); break; }`
    );

    patch(
        `    if (el.dataset.optstr) { d.options[el.dataset.optstr] = el.value.trim();`,
        `    if (el.dataset.rwRange !== undefined || el.dataset.rwNum !== undefined) {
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
    if (el.dataset.optstr) { d.options[el.dataset.optstr] = el.value.trim();`
    );

    // 6. 自动应用日/夜主题类并监听酒馆宿主暗色变化
    patch(
        `    E.applyBindingOnChatChange();`,
        `    E.applyBindingOnChatChange();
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
    }`
    );

    return s;
}
