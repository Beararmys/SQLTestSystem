#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
使用DeepSeek API生成SQL试题并插入Excel文件
"""

import json
import sys
import os
import requests
from datetime import datetime
import openpyxl
from openpyxl import load_workbook, Workbook

# Excel文件路径
EXCEL_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), '系统题库.xlsx')

# ==================== 配置参数（在这里直接设置） ====================
CONFIG = {
    'difficulty': 2,  # 难度：1-基础, 2-中等, 3-困难
    'chapter': '第四章',  # 章节名称
    'count': 3,  # 生成题目数量
    'knowledge_point': '枚举查询',  # 知识点名称（可设为None让AI自动确定）
    'knowledge_point_description': '''
       枚举查询 是 SQL 中用于筛选某一列的值是否属于指定集合的查询方式，主要通过 IN 运算符实现。
    ''',  # 知识点的详细描述，为AI提供更多上下文（可设为None）
    'api_key': os.environ.get('DEEPSEEK_API_KEY', ''),  # API密钥，可从环境变量获取
    'question_type': 'multiple_choice'  # 题目类型：code（编程题）或 multiple_choice（选择题）
}
# ================================================================

def call_deepseek_api(prompt, api_key):
    """
    调用DeepSeek API生成试题
    """
    url = "https://api.deepseek.com/v1/chat/completions"
    
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}"
    }
    
    data = {
        "model": "deepseek-chat",
        "messages": [
            {
                "role": "system",
                "content": "你是一个SQL教学专家，专门生成SQL练习题。请严格按照JSON格式返回试题信息。"
            },
            {
                "role": "user",
                "content": prompt
            }
        ],
        "temperature": 0.7,
        "max_tokens": 2000
    }
    
    try:
        response = requests.post(url, headers=headers, json=data, timeout=30)
        response.raise_for_status()
        result = response.json()

        if 'choices' in result and len(result['choices']) > 0:
            content = result['choices'][0]['message']['content']
            return content
        else:
            raise Exception("API返回格式异常")
    except requests.exceptions.RequestException as e:
        raise Exception(f"API请求失败: {str(e)}")

def parse_question_json(content):
    """
    解析API返回的JSON格式试题（增强容错）
    """
    try:
        # 尝试提取JSON部分（可能包含markdown代码块）
        if '```json' in content:
            json_start = content.find('```json') + 7
            json_end = content.find('```', json_start)
            content = content[json_start:json_end].strip()
        elif '```' in content:
            json_start = content.find('```') + 3
            json_end = content.find('```', json_start)
            content = content[json_start:json_end].strip()
        
        question_data = json.loads(content)
        
        # 特殊处理expected_result：确保为列表
        if 'expected_result' in question_data:
            expected = question_data['expected_result']
            if isinstance(expected, dict):  # 单个对象 -> 单元素数组
                question_data['expected_result'] = [expected]
            elif isinstance(expected, str):  # 字符串 -> 尝试解析为列表
                try:
                    parsed = json.loads(expected)
                    if isinstance(parsed, list):
                        question_data['expected_result'] = parsed
                    else:
                        question_data['expected_result'] = [parsed] if isinstance(parsed, dict) else []
                except json.JSONDecodeError:
                    question_data['expected_result'] = []  # 回退为空数组
            elif not isinstance(expected, list):
                question_data['expected_result'] = []  # 其他类型回退为空数组
        
        return question_data
    except json.JSONDecodeError as e:
        raise Exception(f"JSON解析失败: {str(e)}\n原始内容: {content[:200]}")

def generate_code_question_prompt(difficulty, chapter, knowledge_point=None, knowledge_point_description=None):
    """
    生成编程题的API调用提示词
    """
    difficulty_map = {
        1: "基础",
        2: "中等",
        3: "困难"
    }
    
    difficulty_text = difficulty_map.get(difficulty, "基础")
    
    # 构建知识点信息
    knowledge_info = ""
    if knowledge_point:
        knowledge_info = f"2. 知识点：{knowledge_point}"
        if knowledge_point_description:
            knowledge_info += f"\n   知识点描述：{knowledge_point_description.strip()}"
    else:
        knowledge_info = "2. 知识点：根据章节自动确定"
    
    prompt = f"""请生成一道{difficulty_text}难度的SQL练习题。

