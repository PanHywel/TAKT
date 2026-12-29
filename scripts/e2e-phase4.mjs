import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.env.TAKT_BASE_URL ?? 'http://127.0.0.1:4173';
const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SCREENSHOT_DIR = 'screenshots';
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ['--no-sandbox'],
});

const pageErrors = [];
const consoleErrors = [];

function attachErrorLogging(page, label) {
  page.on('pageerror', (error) => pageErrors.push(`${label}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(`${label}: ${message.text()}`);
    }
  });
}

async function waitForText(page, text, timeout = 10_000) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout });
}

async function longPress(page, locator, holdMs = 900) {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('longPress target has no bounding box');
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  await page.mouse.up();
}

try {
  // ---------- 手机流程 ----------
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await mobileContext.newPage();
  attachErrorLogging(page, 'mobile');

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await waitForText(page, 'CONTROL YOUR RHYTHM.');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/home-mobile.png` });

  // PWA Service Worker 注册
  const swInfo = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) {
      return { supported: false };
    }
    const registration = await navigator.serviceWorker.ready;
    return {
      supported: true,
      active: Boolean(registration.active),
      scope: registration.scope,
    };
  });
  assert.equal(swInfo.supported, true, 'Service Worker 应受支持');
  assert.equal(swInfo.active, true, 'Service Worker 应成功激活');

  // 校验 Manifest 与离线启动
  const manifestOk = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) {
      return false;
    }
    const res = await fetch(link.href);
    const json = await res.json();
    return json.name && json.short_name === 'TAKT' && json.display === 'standalone';
  });
  assert.equal(Boolean(manifestOk), true, 'Manifest 应可读取且包含 TAKT 信息');

  await page.reload({ waitUntil: 'networkidle' });
  const swControlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
  assert.equal(swControlled, true, '页面应受 Service Worker 控制');
  await mobileContext.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForText(page, 'CONTROL YOUR RHYTHM.');
  await mobileContext.setOffline(false);
  await page.reload({ waitUntil: 'networkidle' });

  // Quick Setup: HIIT -> 保存计划
  await page.getByRole('button', { name: /HIIT/ }).click();
  await page.waitForURL('**/quick/hiit');
  await page.getByLabel('训练名称').fill('E2E 流程');
  await page.getByLabel('轮数', { exact: true }).fill('1');
  await page.getByLabel('运动时长', { exact: true }).fill('2');
  await page.getByLabel('休息时长', { exact: true }).fill('1');
  await page.getByLabel('准备时间', { exact: true }).fill('0');
  await waitForText(page, '共 2 个时间轴片段');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/quick-setup-mobile.png` });
  await page.getByRole('button', { name: '保存为训练计划' }).click();
  await page.waitForURL(`${BASE}/`);
  await waitForText(page, 'E2E 流程');

  // 从已保存计划开始
  const planCard = page.locator('.plan-card', { hasText: 'E2E 流程' });
  await planCard.getByRole('button', { name: /开始/ }).click();
  await page.waitForURL('**/player');
  await page.getByTestId('player-timer').waitFor();
  await page.screenshot({ path: `${SCREENSHOT_DIR}/player-mobile.png` });

  // 暂停 / 继续
  await page.getByRole('button', { name: '暂停训练' }).click();
  await waitForText(page, '已暂停');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/player-paused-mobile.png` });
  await page.getByRole('button', { name: '继续训练' }).click();
  await page.getByRole('button', { name: '暂停训练' }).waitFor();

  // 调整时间（+15s 再 -15s）
  const adjustUp = page.getByRole('button', { name: '增加 15 秒' });
  const adjustDown = page.getByRole('button', { name: '减少 15 秒' });
  if (await adjustUp.count()) {
    await adjustUp.click();
    await adjustDown.click();
  }

  // 跳过 -> 回退 -> 自动完成
  await page.getByRole('button', { name: '跳过' }).click();
  await waitForText(page, '休息');
  await page.getByRole('button', { name: '上一阶段' }).click();
  await page.waitForURL('**/summary', { timeout: 12_000 });
  await waitForText(page, '训练完成');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/summary-mobile.png` });

  // 再次训练
  await page.getByRole('button', { name: '再次训练' }).click();
  await page.waitForURL('**/player');
  await page.getByTestId('player-timer').waitFor();

  // 长按暂停键结束训练
  await longPress(page, page.getByRole('button', { name: '暂停训练' }));
  await page.waitForURL('**/summary');
  await waitForText(page, '提前结束');
  await page.getByRole('button', { name: '返回首页' }).click();
  await page.waitForURL(`${BASE}/`);

  // History：列表、日期筛选、详情
  await page.getByRole('button', { name: /全部历史/ }).click();
  await page.waitForURL((url) => url.pathname === '/history');
  await waitForText(page, 'E2E 流程');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/history-mobile.png` });
  const historyCard = page.locator('.history-card', { hasText: 'E2E 流程' }).first();
  await historyCard.getByRole('button', { name: '详情' }).click();
  await page.waitForURL((url) => url.pathname.startsWith('/history/'));
  await waitForText(page, '有效训练时间');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/history-detail-mobile.png` });
  await page.getByRole('button', { name: '返回历史' }).click();
  await page.waitForURL((url) => url.pathname === '/history');
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await page.waitForURL(`${BASE}/`);

  // Plans：收藏、复制、删除副本
  await page.getByRole('button', { name: '全部计划' }).click();
  await page.waitForURL('**/plans');
  await waitForText(page, 'E2E 流程');
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: '设为常用 E2E 流程' }).click();
  await waitForText(page, '常用');
  await page.getByRole('button', { name: '复制 E2E 流程' }).click();
  await waitForText(page, 'E2E 流程 副本');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/plans-mobile.png` });
  const copyCard = page.locator('.plan-card', { hasText: 'E2E 流程 副本' });
  await copyCard.getByRole('button', { name: '删除 E2E 流程 副本' }).click();
  await page.locator('.modal').getByRole('button', { name: '删除', exact: true }).click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.plan-card', { hasText: 'E2E 流程 副本' }).count(), 0);
  await page.getByRole('button', { name: '返回' }).click();
  await page.waitForURL(`${BASE}/`);

  // Builder：创建、草稿自动保存与刷新恢复、保存计划
  await page.goto(`${BASE}/builder`, { waitUntil: 'networkidle' });
  await waitForText(page, '自定义训练编辑器');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/builder-mobile.png` });
  await page.getByLabel('训练名称').fill('Builder 草稿');
  await page.getByRole('button', { name: '添加循环组' }).click();
  const groups = page.locator('.builder-group');
  assert.equal(await groups.count(), 2, '应添加第二个循环组');
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: 'networkidle' });
  await waitForText(page, '自定义训练编辑器');
  assert.equal(await page.getByLabel('训练名称').inputValue(), 'Builder 草稿');
  await page.getByRole('button', { name: '保存训练计划' }).click();
  await page.waitForURL(`${BASE}/`);
  await waitForText(page, 'Builder 草稿');

  // Settings
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.waitForURL('**/settings');
  await page.getByRole('radio', { name: /CLASSIC/ }).click();
  await page.screenshot({ path: `${SCREENSHOT_DIR}/settings-mobile.png` });
  await page.getByRole('button', { name: '返回' }).click();
  await page.waitForURL(`${BASE}/`);

  await mobileContext.close();

  // ---------- 桌面 & 横屏 ----------
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const desktop = await desktopContext.newPage();
  attachErrorLogging(desktop, 'desktop');
  await desktop.goto(BASE, { waitUntil: 'networkidle' });
  await waitForText(desktop, 'CONTROL YOUR RHYTHM.');
  await desktop.screenshot({ path: `${SCREENSHOT_DIR}/home-desktop.png` });

  await desktop.getByRole('button', { name: /Open Timer/ }).click();
  await desktop.waitForURL('**/quick/open');
  await desktop.getByLabel('准备时间', { exact: true }).fill('0');
  await desktop.getByLabel('训练名称').fill('Open Timer E2E');
  await desktop.screenshot({ path: `${SCREENSHOT_DIR}/quick-setup-desktop.png` });
  await desktop.getByRole('button', { name: '开始训练' }).click();
  await desktop.waitForURL('**/player');
  await desktop.getByTestId('player-timer').waitFor();
  await desktop.screenshot({ path: `${SCREENSHOT_DIR}/player-desktop.png` });

  await desktop.setViewportSize({ width: 844, height: 390 });
  await desktop.waitForTimeout(150);
  await desktop.screenshot({ path: `${SCREENSHOT_DIR}/player-landscape.png` });

  // 清理运行中的 Open Timer（长按暂停键结束）
  await longPress(desktop, desktop.getByRole('button', { name: '暂停训练' }));
  await desktop.waitForURL('**/summary');
  await waitForText(desktop, '训练结束');
  await desktop.screenshot({ path: `${SCREENSHOT_DIR}/summary-desktop.png` });
  await desktopContext.close();

  assert.equal(pageErrors.length, 0, `页面异常: ${pageErrors.join('\n')}`);
  console.log('E2E 通过');
  console.log('截图目录:', SCREENSHOT_DIR);
  console.log('PWA SW:', JSON.stringify(swInfo));
  if (consoleErrors.length > 0) {
    console.log('console errors (非致命):', consoleErrors.join(' | '));
  }
} finally {
  await browser.close();
}
