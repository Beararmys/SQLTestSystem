#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Excel题目导入脚本 - 修正版
将backend/系统题库.xlsx中的数据导入到database.db的questions表中
使用列名映射，确保数据正确插入
"""

import pandas as pd
import sqlite3
import os
import sys
from datetime import datetime

def import_excel_to_db():
    """
    导入Excel数据到数据库 - 修正版
    """
    # 文件路径
    current_dir = os.path.dirname(os.path.abspath(__file__))
    excel_path = os.path.join(current_dir, '../../../知识点及题库/系统题库（总）.xlsx')
    db_path = os.path.join(current_dir, '../../database.db')
    
    # 检查文件是否存在
    if not os.path.exists(excel_path):
        print(f"错误: Excel文件不存在: {excel_path}")
        return False
    
    if not os.path.exists(db_path):
        print(f"错误: 数据库文件不存在: {db_path}")
        return False
    
    try:
        # 读取Excel文件（第一个sheet）
        print(f"正在读取Excel文件: {excel_path}")
        df = pd.read_excel(excel_path, sheet_name=0)
        print(f"成功读取数据，共 {len(df)} 条记录")
        
        # 显示列名，便于调试
        print("Excel列名:", df.columns.tolist())
        
        # 连接到SQLite数据库
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        
        # 获取questions表的列信息（不包括id和created_at，因为它们自动生成）
        cursor.execute("PRAGMA table_info(questions)")
        columns_info = cursor.fetchall()
        
        # 提取列名和是否允许NULL
        db_columns = []
        db_notnull = {}
        for col in columns_info:
            col_name = col[1]
            notnull = col[3]  # 1表示NOT NULL，0表示允许NULL
            # 跳过id和created_at，因为id是自增，created_at有默认值
            if col_name not in ['id', 'created_at']:
                db_columns.append(col_name)
                db_notnull[col_name] = (notnull == 1)
        
        print("数据库表questions的列（排除id和created_at）:", db_columns)
        print("NOT NULL约束:", {col: db_notnull[col] for col in db_columns if db_notnull[col]})
        
        # 检查Excel列与数据库列的匹配
        excel_columns = df.columns.tolist()
        
        # 找出Excel和数据库都有的列
        common_columns = [col for col in db_columns if col in excel_columns]
        print("Excel和数据库共有的列:", common_columns)
        
        # 检查是否有数据库必填列在Excel中不存在
        missing_notnull = [col for col in db_columns if db_notnull.get(col, False) and col not in excel_columns]
        if missing_notnull:
            print(f"警告: 以下必填列在Excel中不存在: {missing_notnull}")
            print("将尝试使用默认值，但可能导致插入失败")
        
        # 准备插入SQL（只插入共有的列）
        placeholders = ', '.join(['?'] * len(common_columns))
        insert_sql = f"""
        INSERT INTO questions ({', '.join(common_columns)})
        VALUES ({placeholders})
        """
        print(f"插入SQL: {insert_sql}")
        
        # 遍历DataFrame的每一行，插入数据库
        success_count = 0
        error_count = 0
        skipped_count = 0
        
        for index, row in df.iterrows():
            try:
                # 构建插入值列表，按照共有的列的顺序
                values = []
                title_val = None
                chapter_val = None
                knowledge_point_val = None
                
                for col in common_columns:
                    if col in row and not pd.isna(row[col]):
                        val = row[col]
                        # 类型转换
                        if col in ['difficulty', 'premarked_difficulty', 'is_required']:
                            try:
                                val = int(val)
                            except:
                                # 根据列类型设置默认值
                                if col == 'is_required':
                                    val = 0
                                else:
                                    val = 1
                        elif col == 'elo':
                            try:
                                val = float(val)
                            except:
                                val = 1200.0
                        elif col in ['options', 'explanation', 'description', 'table_schema', 
                                    'reference_data', 'expected_result', 'chapter', 'knowledge_point',
                                    'correct_answer', 'question_type']:
                            val = str(val)
                        else:
                            # 其他列保持原样
                            val = val
                    else:
                        # 处理缺失值，根据列类型设置默认值
                        if col in ['difficulty', 'premarked_difficulty']:
                            val = 1
                        elif col == 'elo':
                            val = 1200.0
                        elif col == 'question_type':
                            val = 'code'
                        elif col == 'is_required':
                            val = 0
                        elif col == 'correct_answer':
                            val = None
                        elif col in ['options', 'explanation']:
                            val = None
                        elif col in ['table_schema', 'reference_data', 'expected_result']:
                            val = None
                        elif col == 'title':
                            # title是必填字段，不能为NULL
                            val = f"题目 {index+1}"
                        elif col == 'description':
                            val = None
                        elif col in ['chapter', 'knowledge_point']:
                            val = None
                        else:
                            val = None
                    
                    # 记录用于去重检查的关键字段
                    if col == 'title':
                        title_val = val
                    elif col == 'chapter':
                        chapter_val = val
                    elif col == 'knowledge_point':
                        knowledge_point_val = val
                    
                    values.append(val)
                
                # 去重检查：根据title + chapter + knowledge_point判断是否已存在
                check_sql = """
                SELECT id FROM questions 
                WHERE title = ? AND 
                      (chapter = ? OR (chapter IS NULL AND ? IS NULL)) AND 
                      (knowledge_point = ? OR (knowledge_point IS NULL AND ? IS NULL))
                LIMIT 1
                """
                cursor.execute(check_sql, (title_val, chapter_val, chapter_val, 
                                           knowledge_point_val, knowledge_point_val))
                existing = cursor.fetchone()
                
                if existing:
                    # 题目已存在，跳过插入
                    skipped_count += 1
                    if skipped_count % 10 == 0:
                        print(f"已跳过 {skipped_count} 条重复记录...")
                    continue
                
                # 执行插入
                cursor.execute(insert_sql, values)
                success_count += 1
                
                if success_count % 10 == 0:
                    print(f"已插入 {success_count} 条新记录...")
                    
            except Exception as e:
                error_count += 1
                print(f"插入第 {index+1} 行时出错: {str(e)}")
                print(f"行数据: {row.to_dict()}")
                print(f"插入的值: {values}")
                continue
        
        # 提交事务
        conn.commit()
        
        # 验证插入的数据
        cursor.execute("SELECT COUNT(*) FROM questions")
        total_count = cursor.fetchone()[0]
        print(f"插入后questions表总记录数: {total_count}")
        
        conn.close()
        
        print(f"\n导入完成!")
        print(f"成功插入: {success_count} 条")
        print(f"跳过重复: {skipped_count} 条")
        print(f"失败: {error_count} 条")
        
        if success_count > 0:
            print("数据已成功导入到database.db的questions表中")
            return True
        else:
            if skipped_count > 0:
                print("所有记录均已存在，无新数据需要导入")
            else:
                print("没有成功导入任何数据")
            return False
        
    except Exception as e:
        print(f"导入过程中发生错误: {str(e)}")
        import traceback
        traceback.print_exc()
        return False

if __name__ == "__main__":
    print("开始导入Excel题目到数据库...")
    if import_excel_to_db():
        print("导入成功!")
        sys.exit(0)
    else:
        print("导入失败!")
        sys.exit(1)