要求：
1. 章节：{chapter}
{knowledge_info}
3. 难度：{difficulty_text}（1-3级，{difficulty}级）

请严格按照以下JSON格式返回，不要添加任何其他文字说明：

{{
    "title": "题目标题（简洁明确）",
    "description": "题目描述（说明需要完成的任务）",
    "table_schema": "CREATE TABLE语句（包含表结构定义，使用标准SQL语法）",
    "reference_data": "INSERT INTO语句（插入2-5条示例数据，使用单引号转义，格式：INSERT INTO table_name VALUES (...), (...);）",
    "expected_result": "预期查询结果的JSON数组（即使只有一个结果，也必须是数组格式，如[{{"field1": "value1", "field2": 123}}]；字段名精确匹配table_schema；值为字符串、数字或null；至少1个元素）",
    "knowledge_point": "知识点名称（如：SELECT基础查询、WHERE条件查询、JOIN连接查询等）"
}}

注意：
- table_schema必须是完整的CREATE TABLE语句，以分号结尾
- reference_data必须是完整的INSERT语句，可以包含多行数据，以分号结尾
- expected_result必须是有效的JSON数组格式
- 所有字符串值使用单引号，SQL中的单引号需要转义为两个单引号''
- 确保题目有实际意义，适合SQL教学"""
    
    return prompt

def generate_multiple_choice_prompt(difficulty, chapter, knowledge_point=None, knowledge_point_description=None):
    """
    生成选择题的API调用提示词
    """
    difficulty_map = {
        1: "基础",
        2: "中等",
        3: "困难"
    }
    
    difficulty_text = difficulty_map.get(difficulty, "基础")
    
    # 构建知识点信息
    knowledge_info = ""
    if knowledge_point:
        knowledge_info = f"2. 知识点：{knowledge_point}"
        if knowledge_point_description:
            knowledge_info += f"\n   知识点描述：{knowledge_point_description.strip()}"
    else:
        knowledge_info = "2. 知识点：根据章节自动确定"
    
    prompt = f"""请生成一道{difficulty_text}难度的SQL选择题。

要求：
1. 章节：{chapter}
{knowledge_info}
3. 难度：{difficulty_text}（1-3级，{difficulty}级）

请严格按照以下JSON格式返回，不要添加任何其他文字说明：

{{
    "title": "题目标题（简洁明确）",
    "description": "题目描述（包含问题场景和具体问题）",
    "options": [
        {{"label": "A", "text": "选项A内容"}},
        {{"label": "B", "text": "选项B内容"}},
        {{"label": "C", "text": "选项C内容"}},
        {{"label": "D", "text": "选项D内容"}}
    ],
    "correct_answer": "正确答案的字母（如A、B、C或D）",
    "explanation": "答案解析（详细解释为什么该选项正确）",
    "knowledge_point": "知识点名称（如：SQL语法基础、数据查询、表连接等）"
}}

