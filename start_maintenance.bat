@echo off
chcp 65001 >nul
echo ========================================
echo    SQL测试系统 - 切换到维护模式
echo ========================================
echo.

REM ── 第一步：关闭主服务器 ──────────────────────────
echo [1/2] 正在关闭主服务器...

REM 找到占用 3000 端口的进程并终止
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3000 " ^| findstr "LISTENING"') do (
    echo       发现进程 PID=%%a，正在终止...
    taskkill /F /PID %%a >nul 2>&1
)

REM 稍等片刻确保端口释放
timeout /t 1 /nobreak >nul

REM 再次确认端口是否还被占用
netstat -aon | findstr ":3000 " | findstr "LISTENING" >nul 2>&1
if %errorlevel%==0 (
    echo.
    echo [警告] 端口 3000 仍被占用，尝试强制关闭所有 node.exe 进程...
    taskkill /F /IM node.exe >nul 2>&1
    timeout /t 2 /nobreak >nul
)

echo       主服务器已关闭。
echo.

REM ── 第二步：启动维护服务器 ────────────────────────
echo [2/2] 正在启动维护模式服务器...
echo.
echo ========================================
echo   维护模式运行中，访问地址：
echo   http://127.0.0.1:3000
echo   http://[本机IP]:3000
echo ----------------------------------------
echo   按 Ctrl+C 或关闭此窗口退出维护模式
echo   退出后请运行 start.bat 恢复正常服务
echo ========================================
echo.

node backend/maintenance_server.js
pause
