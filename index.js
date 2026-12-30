// 智库 UI extension. Runtime is bundled locally; Tavern Helper is not required.
let runtime = null;
let pending = null;
let enabled = true;
let bootTimer = null;
const ctx = globalThis.SillyTavern?.getContext?.();

function checkHost() {
    const c = globalThis.SillyTavern?.getContext?.();
    const missing = [];
    if (!c) missing.push('SillyTavern.getContext');
    for (const key of ['getRequestHeaders', 'saveSettingsDebounced']) if (typeof c?.[key] !== 'function') missing.push(key);
    if (!c?.extensionSettings) missing.push('extensionSettings');
    if (!c?.eventSource?.on || !c?.eventSource?.removeListener || !c?.eventTypes?.APP_READY) missing.push('eventSource / APP_READY');
    if (missing.length) throw new Error('酒馆缺少接口：' + missing.join(', '));
    return c;
}

// 识别当前加载的扩展目录名（即便用户重命名安装目录也准确），调用酒馆原生接口拉取最新代码并比对版本号
async function updateZhiku() {
    const url = new URL(import.meta.url);
    const match = url.pathname.match(/\/scripts\/extensions\/third-party\/([^/]+)\/index\.js$/);
    const extensionName = match && decodeURIComponent(match[1]);
    if (!extensionName || /[/\\]/.test(extensionName) || url.origin !== location.origin) {
        throw new Error('未识别安装目录，请在酒馆「扩展 → 管理扩展」中更新。');
    }
    const { extensionTypes } = await import('../../../extensions.js');
    const type = extensionTypes?.['third-party/' + extensionName];
    if (!['local', 'global'].includes(type)) {
        throw new Error('未识别安装范围，请在酒馆「扩展 → 管理扩展」中更新。');
    }
    const response = await fetch('/api/extensions/update', {
        method: 'POST',
        headers: checkHost().getRequestHeaders(),
        signal: AbortSignal.timeout(60000),
        body: JSON.stringify({ extensionName, global: type === 'global' }),
    });
    if (!response.ok) {
        if (response.status === 403) throw new Error('没有更新权限，请联系酒馆管理员。');
        if (response.status === 404) throw new Error('未找到扩展目录，请检查酒馆安装。');
        throw new Error('更新失败，请检查网络/代理和 Git 安装；手动解压安装的版本需手动覆盖更新。');
    }
    const data = await response.json();
    if (typeof data.isUpToDate !== 'boolean') throw new Error('酒馆没有返回更新结果。');
    let nextVersion = '';
    try {
        const manifest = await fetch(new URL('manifest.json', url), { cache: 'no-store', signal: AbortSignal.timeout(30000) });
        if (manifest.ok) {
            const j = await manifest.json();
            nextVersion = String(j?.version || '');
        }
    } catch { /* 版本号拉不到也按 isUpToDate 判断 */ }
    const updated = !data.isUpToDate || (!!nextVersion && !!globalThis.__PC_VERSION && nextVersion !== globalThis.__PC_VERSION);
    return { updated, version: nextVersion || String(globalThis.__PC_VERSION || '') };
}

async function startExtension() {
    if (!enabled || runtime) return;
    if (pending) return pending;
    pending = (async () => {
        checkHost();
        const { createRuntime } = await import('./runtime.js?v=1.0.10');
        if (!enabled) return;
        const candidate = createRuntime();
        try {
            await candidate.start(updateZhiku);
            if (!enabled) await candidate.stop();
            else runtime = candidate;
        } catch (error) { await candidate.stop(); throw error; }
    })();
    try { await pending; }
    catch (error) { console.error('[智库扩展]', error); globalThis.toastr?.error(error.message, '智库启动失败'); }
    finally { pending = null; }
}

function scheduleStart() {
    clearTimeout(bootTimer);
    bootTimer = setTimeout(() => { bootTimer = null; void startExtension(); }, 0);
}

export function onEnable() { enabled = true; scheduleStart(); }
export async function onDisable() {
    enabled = false;
    clearTimeout(bootTimer);
    ctx?.eventSource?.removeListener(ctx.eventTypes.APP_READY, scheduleStart);
    await pending?.catch(() => {});
    const active = runtime;
    runtime = null;
    if (active) await active.stop();
}
export async function onDelete() { await onDisable(); }

if (ctx?.eventSource && ctx?.eventTypes?.APP_READY) {
    ctx.eventSource.on(ctx.eventTypes.APP_READY, scheduleStart);
} else {
    globalThis.toastr?.error('当前酒馆缺少扩展启动接口，请升级 SillyTavern。', '智库');
}
window.addEventListener('pagehide', () => { void onDisable(); }, { once: true });