注意：
- 至少提供2个选项，最多6个选项
- 每个选项必须包含label和text字段
- label必须是大写字母A、B、C、D等
- correct_answer必须是选项中存在的label
- explanation要详细说明正确答案的原因
- 题目应考查SQL理论知识或实际应用场景"""
    
    return prompt

def generate_question_prompt(difficulty, chapter, knowledge_point, knowledge_point_description, question_type):
    """
    根据题目类型生成相应的提示词
    """
    if question_type == 'code':
        return generate_code_question_prompt(difficulty, chapter, knowledge_point, knowledge_point_description)
    elif question_type == 'multiple_choice':
        return generate_multiple_choice_prompt(difficulty, chapter, knowledge_point, knowledge_point_description)
    else:
        raise Exception(f"不支持的题目类型: {question_type}")

def load_or_create_workbook(excel_path):
    """
    加载或创建Excel工作簿
    """
    if os.path.exists(excel_path):
        print(f"  加载现有Excel文件: {excel_path}")
        wb = load_workbook(excel_path)
        ws = wb.active
    else:
        print(f"  创建新Excel文件: {excel_path}")
        wb = Workbook()
        ws = wb.active
        # 创建表头（与questions表字段对应）
        headers = [
            'id', 'title', 'description', 'table_schema', 'reference_data',
            'expected_result', 'difficulty', 'chapter', 'knowledge_point',
            'created_at', 'premarked_difficulty', 'elo', 'question_type',
            'options', 'correct_answer', 'explanation', 'is_required'
        ]
        ws.append(headers)
        wb.save(excel_path)
    
    return wb, ws

def get_next_id(ws):
    """
    获取下一个ID（基于Excel中现有的最大ID）
    """
    max_id = 0
    # 从第2行开始（第1行是表头）
    for row in ws.iter_rows(min_row=2, max_col=1, values_only=True):
        if row[0] and isinstance(row[0], int):
            max_id = max(max_id, row[0])
    return max_id + 1

def insert_question_to_excel(ws, question_data, difficulty, chapter, question_type):
    """
    插入试题到Excel文件
    """
    try:
        # 获取下一个ID
        next_id = get_next_id(ws)
        
        # 根据难度设置Elo初始值
        elo_map = {1: 1000.0, 2: 1200.0, 3: 1400.0}
        initial_elo = elo_map.get(difficulty, 1200.0)
        
        # 获取知识点字符串
        knowledge_point_str = question_data.get('knowledge_point', '')
        if not knowledge_point_str:
            knowledge_point_str = 'SQL基础'
        
        # 创建当前时间
        current_time = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
        
        # 根据题目类型处理不同字段
        if question_type == 'code':
            # 编程题：填充编程题相关字段
            table_schema = question_data.get('table_schema', '')
            reference_data = question_data.get('reference_data', '')
            
            # 处理expected_result：转换为JSON字符串
            expected_result = question_data.get('expected_result', [])
            if isinstance(expected_result, list):
                expected_result_str = json.dumps(expected_result, ensure_ascii=False)
            else:
                expected_result_str = json.dumps([expected_result], ensure_ascii=False)
            
            # 选择题字段为空
            options = ''
            correct_answer = ''
            explanation = ''
            
        elif question_type == 'multiple_choice':
            # 选择题：编程题字段为空
            table_schema = ''
            reference_data = ''
            expected_result_str = '[]'
            
            # 处理options（选择题选项）
            options_data = question_data.get('options', [])
            if isinstance(options_data, list):
                options = json.dumps(options_data, ensure_ascii=False)
            else:
                options = ''
            
            correct_answer = question_data.get('correct_answer', '')
            explanation = question_data.get('explanation', '')
        else:
            raise Exception(f"不支持的题目类型: {question_type}")
        
        # 构造行数据（顺序必须与表头一致）
        row_data = [
            next_id,  # id
            question_data.get('title', ''),  # title
            question_data.get('description', ''),  # description
            table_schema,  # table_schema
            reference_data,  # reference_data
            expected_result_str,  # expected_result
            difficulty,  # difficulty
            chapter,  # chapter
            knowledge_point_str,  # knowledge_point
            current_time,  # created_at
            difficulty,  # premarked_difficulty（使用相同的难度值）
            initial_elo,  # elo
            question_type,  # question_type
            options,  # options
            correct_answer,  # correct_answer
            explanation,  # explanation
            0  # is_required（默认为0）
        ]
        
        # 追加行
        ws.append(row_data)
        
        print(f"  插入题目 ID: {next_id}, 标题: {question_data.get('title', 'N/A')}")
        print(f"  知识点: {knowledge_point_str}")
        if question_type == 'multiple_choice':
            print(f"  正确答案: {correct_answer}")
        
        return next_id
        
    except Exception as e:
        raise Exception(f"Excel插入失败: {str(e)}")

def validate_code_question(question_data):
    """
    验证编程题数据的完整性
    """
    required_fields = ['title', 'description', 'table_schema', 'reference_data', 'expected_result']
    
    for field in required_fields:
        if field not in question_data or not question_data[field]:
            raise Exception(f"编程题缺少必需字段: {field}")
    
    # 验证expected_result是列表
    if not isinstance(question_data['expected_result'], list):
        raise Exception("expected_result必须是数组格式")
    
    return True

def validate_multiple_choice_question(question_data):
    """
    验证选择题数据的完整性
    """
    required_fields = ['title', 'description', 'options', 'correct_answer', 'explanation']
    
    for field in required_fields:
        if field not in question_data or not question_data[field]:
            raise Exception(f"选择题缺少必需字段: {field}")
    
    # 验证options是列表且至少有2个选项
    options = question_data['options']
    if not isinstance(options, list):
        raise Exception("options必须是数组格式")
    
    if len(options) < 2:
        raise Exception("选择题至少需要2个选项")
    
    # 验证每个选项包含label和text
    labels = []
    for i, option in enumerate(options):
        if not isinstance(option, dict):
            raise Exception(f"选项{i+1}必须是对象格式")
        if 'label' not in option or 'text' not in option:
            raise Exception(f"选项{i+1}必须包含label和text字段")
        labels.append(option['label'])
    
    # 验证correct_answer在选项labels中
    correct_answer = question_data['correct_answer']
    if correct_answer not in labels:
        raise Exception(f"correct_answer '{correct_answer}' 不在选项labels中: {labels}")
    
    return True

def validate_question_data(question_data, question_type):
    """
    根据题目类型验证试题数据的完整性
    """
    if question_type == 'code':
        return validate_code_question(question_data)
    elif question_type == 'multiple_choice':
        return validate_multiple_choice_question(question_data)
    else:
        raise Exception(f"不支持的题目类型: {question_type}")

def main():
    # 从CONFIG读取配置
    difficulty = CONFIG['difficulty']
    chapter = CONFIG['chapter']
    count = CONFIG['count']
    knowledge_point = CONFIG['knowledge_point']
    knowledge_point_description = CONFIG.get('knowledge_point_description', None)
    api_key = CONFIG['api_key']
    question_type = CONFIG['question_type']
    
    # 检查API密钥
    if not api_key:
        print("错误: 未提供DeepSeek API密钥")
        print("请在CONFIG中设置api_key或设置环境变量 DEEPSEEK_API_KEY")
        sys.exit(1)
    
    # 验证难度值
    if difficulty not in [1, 2, 3]:
        print("错误: 难度必须是1、2或3")
        sys.exit(1)
    
    # 加载或创建Excel工作簿
    try:
        wb, ws = load_or_create_workbook(EXCEL_PATH)
    except Exception as e:
        print(f"错误: 无法加载Excel文件: {str(e)}")
        sys.exit(1)
    
    print(f"开始生成 {count} 道题目...")
    print(f"难度: {difficulty}, 章节: {chapter}")
    if knowledge_point:
        print(f"知识点: {knowledge_point}")
        if knowledge_point_description:
            print(f"知识点描述: {knowledge_point_description.strip()[:100]}...")
    print(f"题目类型: {question_type}")
    print(f"Excel文件: {EXCEL_PATH}")
    print("-" * 50)
    
    success_count = 0
    fail_count = 0
    
    for i in range(count):
        print(f"\n[{i+1}/{count}] 正在生成题目...")
        
        try:
            # 生成提示词
            prompt = generate_question_prompt(
                difficulty, 
                chapter, 
                knowledge_point,
                knowledge_point_description,
                question_type
            )
            
            # 调用API
            print("  调用DeepSeek API...")
            content = call_deepseek_api(prompt, api_key)
            
            # 解析JSON
            print("  解析返回数据...")
            print("  返回内容：", content[:200] + "..." if len(content) > 200 else content)
            question_data = parse_question_json(content)
            
            # 验证数据
            print("  验证数据完整性...")
            validate_question_data(question_data, question_type)
            
            # 插入Excel
            print("  插入Excel...")
            question_id = insert_question_to_excel(ws, question_data, difficulty, chapter, question_type)
            
            # 保存Excel文件
            wb.save(EXCEL_PATH)
            
            print(f"  ✓ 成功生成题目 ID: {question_id}, 标题: {question_data.get('title', 'N/A')}")
            success_count += 1
            
        except Exception as e:
            print(f"  ✗ 生成失败: {str(e)}")
            fail_count += 1
            continue
    
    # 关闭工作簿
    wb.close()
    
    print("\n" + "=" * 50)
    print(f"生成完成!")
    print(f"成功: {success_count} 道")
    print(f"失败: {fail_count} 道")
    print(f"Excel文件已保存: {EXCEL_PATH}")
    print("=" * 50)

if __name__ == "__main__":
    main()
