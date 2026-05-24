/**
 * 维护模式服务器
 * - 监听与主服务器相同的端口（默认 3000）
 * - 所有 HTML 请求返回维护页面
 * - /api/health 返回 { maintenance: true }，供维护页面轮询
 * - 其余 API 请求返回 503 JSON
 */

const http = require('http');
const fs   = require('fs');
const path = require('path');

// 读取 .env 中的 MAINTENANCE_TIME（dotenv 可能未安装，手动解析）
function loadEnvVar(key) {
  try {
    const envPath = path.join(__dirname, '../.env');
    const content = fs.readFileSync(envPath, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('#') || !trimmed.includes('=')) continue;
      const eqIdx = trimmed.indexOf('=');
      const k = trimmed.slice(0, eqIdx).trim();
      if (k !== key) continue;
      // 去除值两端的引号
      return trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    }
  } catch (_) {}
  return null;
}

const MAINTENANCE_TIME = loadEnvVar('MAINTENANCE_TIME') || null;
const PORT = process.env.PORT || 3000;
const MAINTENANCE_HTML = path.join(__dirname, '../frontend/maintenance.html');

// 读取维护页面到内存
let htmlContent = '';
try {
  htmlContent = fs.readFileSync(MAINTENANCE_HTML, 'utf8');
} catch (e) {
  htmlContent = `<!DOCTYPE html><html><body><h1>系统维护中，请稍后访问</h1></body></html>`;
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  // 健康检查接口（维护页面用于轮询）
  if (url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      maintenance: true,
      message: '系统维护中',
      maintenanceTime: MAINTENANCE_TIME
    }));
    return;
  }

  // 其他 API 请求 → 503
  if (url.startsWith('/api/')) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ success: false, message: '系统维护中，请稍后再试' }));
    return;
  }

  // 所有其他请求（页面、静态资源根路径等）→ 维护页面
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(htmlContent);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n[错误] 端口 ${PORT} 已被占用！`);
    console.error('请先关闭主服务器（start.bat 启动的进程），再运行维护模式。');
    console.error('可以在任务管理器中找到 node.exe 进程并结束它。\n');
    process.exit(1);
  } else {
    throw err;
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('========================================');
  console.log('    SQL测试系统 - 维护模式已启动');
  console.log('========================================');
  console.log(`  端口:    ${PORT}`);
  console.log(`  状态:    系统维护中（所有请求已拦截）`);
  console.log('----------------------------------------');
  console.log('  关闭维护模式: 按 Ctrl+C 或关闭此窗口');
  console.log('  恢复正常:     运行 start.bat');
  console.log('========================================');
  console.log('');
});
