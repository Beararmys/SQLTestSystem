const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
require('dotenv').config();

// 初始化数据库
require('./models/database');

// 导入路由
const authRoutes = require('./routes/auth');
const examRoutes = require('./routes/exam');
const recommendRoutes = require('./routes/recommend');
const analysisRoutes = require('./routes/analysis');
const teacherRoutes = require('./routes/teacher');
const chaptersRoutes = require('./routes/chapters');
const reflectionSurveyRoutes = require('./routes/reflection_survey');
const aiRoutes = require('./routes/ai');
const studentsRoutes = require('./routes/students');
const sqlHistoryRoutes = require('./routes/sql-history');
const tasksRoutes = require('./routes/tasks');
const fixedPracticeRoutes = require('./routes/fixed-practice');

// 根据配置选择 SQL 练习路由（SQLite 或 Oracle）
const dbMode = process.env.DB_MODE || 'sqlite';
const sqlPracticeRoutes = dbMode === 'oracle' 
    ? require('./routes/sql-practice-oracle')
    : require('./routes/sql-practice');

const app = express();
const PORT = process.env.PORT || 3000;

// 中间件
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// 静态文件服务
app.use(express.static(path.join(__dirname, '../frontend')));
// 静态文件服务：uploads目录
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// API路由
app.use('/api/auth', authRoutes);
app.use('/api/exam', examRoutes);
app.use('/api/recommend', recommendRoutes);
app.use('/api/analysis', analysisRoutes);
app.use('/api/teacher', teacherRoutes);
app.use('/api/chapters', chaptersRoutes);
app.use('/api', reflectionSurveyRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/students', studentsRoutes);
app.use('/api/sql-practice', sqlPracticeRoutes);
app.use('/api/sql-history', sqlHistoryRoutes);
app.use('/api/tasks', tasksRoutes);
app.use('/api/fixed-practice', fixedPracticeRoutes);

// 根路径重定向到登录页
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/login.html'));
});

// 启动服务器
app.listen(PORT, '0.0.0.0', () => {
  console.log(`服务器运行在 http://127.0.0.1:${PORT}`);
  console.log(`局域网访问: http://[本机IP]:${PORT}`);
  console.log(`数据库模式: ${dbMode.toUpperCase()}`);
});
