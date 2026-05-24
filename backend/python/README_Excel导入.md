# Excel导入版本使用说明

## 功能说明
此脚本使用 DeepSeek API 生成SQL试题，并直接将数据插入到Excel文件 `系统题库.xlsx` 中。

## 修改内容
1. ✅ 移除了所有命令行参数，改为在代码内部配置
2. ✅ 将数据插入目标从SQLite数据库改为Excel文件
3. ✅ 支持所有questions表字段（17个字段）
4. ✅ 自动处理不同字段类型（文本、整数、浮点数、日期时间）
5. ✅ 兼容已有Excel数据，自动计算下一个ID

## 配置参数
在代码的 `CONFIG` 字典中修改以下参数：

```python
CONFIG = {
    'difficulty': 1,                    # 难度：1-基础, 2-中等, 3-困难
    'chapter': '第一章',                # 章节名称
    'count': 3,                         # 生成题目数量
    'knowledge_point': 'SELECT基础查询', # 知识点（可设为None让AI自动确定）
    'api_key': '',                      # API密钥（也可通过环境变量设置）
    'question_type': 'code'             # 题目类型：code（编程题）或 multiple_choice（选择题）
}
```

## 使用步骤

### 1. 安装依赖
```bash
pip install openpyxl
# 或者安装全部依赖
pip install -r requirements.txt
```

### 2. 设置API密钥
方式一：在CONFIG中直接设置
```python
'api_key': 'sk-your-api-key-here'
```

方式二：设置环境变量（推荐）
```bash
# Windows
set DEEPSEEK_API_KEY=sk-your-api-key-here

# Linux/Mac
export DEEPSEEK_API_KEY=sk-your-api-key-here
```

### 3. 修改配置参数
打开 `generate_questions.py`，修改 `CONFIG` 中的参数（第18-26行）

### 4. 运行脚本
```bash
python backend/python/generate_questions.py
```

## Excel文件结构
Excel文件包含17个字段，与questions表完全对应：

| 字段名 | 类型 | 说明 |
|--------|------|------|
| id | INTEGER | 自动递增ID |
| title | TEXT | 题目标题 |
| description | TEXT | 题目描述 |
| table_schema | TEXT | 表结构（CREATE TABLE语句） |
| reference_data | TEXT | 参考数据（INSERT语句） |
| expected_result | TEXT | 预期结果（JSON数组字符串） |
| difficulty | INTEGER | 难度（1-3） |
| chapter | TEXT | 章节 |
| knowledge_point | TEXT | 知识点 |
| created_at | DATETIME | 创建时间 |
| premarked_difficulty | INTEGER | 预标注难度 |
| elo | REAL | Elo评分 |
| question_type | VARCHAR(20) | 题目类型（code/multiple_choice） |
| options | TEXT | 选项（选择题用，JSON格式） |
| correct_answer | VARCHAR(10) | 正确答案（选择题用） |
| explanation | TEXT | 解析 |
| is_required | INTEGER | 是否必做（0/1） |

## 输出示例
```
开始生成 3 道题目...
难度: 1, 章节: 第一章
知识点: SELECT基础查询
题目类型: code
Excel文件: d:\Program\SQLTestSystem\MyTest1\系统题库.xlsx
--------------------------------------------------

[1/3] 正在生成题目...
  调用DeepSeek API...
  解析返回数据...
  验证数据完整性...
  插入Excel...
  插入题目 ID: 11, 标题: 查询所有学生信息
  知识点: SELECT基础查询
  ✓ 成功生成题目 ID: 11, 标题: 查询所有学生信息

[2/3] 正在生成题目...
...

==================================================
生成完成!
成功: 3 道
失败: 0 道
Excel文件已保存: d:\Program\SQLTestSystem\MyTest1\系统题库.xlsx
==================================================
```

## 注意事项
1. 首次运行如果Excel文件不存在，会自动创建
2. ID会自动根据Excel中现有最大ID递增
3. `expected_result` 会自动转换为JSON字符串格式
4. 时间格式：`YYYY-MM-DD HH:MM:SS`
5. Elo初始值：难度1=1000.0, 难度2=1200.0, 难度3=1400.0
6. 每生成一题后会立即保存Excel文件，避免数据丢失

## 故障排查
- **错误：未提供API密钥** → 在CONFIG中设置api_key或设置环境变量
- **错误：难度必须是1、2或3** → 修改CONFIG中的difficulty值
- **Excel文件被占用** → 关闭Excel文件后重试
- **openpyxl模块找不到** → 运行 `pip install openpyxl`
