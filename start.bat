@echo off
chcp 65001 >nul
echo ================================
echo   SQL测试系统 - Oracle模式
echo ================================
echo.
echo 正在启动服务器...
echo 数据库模式: ORACLE
echo.
node backend/server.js
pause
