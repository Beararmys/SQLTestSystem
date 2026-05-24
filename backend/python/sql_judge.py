#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
SQL评判服务
执行SQL并比对结果
"""

import json
import sys
import os
import time

# 添加当前目录到Python路径
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sql_executor import SQLExecutor

def normalize_result(result):
    """
    标准化结果集（用于比对）
    """
    if not result:
        return []
    
    # 转换为列表并排序
    normalized = []
    for row in result:
        # 将字典转换为排序后的元组
        sorted_items = sorted(row.items())
        normalized.append(tuple(sorted_items))
    
    # 排序整个结果集
    normalized.sort()
    return normalized

def compare_results(expected, actual):
    """
    比对预期结果和实际结果
    """
    expected_norm = normalize_result(expected)
    actual_norm = normalize_result(actual)
    
    if len(expected_norm) != len(actual_norm):
        return False, f"结果集行数不匹配：预期{len(expected_norm)}行，实际{len(actual_norm)}行"
    
    for i, (exp_row, act_row) in enumerate(zip(expected_norm, actual_norm)):
        if exp_row != act_row:
            return False, f"第{i+1}行数据不匹配：预期{exp_row}，实际{act_row}"
    
    return True, None

def judge_sql(table_schema, reference_data, expected_result_json, sql_statement):
    """
    评判SQL语句
    """
    try:
        # 解析预期结果
        try:
            expected_result = json.loads(expected_result_json)
        except:
            expected_result = []
        
        # 创建执行器
        executor = SQLExecutor(table_schema, reference_data)
        
        # 执行SQL
        start_time = time.time()
        success, actual_result, error = executor.execute(sql_statement)
        execution_time = time.time() - start_time
        
        executor.close()
        
        if not success:
            return {
                "success": False,
                "is_correct": False,
                "execution_result": None,
                "error_analysis": error,
                "performance": {
                    "execution_time": round(execution_time * 1000, 2)
                }
            }
        
        # 比对结果
        is_correct, error_msg = compare_results(expected_result, actual_result)
        
        error_analysis = ""
        if not is_correct:
            error_analysis = error_msg if error_msg else "结果集不匹配"
        
        return {
            "success": True,
            "is_correct": is_correct,
            "execution_result": actual_result,
            "error_analysis": error_analysis,
            "performance": {
                "execution_time": round(execution_time * 1000, 2),
                "row_count": len(actual_result) if actual_result else 0
            }
        }
        
    except Exception as e:
        return {
            "success": False,
            "is_correct": False,
            "execution_result": None,
            "error_analysis": f"评判服务异常: {str(e)}",
            "performance": None
        }

if __name__ == "__main__":
    # 设置标准输出为UTF-8编码
    import io
    if sys.stdout.encoding != 'utf-8':
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
    if sys.stderr.encoding != 'utf-8':
        sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8')
    
    if len(sys.argv) < 5:
        print(json.dumps({
            "success": False,
            "is_correct": False,
            "error_analysis": "参数不足"
        }, ensure_ascii=False))
        sys.exit(1)
    
    table_schema = sys.argv[1]
    reference_data = sys.argv[2]
    expected_result = sys.argv[3]
    sql_statement = sys.argv[4]
    
    result = judge_sql(table_schema, reference_data, expected_result, sql_statement)
    print(json.dumps(result, ensure_ascii=False))

