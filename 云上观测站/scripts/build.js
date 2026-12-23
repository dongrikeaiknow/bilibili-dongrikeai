#!/usr/bin/env node
/**
 * 把模板、样式和应用脚本合成一张可直接打开的页面。
 * 不依赖任何第三方包，Node.js 18+ 即可运行。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const TEMPLATE = path.join(WEB, 'index.template.html');
const STYLES = path.join(WEB, 'styles.css');
const APP = path.join(WEB, 'app.js');
const OUTPUT = path.join(WEB, 'index.html');

function read(file, label) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`读不到${label}（${file}）：${error.message}`);
  }
}

function main() {
  const template = read(TEMPLATE, '页面模板');
  const styles = read(STYLES, '样式文件');
  const app = read(APP, '应用脚本');

  const styleToken = '/*__STYLES__*/';
  const appToken = '/*__APP_JS__*/';
  for (const [token, name] of [[styleToken, '样式占位符'], [appToken, '脚本占位符']]) {
    const count = template.split(token).length - 1;
    if (count !== 1) {
      throw new Error(`页面模板里的${name}应出现 1 次，实际出现 ${count} 次。`);
    }
  }
  if (app.includes('</script')) {
    throw new Error('应用脚本里出现了 </script，嵌入页面会破坏 HTML 结构。');
  }

  const html = template
    .replace(styleToken, () => styles)
    .replace(appToken, () => app);

  fs.writeFileSync(OUTPUT, html, 'utf8');
  const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`已合成页面：${OUTPUT}`);
  console.log(`大小：${kb} KB（模板 + 样式 + 应用脚本）`);
}

try {
  main();
} catch (error) {
  console.error(`构建失败：${error.message}`);
  process.exitCode = 1;
}
