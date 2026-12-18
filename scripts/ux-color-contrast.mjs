#!/usr/bin/env node
/** Contrast regression for semantic foreground tokens on light and dark UI surfaces. */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const block = (pattern, label) => {
  const match = css.match(pattern);
  assert.ok(match, `CSS token block not found: ${label}`);
  return match[1];
};
const light = block(/:root\s*\{([\s\S]*?)\n  \}/, ':root');
const dark = block(/\.dark\s*\{([\s\S]*?)\n  \}/, '.dark');
const hslToken = (source, name) => {
  const re = new RegExp(`--${name}:\\s*(\\d+)\\s+(\\d+)%\\s+(\\d+)%`);
  const m = source.match(re);
  assert.ok(m, `Missing --${name}`);
  const [h, s, l] = m.slice(1).map(Number);
  const [r, g, b] = hslToRgb(h, s, l);
  return [r, g, b];
};
function hslToRgb(h, s, l) {
  h /= 360; s /= 100; l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const color = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(color * 255);
  };
  return [f(0), f(8), f(4)];
}
function luminance(rgb) {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

const semantic = ['primary', 'success', 'info', 'destructive', 'warning'];
const surfaces = {
  light: [hslToken(light, 'background'), hslToken(light, 'card')],
  dark: [hslToken(dark, 'background'), hslToken(dark, 'card')],
};
const blocks = { light, dark };
const minimum = 4.5;
const results = [];
for (const mode of ['light', 'dark']) {
  for (const token of semantic) {
    const foreground = hslToken(blocks[mode], `${token}-text`);
    for (const [index, background] of surfaces[mode].entries()) {
      const ratio = contrast(foreground, background);
      results.push({ mode, token, surface: index === 0 ? 'background' : 'card', ratio: Number(ratio.toFixed(2)) });
      assert.ok(ratio >= minimum, `${mode} ${token}-text on ${index === 0 ? 'background' : 'card'}: ${ratio.toFixed(2)}:1 < ${minimum}:1`);
    }
  }
}
console.log(`UX contrast tokens: ${results.length} combinations pass >= ${minimum}:1`);
for (const item of results) console.log(`${item.mode.padEnd(5)} ${item.token.padEnd(12)} ${item.surface.padEnd(10)} ${item.ratio}:1`);
