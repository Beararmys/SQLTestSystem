# SQL试题自动生成工具

使用DeepSeek API自动生成SQL练习题并插入到数据库中。

## 安装依赖

```bash
pip install requests
```

或安装所有依赖：

```bash
pip install -r requirements.txt
```

## 使用方法

### 1. 设置API密钥

**方式一：环境变量（推荐）**

Windows:
```cmd
set DEEPSEEK_API_KEY=your_api_key_here
```

Linux/Mac:
```bash
export DEEPSEEK_API_KEY=your_api_key_here
```

**方式二：命令行参数**

使用 `--api-key` 参数直接指定

### 2. 运行脚本

**基本用法：**

```bash
python backend/python/generate_questions.py --difficulty 1 --chapter "第一章" --count 3
```

**完整参数：**

```bash
python backend/python/generate_questions.py \
    --difficulty 2 \
    --chapter "第二章" \
    --count 5 \
    --knowledge-point "JOIN连接查询" \
    --api-key your_api_key_here
```

### 3. 参数说明

- `--difficulty`: 题目难度（必需）
  - `1`: 基础
  - `2`: 中等
  - `3`: 困难

- `--chapter`: 章节名称（必需）
  - 例如: "第一章", "第二章", "第三章" 等

- `--count`: 生成题目数量（必需）
  - 例如: `3` 表示生成3道题目

- `--knowledge-point`: 知识点名称（可选）
  - 例如: "SELECT基础查询", "WHERE条件查询", "GROUP BY分组查询" 等
  - 如果不指定，AI会自动根据章节确定知识点

- `--api-key`: DeepSeek API密钥（可选）
  - 如果设置了环境变量 `DEEPSEEK_API_KEY`，可以省略此参数

## 使用示例

### 示例1：生成3道基础难度的第一章题目

```bash
python backend/python/generate_questions.py --difficulty 1 --chapter "第一章" --count 3
```

### 示例2：生成5道中等难度的JOIN查询题目

```bash
python backend/python/generate_questions.py \
    --difficulty 2 \
    --chapter "第二章" \
    --count 5 \
    --knowledge-point "JOIN连接查询"
```

### 示例3：生成困难难度的聚合函数题目

```bash
python backend/python/generate_questions.py \
    --difficulty 3 \
    --chapter "第三章" \
    --count 2 \
    --knowledge-point "聚合函数与分组"
```

## 注意事项

1. **API密钥获取**：
   - 访问 https://platform.deepseek.com/ 注册账号
   - 在控制台创建API密钥

2. **数据库要求**：
   - 确保数据库文件 `database.db` 已存在
   - 如果不存在，请先启动服务器创建数据库

3. **生成质量**：
   - AI生成的题目会自动验证格式
   - 建议生成后检查题目的正确性和教学价值
   - 可以手动调整不符合要求的题目

4. **API限制**：
   - 注意API的调用频率限制
   - 大量生成时建议分批进行

5. **错误处理**：
   - 如果某道题目生成失败，会继续生成下一道
   - 最终会显示成功和失败的数量

## 输出格式

脚本会为每道题目生成以下信息：

- **title**: 题目标题
- **description**: 题目描述
- **table_schema**: 表结构SQL（CREATE TABLE语句）
- **reference_data**: 参考数据SQL（INSERT语句）
- **expected_result**: 预期结果（JSON数组格式）
- **knowledge_point**: 知识点名称

所有题目会自动插入到数据库的 `questions` 表中。

## 故障排除

### 问题1：API密钥错误
```
错误: API请求失败: 401 Unauthorized
```
解决：检查API密钥是否正确，是否有足够的余额

### 问题2：数据库连接失败
```
错误: 无法连接数据库
```
解决：确保数据库文件存在，路径正确

### 问题3：JSON解析失败
```
错误: JSON解析失败
```
解决：这是AI返回格式问题，脚本会自动跳过并继续生成下一题

### 问题4：题目格式验证失败
```
错误: 缺少必需字段
```
解决：AI生成的题目格式不完整，脚本会自动跳过

