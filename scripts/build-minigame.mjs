#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'dist-minigame');
const wxPlatformPath = path.join(rootDir, 'minigame', 'platform-wx.ts');

fs.mkdirSync(outDir, { recursive: true });

// Alias src/platform -> minigame/platform-wx.ts so zero Web DOM APIs enter game.js
const wxPlatformAliasPlugin = {
  name: 'wx-platform-alias',
  setup(build) {
    build.onResolve({ filter: /(?:^|\/)platform(?:\.ts)?$/ }, (args) => {
      const resolved = path.resolve(args.resolveDir, args.path);
      if (
        resolved.endsWith(path.join('src', 'platform')) ||
        resolved.endsWith(path.join('src', 'platform.ts'))
      ) {
        return { path: wxPlatformPath };
      }
      return null;
    });
  },
};

const outFile = path.join(outDir, 'game.js');

await esbuild.build({
  entryPoints: [path.join(rootDir, 'minigame', 'game.ts')],
  bundle: true,
  outfile: outFile,
  format: 'iife',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: ['es2017'],
  minify: true,
  treeShaking: true,
  charset: 'utf8',
  plugins: [wxPlatformAliasPlugin],
  banner: {
    js: '// 《满仓拿住！》WeChat Mini Game (Pure IAA) - Built from minigame/game.ts',
  },
});

// 1. Write dist-minigame/game.json
const gameJson = {
  deviceOrientation: 'portrait',
  showStatusBar: false,
  networkTimeout: {
    request: 10000,
    connectSocket: 10000,
    uploadFile: 10000,
    downloadFile: 10000,
  },
};
fs.writeFileSync(path.join(outDir, 'game.json'), JSON.stringify(gameJson, null, 2) + '\n', 'utf8');

// 2. Write dist-minigame/project.config.json
const projectConfig = {
  description: '《满仓拿住！》微信小游戏版（纯 IAA 免版号）',
  appid: 'touristappid',
  projectname: 'hold-all-in-minigame',
  compileType: 'game',
  libVersion: '3.7.1',
  packOptions: {
    ignore: [
      { value: 'WECHAT_SETUP.md', type: 'file' },
    ],
  },
  setting: {
    urlCheck: true,
    es6: false,
    enhance: false,
    postcss: false,
    minified: true,
    newFeature: true,
    autoAudits: false,
    coverView: true,
    showShadowRootInWxmlPanel: false,
    uglifyFileName: false,
    checkInvalidKey: true,
    checkSiteMap: false,
    uploadWithSourceMap: false,
    babelSetting: {
      ignore: [],
      disablePlugins: [],
      outputPath: '',
    },
  },
  condition: {},
};
fs.writeFileSync(
  path.join(outDir, 'project.config.json'),
  JSON.stringify(projectConfig, null, 2) + '\n',
  'utf8',
);

