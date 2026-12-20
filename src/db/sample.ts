import type { Bank, Question } from '../types/quiz'

export const sampleName = '示例题库：数学与计算机基础'
export const sampleDescription = '涵盖单选、多选、判断和简答四种题型。'
export function isSample(bank: Bank) {
  return bank.name === sampleName && bank.description === sampleDescription
}

const options = (...texts: string[]) => texts.map((text, i) => ({ key: 'ABCD'[i], text }))

export function sampleQuestions(bankId: number, createdAt: number): Question[] {
  const base = { bankId, createdAt, isFavorite: false, wrongCount: 0, consecutiveCorrect: 0 }
  return [
    {
      ...base, type: 'single',
      stem: '计算下列定积分的值。\\[\n\\int_0^1 \\frac{2x}{1+x^2}\\,\\mathrm{d}x\n\\]',
      options: options('$\\tfrac{1}{2}$', '$\\ln 2$', '$1$', '$\\tfrac{\\pi}{4}$'),
      answer: ['B'],
      officialExplanation: '令 $u=1+x^2$，则 $\\mathrm{d}u=2x\\,\\mathrm{d}x$。上下限依次变为 $1$ 和 $2$，所以\\[\\int_1^2\\frac{1}{u}\\,\\mathrm{d}u=\\left.\\ln u\\right|_1^2=\\ln 2.\\]',
    },
    {
      ...base, type: 'multiple',
      stem: '已知矩阵 \\(A=\\begin{pmatrix}2 & 1\\\\0 & 2\\end{pmatrix}\\)，下列说法正确的有哪几项？',
      options: options('行列式 $\\det A=4$', '$A$ 是可逆矩阵', '$A$ 有两个不同的特征值', '$(A-2I)^2=0$'),
      answer: ['A', 'B', 'D'],
      officialExplanation: '上三角矩阵的行列式是对角元之积，故 $\\det A=4\\ne0$，矩阵可逆。特征多项式为 $(\\lambda-2)^2$，只有一个不同的特征值。直接相乘可得\\[(A-2I)^2=\\begin{pmatrix}0&1\\\\0&0\\end{pmatrix}^{2}=\\begin{pmatrix}0&0\\\\0&0\\end{pmatrix}.\\]',
    },
    {
      ...base, type: 'judge',
      stem: '在含有 $n$ 个元素的升序数组中，即使存在重复元素，二分查找判断目标值是否存在的最坏时间复杂度仍为 $O(\\log n)$。',
      options: options('正确', '错误'), answer: ['A'],
      officialExplanation: '每次与中间元素比较后，要么找到目标，要么把候选区间至少缩小一半。重复元素不影响这一过程。注意题目只要求判断是否存在，无需枚举所有匹配位置。',
    },
    {
      ...base, type: 'short',
      stem: '一个栈初始为空，依次执行 **入栈 3、入栈 5、出栈、入栈 7、出栈、出栈**。写出出栈序列，并解释原因。',
      answer: ['出栈序列为 **5、7、3**。栈遵循后进先出原则，每次出栈都取走当前栈顶的元素。'],
      officialExplanation: '从栈底到栈顶观察，三次出栈前的状态分别为 $[3,5]$、$[3,7]$ 和 $[3]$。可按序列与原因两项核对。',
    },
    {
      ...base, type: 'single',
      stem: '一个公平硬币独立抛掷 $4$ 次。已知至少有一次出现正面，恰好出现两次正面的概率是多少？',
      options: options('$\\frac{1}{4}$', '$\\frac{3}{8}$', '$\\frac{2}{5}$', '$\\frac{1}{2}$'),
      answer: ['C'],
      officialExplanation: '去掉全部为反面的情况，剩下 $2^4-1=15$ 种等可能的序列。恰有两次正面对应 $\\binom{4}{2}=6$ 种，所以条件概率为 $6/15=2/5$。',
    },
    {
      ...base, type: 'multiple',
      stem: '设 $f(x)=x^3-3x$。下列关于函数单调性与极值的表述中，哪些正确？',
      options: options('在 $(-\\infty,-1)$ 上单调递增', '在 $(-1,1)$ 上单调递增', '$x=-1$ 是极大值点', '函数在实数域内有最小值'),
      answer: ['A', 'C'],
      officialExplanation: '由 $f^{\\prime}(x)=3(x-1)(x+1)$ 的符号可知，函数先增、后减、再增。在 $x=-1$ 处导数由正变负。由于 $x\\to-\\infty$ 时 $f(x)\\to-\\infty$，函数没有全局最小值。',
    },
  ]
}
