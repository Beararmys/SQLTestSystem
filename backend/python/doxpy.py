import spacy
import networkx as nx
from transformers import pipeline
from sentence_transformers import SentenceTransformer, util
import re
from typing import List, Dict, Tuple
import numpy as np
import torch
import warnings
import os

warnings.filterwarnings("ignore", category=UserWarning, module="torch.cuda")

# 优先GPU
device = 'cuda' if torch.cuda.is_available() else 'cpu'
print(f"PyTorch 版本: {torch.__version__}, 设备: {device}")

# 禁用 Xet
os.environ['HF_HUB_DISABLE_XET'] = '1'
print("Xet Storage 已禁用")

try:
    nlp = spacy.load("zh_core_web_sm")
    print("spaCy 中文模型加载成功")
except OSError:
    print("错误: zh_core_web_sm 未安装。运行 'python -m spacy download zh_core_web_sm'")
    exit(1)

# 优先 BGE-M3，fallback mpnet
try:
    embedder = SentenceTransformer('BAAI/bge-m3', device=device)
    print("句子嵌入模型加载成功 (BGE-M3)")
except Exception as e:
    print(f"BGE-M3 加载失败 ({e})，切换备用 mpnet...")
    embedder = SentenceTransformer('sentence-transformers/paraphrase-multilingual-mpnet-base-v2', device=device)
    print("句子嵌入模型加载成功 (备用 mpnet)")


class SimplifiedDoXCalculator:
    def __init__(self):
        self.knowledge_graph = nx.DiGraph()
        # self.archetypes = [
        #     "什么", "为什么", "如何", "什么时候", "哪里", "谁", "多少",
        #     "什么原因", "什么效果", "如果", "为什么不", "什么影响", "如何避免", "什么风险", "如何优化",
        #     "为什么选择", "什么替代", "如何实现"
        # ]
        self.archetypes = [
            "为什么掌握概率低", "如何满足强化条件", "前置知识要求是什么", "次弱知识点价值如何",
            "试题库筛选权重含义", "难度过滤IRT参数作用", "预估正确率计算方法", "最近发展区目标实现",
            "概率提升原因是什么", "性价比路径为什么最高", "多表连接强化方法", "子查询巩固效果",
            "历史作答影响筛选", "锁定ID#187标准", "权重≥0.7覆盖原则", "诊断模型评估过程",
            "强化路径优化建议", "如果不做概率变化"
        ]
        self.archetype_weights = {
            arch: 1.4 if arch in ["为什么", "如何", "如果", "什么原因", "什么影响", "为什么选择"] else 1.0 for arch in
            self.archetypes}
        self.qa_pipeline = pipeline("question-answering", model="distilbert-base-uncased-distilled-squad",
                                    device=0 if device == 'cuda' else -1)

    def extract_triplets(self, text: str) -> List[Tuple[str, str, str]]:
        doc = nlp(text)
        triplets = []
        for sent in doc.sents:
            subj = [token.text for token in sent if token.dep_ in ["nsubj", "nsubjpass"]]
            obj = [token.text for token in sent if token.dep_ in ["dobj", "attr", "pobj"]]
            verbs = [token.text for token in sent if token.pos_ == "VERB"]
            if subj and verbs and obj:
                triplets.append((subj[0] if subj else "未知", verbs[0], obj[0] if obj else "未知"))
            entities = [ent.text for ent in sent.ents]
            for i in range(len(entities) - 1):
                triplets.append((entities[i], "关联", entities[i + 1]))
        unique_triplets = list(set(triplets))
        print(f"提取到 {len(unique_triplets)} 个三元组")
        return unique_triplets

    def build_knowledge_graph(self, triplets: List[Tuple[str, str, str]]):
        self.knowledge_graph.clear()
        for subj, pred, obj in triplets:
            self.knowledge_graph.add_edge(subj, obj, relation=pred)
        print(f"知识图谱节点数: {self.knowledge_graph.number_of_nodes()}")

    def extract_aspects(self, text: str) -> List[str]:
        doc = nlp(text)
        aspects = set()
        for ent in doc.ents:
            if len(ent.text) > 1 and not ent.text.isdigit():
                aspects.add(ent.text)
        keywords = re.findall(r'[\u2018\u2019]([^\u2018\u2019]+)[\u2018\u2019]', text)
        aspects.update(keywords)
        prob_patterns = re.findall(r'[\u2018\u2019]([^\u2018\u2019]+)[\u2018\u2019]\s*\（掌握概率[0-9.]+\)', text)
        aspects.update(prob_patterns)
        weight_patterns = re.findall(r'[\u2018\u2019]([^\u2018\u2019]+)[\u2018\u2019]\s*\（权重[≥>=][0-9.]+\)', text)
        aspects.update(weight_patterns)
        aspects = [a.strip() for a in aspects if len(a) > 1 and not a.isdigit()]
        aspects = aspects[:6]
        print(f"提取到 {len(aspects)} 个方面: {aspects}")
        return aspects

    def generate_archetypal_questions(self, aspects: List[str]) -> List[str]:
        questions = []
        variants = ["", "低？", "高？"]
        for aspect in aspects:
            for arch in self.archetypes:
                for var in variants:
                    q = f"{arch} {aspect}{var}"
                    questions.append(q)
        print(f"生成 {len(questions)} 个原型问题 (含变体)")
        return questions

    def retrieve_answers(self, questions: List[str], text: str) -> Dict[str, List[str]]:
        sentences = [sent.text.strip() for sent in nlp(text).sents]
        batch_size = 32 if device == 'cuda' else 8
        sentence_embeddings = embedder.encode(sentences, batch_size=batch_size, device=device)
        answers = {}
        threshold = 0.05
        for q in questions:
            q_emb = embedder.encode(q, device=device)
            similarities = util.cos_sim(q_emb, sentence_embeddings)[0]
            top_idx = np.argsort(similarities)[-5:]
            answers[q] = [sentences[i] for i in top_idx if similarities[i] > threshold]
        return answers

    def compute_cumulative_pertinence(self, question: str, answers: List[str]) -> float:
        if not answers:
            return 0.0
        q_emb = embedder.encode(question, device=device)
        a_embs = embedder.encode(answers, batch_size=len(answers), device=device)
        pertinences = util.cos_sim(q_emb, a_embs)[0]
        arch = question.split()[0]
        weight = self.archetype_weights.get(arch, 1.0)
        return float(np.mean(pertinences.cpu().numpy())) * weight

    def compute_dox(self, text: str) -> float:
        triplets = self.extract_triplets(text)
        self.build_knowledge_graph(triplets)
        aspects = self.extract_aspects(text)
        questions = self.generate_archetypal_questions(aspects)
        answers_dict = self.retrieve_answers(questions, text)
        total_pertinence = 0
        count = 0
        for q, ans_list in answers_dict.items():
            pert = self.compute_cumulative_pertinence(q, ans_list)
            total_pertinence += pert
            if ans_list:
                count += 1
        dox_score = total_pertinence / len(questions) if questions else 0
        print(f"覆盖问题数: {count}/{len(questions)}")
        return dox_score