// 3. Write dist-minigame/WECHAT_SETUP.md
const setupMd = `# 《满仓拿住！》微信小游戏版（纯 IAA 免版号）接入与提审指南

本目录 \`dist-minigame/\` 为可直接导入**微信开发者工具**运行的成品小游戏包，基于测试号 \`touristappid\` 配置，完整复用 42 段真实历史原生日 K、14 个历史剧本与真实盘口交易引擎，**零 DOM 依赖、零内购支付、纯 IAA 激励视频变现**。

---

## 第一步：导入微信开发者工具真机预览

1. 打开本机 **微信开发者工具**（建议使用最新稳定版，基础库 \`3.7.1+\`）。
2. 选择 **小游戏 → 导入项目**：
   - **项目目录**：选择本仓库生成的 \`dist-minigame/\` 目录。
   - **AppID**：保持默认 \`touristappid\`（游客测试号即可直接编译模拟器调试；如需真机扫码预览，请填入你的个人或主体小游戏 AppID）。
   - **开发模式**：小游戏（\`compileType: "game"\`）。
3. 点击「编译」即可看到完整暗黑金融终端全 Canvas 界面；在测试号模式下，激励视频会自动以 **2 秒模拟激励视频演示层** 完整跑通所有激励位。

---

## 第二步：上线前替换正式 AppID 与激励广告位 ID

1. **替换 AppID**：
   - 编辑 \`dist-minigame/project.config.json\`（或构建脚本 \`scripts/build-minigame.mjs\`）中的 \`"appid"\`，替换为微信公众平台申请的正式小游戏 AppID。
2. **配置流量主激励视频广告位**：
   - 打开源码 \`minigame/ads.ts\` 中的 \`AD_CONFIG\`，填入在微信公众平台「流量主」后台创建的激励视频广告位 ID：
     \`\`\`ts
     export const AD_CONFIG = {
       rewindAdUnitId: 'adunit-xxxxxxxxxxxxxxxx',      // ⏳ 爆仓时光倒流 5 秒复活
       dailyRetryAdUnitId: 'adunit-xxxxxxxxxxxxxxxx',  // 🔄 每日真盘再战一次
       buffAdUnitId: 'adunit-xxxxxxxxxxxxxxxx',        // 🎁 开局免佣券 / 强平护盾
       diagnosisAdUnitId: 'adunit-xxxxxxxxxxxxxxxx',   // 🔬 提前解锁深度交易性格诊断
     };
     \`\`\`
   - 填入非空 \`adUnitId\` 后重新执行 \`npm run build:minigame\`，运行时将自动切换为真实 \`wx.createRewardedVideoAd\` 并严格校验 \`onClose(res.isEnded)\` 发放奖励。

---

## 第三步：微信小游戏免版号 IAA 提审自查清单

- [x] **零内购 / 零虚拟充值**：全项目不含任何 \`wx.requestMidasPayment\`、充值按钮、VIP 商城或引导外部支付，符合纯广告变现（IAA）免版号类目要求。
- [x] **无强插屏骚扰**：仅在用户主动点击时触发激励视频（爆仓 5 秒复活 / 每日真盘再战 / 开局可选增益 / 提前解锁深度诊断），不打断正常开局。
- [x] **包体远低于 4MB 主包限制**：单文件 \`game.js\` 约 400KB，无需分包加载，首屏秒开。
- [x] **无 DOM / 敏感 API 残留**：已通过构建期静态扫描确认无 \`document\` / \`HTMLElement\` / \`window\` / \`localStorage\` 调用。
- [x] **隐私与权限合规**：
  - 保存 9:16 战绩海报 / 性格诊断海报调用 \`wx.saveImageToPhotosAlbum\`，拒绝权限时弹窗引导 \`wx.openSetting\`，不强制索权。
  - 在微信公众平台「用户隐私保护指引」中勾选「相册（仅写入）权限」说明用途为“保存战绩与交易性格诊断海报”。
- [x] **类目与合规话术**：建议选择「休闲游戏 / 模拟经营」等 IAA 小游戏类目；游戏内所有数据均为公开历史 K 线教学与娱乐模拟，不构成任何真实投资建议。
`;
fs.writeFileSync(path.join(outDir, 'WECHAT_SETUP.md'), setupMd, 'utf8');

// 4. Static DOM & Bundle Size Audit
const code = fs.readFileSync(outFile, 'utf8');
const bytes = Buffer.byteLength(code, 'utf8');
const kb = (bytes / 1024).toFixed(1);

const forbiddenPatterns = [
  { name: 'document', regex: /\bdocument\b/ },
  { name: 'HTMLElement', regex: /\bHTMLElement\b/ },
  { name: 'HTMLCanvasElement', regex: /\bHTMLCanvasElement\b/ },
  { name: 'window', regex: /\bwindow\b/ },
  { name: 'localStorage', regex: /\blocalStorage\b/ },
  { name: 'navigator', regex: /\bnavigator\b/ },
];

const violations = [];
for (const p of forbiddenPatterns) {
  if (p.regex.test(code)) {
    violations.push(p.name);
  }
}

// 5. ES2017 Syntax Audit (WeChat DevTools uploader parses ES2017 when es6:false)
// Strip string literals and comments so literal UI text like "???" doesn't false-positive.
const codeWithoutStrings = code
  .replace(/\/\/[^\n]*/g, '')
  .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""');

const es2017Violations = [];
if (/\?\.(?!\d)/.test(codeWithoutStrings)) es2017Violations.push('optional-chaining (?.)');
if (/\?\?/.test(codeWithoutStrings)) es2017Violations.push('nullish-coalescing (??)');
if (/\bcatch\s*\{/.test(codeWithoutStrings)) es2017Violations.push('optional-catch (catch{)');

console.log(`[build:minigame] dist-minigame/game.js: ${kb} KB (${bytes} bytes)`);
if (bytes > 500 * 1024) {
  console.error(`[build:minigame] ERROR: bundle exceeds 500 KB budget (${kb} KB)`);
  process.exit(1);
}
if (violations.length > 0) {
  console.error(`[build:minigame] ERROR: forbidden DOM/browser globals detected: ${violations.join(', ')}`);
  process.exit(1);
}
if (es2017Violations.length > 0) {
  console.error(`[build:minigame] ERROR: post-ES2017 syntax detected: ${es2017Violations.join(', ')}`);
  process.exit(1);
}
console.log('[build:minigame] Static DOM & ES2017 syntax audit PASSED (0 forbidden globals, 0 post-ES2017 syntax, < 500 KB).');
