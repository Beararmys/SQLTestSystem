#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
SQL执行引擎
提供安全的SQL执行环境
"""

import sqlite3
import json
import sys
import sqlparse

class SQLExecutor:
    def __init__(self, table_schema, reference_data):
        """
        初始化SQL执行器
        :param table_schema: 表结构SQL
        :param reference_data: 参考数据SQL
        """
        self.conn = sqlite3.connect(':memory:')
        self.conn.row_factory = sqlite3.Row
        self.cursor = self.conn.cursor()
        
        # 执行表结构创建
        try:
            self.cursor.executescript(table_schema)
        except Exception as e:
            raise Exception(f"表结构创建失败: {str(e)}")
        
        # 执行参考数据插入
        if reference_data:
            try:
                self.cursor.executescript(reference_data)
            except Exception as e:
                raise Exception(f"参考数据插入失败: {str(e)}")
    
    def execute(self, sql_statement):
        """
        执行SQL语句
        :param sql_statement: SQL语句
        :return: (success, result, error)
        """
        # SQL安全检查
        if not self._is_safe_sql(sql_statement):
            return False, None, "SQL语句包含不安全的操作（仅允许SELECT查询）"
        
        try:
            self.cursor.execute(sql_statement)
            
            # 获取列名
            columns = [description[0] for description in self.cursor.description] if self.cursor.description else []
            
            # 获取结果
            rows = self.cursor.fetchall()
            
            # 转换为字典列表
            result = []
            for row in rows:
                result.append(dict(zip(columns, row)))
            
            return True, result, None
            
        except sqlite3.Error as e:
            return False, None, f"SQL执行错误: {str(e)}"
        except Exception as e:
            return False, None, f"未知错误: {str(e)}"
    
    def _is_safe_sql(self, sql_statement):
        """
        检查SQL语句是否安全（仅允许SELECT）
        """
        parsed = sqlparse.parse(sql_statement.upper())
        
        for statement in parsed:
            # 检查是否包含危险关键字
            dangerous_keywords = ['DROP', 'DELETE', 'UPDATE', 'INSERT', 'ALTER', 
                                 'CREATE', 'TRUNCATE', 'EXEC', 'EXECUTE']
            
            sql_upper = statement.value.upper()
            for keyword in dangerous_keywords:
                if keyword in sql_upper:
                    # 允许在注释中的关键字
                    if not self._is_in_comment(sql_upper, keyword):
                        return False
        
        return True
    
    def _is_in_comment(self, sql, keyword):
        """
        检查关键字是否在注释中
        """
        # 简单的注释检查
        lines = sql.split('\n')
        for line in lines:
            if keyword in line:
                if '--' in line and line.index('--') < line.index(keyword):
                    continue
                if '/*' in line or '*/' in line:
                    continue
                return False
        return True
    
    def close(self):
        """关闭连接"""
        self.conn.close()

