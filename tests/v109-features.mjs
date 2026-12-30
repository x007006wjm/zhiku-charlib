import assert from 'node:assert/strict';
import {
    ZHIKU_DAY_THEMES,
    ZHIKU_NIGHT_THEMES,
    formatChatRoleScale,
    isNai45CharWeightModel,
    parseChatRoleScale,
    resolveThemeClasses,
    scaleCharacterTags,
} from '../src/v109-features.js';

// 1) NAI 4.5 聊天角色权重解析与边界夹紧（支持两位小数直输）
assert.equal(parseChatRoleScale(undefined), 1);
assert.equal(parseChatRoleScale(''), 1);
assert.equal(parseChatRoleScale('abc'), 1);
assert.equal(parseChatRoleScale('1.15'), 1.15);
assert.equal(parseChatRoleScale('0.856'), 0.86);
assert.equal(parseChatRoleScale('0.2'), 0.5);
assert.equal(parseChatRoleScale('3.5'), 2);
assert.equal(formatChatRoleScale(1), '1.0');
assert.equal(formatChatRoleScale(1.15), '1.15');

// 2) 仅对 NAI 4.5 且非酒馆通道生效
assert.equal(isNai45CharWeightModel({ novelaimode: 'nai-diffusion-4-5-full', naiMode: 'key' }), true);
assert.equal(isNai45CharWeightModel({ novelaimode: 'nai-diffusion-4-5-curated', naiMode: 'site' }), true);
assert.equal(isNai45CharWeightModel({ novelaimode: 'nai-diffusion-4-5-full', naiMode: 'tavern' }), false);
assert.equal(isNai45CharWeightModel({ novelaimode: 'nai-diffusion-5-full', naiMode: 'key' }), false);
assert.equal(isNai45CharWeightModel({ novelaimode: 'nai-diffusion-3', naiMode: 'key' }), false);

// 3) 角色词倍率缩放（跳过人数/性别词，已有权重相乘，数字结尾补尾空格，1.0 原样）
assert.equal(scaleCharacterTags('1girl, solo, long hair, blue eyes', 1), '1girl, solo, long hair, blue eyes');
assert.equal(
    scaleCharacterTags('1girl, solo, blonde hair, 1.2::cat ears::, model 2024', 1.15),
    '1girl, solo, 1.15::blonde hair::, 1.38::cat ears::, 1.15::model 2024 ::',
);
assert.equal(
    scaleCharacterTags('boy, short hair, glasses', 0.8),
    'boy, 0.8::short hair::, 0.8::glasses::',
);

// 4) 主题配色解析：auto 跟随宿主 / day / night + 回退默认
assert.ok(ZHIKU_DAY_THEMES.claude && ZHIKU_DAY_THEMES.paper);
assert.ok(ZHIKU_NIGHT_THEMES.claude && ZHIKU_NIGHT_THEMES.nature && ZHIKU_NIGHT_THEMES.mono);
assert.deepEqual(resolveThemeClasses({ nightMode: 'auto', dayTheme: 'claude', nightTheme: 'nature' }, true), {
    mode: 'auto', dark: true, nightTheme: 'nature', dayTheme: 'claude',
});
assert.deepEqual(resolveThemeClasses({ nightMode: 'auto', dayTheme: 'claude', nightTheme: 'nature' }, false), {
    mode: 'auto', dark: false, nightTheme: 'nature', dayTheme: 'claude',
});
assert.deepEqual(resolveThemeClasses({ nightMode: 'day', dayTheme: 'claude' }, true), {
    mode: 'day', dark: false, nightTheme: 'claude', dayTheme: 'claude',
});
assert.deepEqual(resolveThemeClasses({ nightMode: 'night', nightTheme: 'unknown' }, false), {
    mode: 'night', dark: true, nightTheme: 'claude', dayTheme: 'paper',
});

console.log('v109-features tests passed');
