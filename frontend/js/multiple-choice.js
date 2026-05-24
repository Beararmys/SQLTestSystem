// 选择题组件
class MultipleChoiceComponent {
    constructor(question) {
        this.question = question;
        this.selectedOption = null;
        this.isSubmitted = false;
        this.isCorrect = false;
        this.container = null;
    }

    render(containerId) {
        const container = document.getElementById(containerId);
        if (!container) {
            console.error(`容器 ${containerId} 未找到`);
            return;
        }

        this.container = container;
        this.container.innerHTML = '';

        // 解析选项
        let options = [];
        try {
            options = JSON.parse(this.question.options || '[]');
        } catch (e) {
            console.error('解析选项失败:', e);
            options = [];
        }

        // 创建选择题界面
        const html = `
            <div class="multiple-choice-container">
                <div class="question-description">${this.question.description || ''}</div>
                
                <div class="options-container" id="optionsContainer">
                    ${options.map(option => `
                        <div class="option-item" data-value="${option.label}">
                            <input type="radio" 
                                   id="option_${option.label}" 
                                   name="multiple_choice" 
                                   value="${option.label}">
                            <label for="option_${option.label}">
                                <span class="option-label">${option.label}.</span>
                                <span class="option-text">${option.text}</span>
                            </label>
                        </div>
                    `).join('')}
                </div>

                <div class="result-box" id="resultBox" style="display: none;"></div>
            </div>
        `;

        this.container.innerHTML = html;

        // 绑定选项选择事件
        this.bindEvents();
    }

    bindEvents() {
        const container = this.container.querySelector('.options-container');
        if (!container) return;
        
        console.log('绑定选择题选项事件（使用事件委托）');
        
        // 使用事件委托处理选项点击
        container.addEventListener('click', (e) => {
            const optionItem = e.target.closest('.option-item');
            if (!optionItem) return;
            
            const radioInput = optionItem.querySelector('input[type="radio"]');
            if (!radioInput) return;
            
            // 如果已经选中，不重复处理
            if (radioInput.checked) return;
            
            // 移除其他选项的选中样式
            const allOptionItems = container.querySelectorAll('.option-item');
            allOptionItems.forEach(item => {
                item.classList.remove('selected');
            });
            
            // 添加当前选项的选中样式
            optionItem.classList.add('selected');
            
            // 设置选中状态
            radioInput.checked = true;
            this.selectedOption = radioInput.value;
            console.log(`选项点击: ${this.selectedOption}`);
            
            // 触发change事件
            const changeEvent = new Event('change', { bubbles: true });
            radioInput.dispatchEvent(changeEvent);
            
            this.updateSubmitButtonState();
        });
        
        // 仍然监听radio的change事件作为备份
        const optionInputs = this.container.querySelectorAll('input[type="radio"]');
        optionInputs.forEach(input => {
            input.addEventListener('change', (e) => {
                console.log(`radio change事件: ${e.target.value}`);
                this.selectedOption = e.target.value;
                this.updateSubmitButtonState();
            });
        });
    }

    getSelectedOption() {
        return this.selectedOption;
    }

    showResult(isCorrect, explanation, selectedOption) {
        const resultBox = this.container.querySelector('#resultBox');
        if (!resultBox) return;

        resultBox.style.display = 'block';
        resultBox.className = isCorrect ? 'result-box success' : 'result-box error';

        if (isCorrect) {
            resultBox.innerHTML = `
                <h4>✓ 答案正确！</h4>
                <p>您选择了选项 <strong>${selectedOption}</strong></p>
                ${explanation ? `<p><strong>解析：</strong>${explanation}</p>` : ''}
            `;
        } else {
            resultBox.innerHTML = `
                <h4>✗ 答案错误</h4>
                <p>您选择了选项 <strong>${selectedOption}</strong></p>
                ${explanation ? `<p><strong>解析：</strong>${explanation}</p>` : ''}
                <p>请重新选择答案</p>
            `;
        }

        // 禁用所有选项
        const optionInputs = this.container.querySelectorAll('input[type="radio"]');
        optionInputs.forEach(input => {
            input.disabled = isCorrect;
        });

        this.isSubmitted = true;
        this.isCorrect = isCorrect;
    }

    reset() {
        this.selectedOption = null;
        this.isSubmitted = false;
        this.isCorrect = false;

        const resultBox = this.container.querySelector('#resultBox');
        if (resultBox) {
            resultBox.style.display = 'none';
            resultBox.innerHTML = '';
        }

        const optionInputs = this.container.querySelectorAll('input[type="radio"]');
        optionInputs.forEach(input => {
            input.checked = false;
            input.disabled = false;
        });

        // 移除所有选项的选中样式
        const allOptionItems = this.container.querySelectorAll('.option-item');
        allOptionItems.forEach(item => {
            item.classList.remove('selected');
        });

        this.updateSubmitButtonState();
    }

    updateSubmitButtonState() {
        // 这个函数由主控制器调用，用于更新提交按钮状态
        const hasSelection = this.selectedOption !== null;
        const canSubmit = hasSelection && !this.isCorrect;
        console.log(`选择题状态更新: 已选择=${hasSelection} (${this.selectedOption}), 可提交=${canSubmit}`);
        
        // 触发自定义事件，通知主控制器更新按钮状态
        const event = new CustomEvent('multipleChoiceSelectionChange', {
            detail: {
                hasSelection,
                canSubmit,
                selectedOption: this.selectedOption
            }
        });
        document.dispatchEvent(event);
    }

    validate() {
        if (!this.selectedOption) {
            return { valid: false, message: '请选择一个答案' };
        }
        return { valid: true, data: this.selectedOption };
    }
}

// 导出组件
if (typeof module !== 'undefined' && module.exports) {
    module.exports = MultipleChoiceComponent;
}