# 示例使用（您的原文本）
if __name__ == "__main__":
    import argparse
    import json
    import sys
    
    # 添加命令行参数支持
    parser = argparse.ArgumentParser(description='计算文本的DoX(Degree of Explainability)分数')
    parser.add_argument('--text', type=str, help='要计算DoX分数的文本内容')
    parser.add_argument('--interactive', action='store_true', help='交互模式')
    args = parser.parse_args()
    
    calculator = SimplifiedDoXCalculator()
    
    if args.text:
        # 命令行模式：计算单个文本的DoX分数并输出JSON
        try:
            dox = calculator.compute_dox(args.text)
            result = {
                'dox_score': float(dox),
                'text_length': len(args.text),
                'success': True
            }
            print(json.dumps(result, ensure_ascii=False))
            sys.exit(0)
        except Exception as e:
            error_result = {
                'dox_score': 0.5,
                'error': str(e),
                'success': False
            }
            print(json.dumps(error_result, ensure_ascii=False))
            sys.exit(1)
    elif args.interactive:
        # 交互模式
        text = input('输入内容，回车终止：')
        while text:
            dox = calculator.compute_dox(text)
            print(f"DoX 分数: {dox:.4f} (解释性度量，0-1之间，越高越好；优先GPU完成)")
            text = input('输入内容，回车终止：')
    else:
        # 默认示例
        input_text = """系统当前选题决策过程如下：1）当前诊断显示你最弱且可立即强化知识点为'多表连接（JOIN）'（掌握概率0.38），其前置知识'单表查询与过滤'已达0.92，满足强化条件。2）次弱知识点为'子查询（EXISTS/NOT EXISTS）'（0.51），同样具备强化价值。3）系统在试题库中筛选同时覆盖'多表连接（权重≥0.7）'且次要覆盖'子查询'的题目，共筛选出41道。4）进一步按难度过滤：要求模型（基于你历史作答的IRT参数）预估你在该题上的正确概率在0.45-0.60区间，最终锁定ID#187（预估正确率0.49）。因此系统为你推送此题，目标是让你在最近发展区内重点强化多表连接，同时顺带巩固子查询。目前你的连接掌握概率0.38→做对后预计提升至0.48-0.55，属于最高性价比强化路径。"""
        dox = calculator.compute_dox(input_text)
        print(f"DoX 分数: {dox:.4f} (解释性度量，0-1之间，越高越好；Pip GPU完成)")