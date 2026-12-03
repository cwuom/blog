# 当 AI 越来越像许愿机器：一个开发者的自处笔记

2026-12-03

## 引子：一个直觉，牵出一串新闻

写这篇之前，我只是随口问了 Claude 一句：用不了几年，是不是有些非对称加密就会被攻破？

它先给了一个四平八稳的回答：量子计算破解 RSA 的资源估算在快速下降，但短期内还安全。我追问了一句：你是不是搜得不够新？

这一问，翻出了过去几个月里接连发生的几件事：

- 7 月，Anthropic 的 Mythos Preview 用大约 60 小时，对后量子签名方案 HAWK 拿出了更强的攻击（[Anthropic](https://www.anthropic.com/research/discovering-cryptographic-weaknesses)）。
- 9 月，有人让 Claude 把 CADO-NFS 移植到 GPU，分解了 RSA-896，刷新公开纪录（[PostQuantum](https://postquantum.com/security-pqc/rsa-896-factored-claude-gpus/)）。
- 11 月 20 日，Levent Alpöge 和 Claude 合作，发布了黎曼猜想的 Lean 形式化证明，第二天就通过了 Lean 社区的认证（[Scientific American](https://www.scientificamerican.com/article/the-ai-riemann-hypothesis-proof-is-almost-certainly-true-independent-mathematicians-attest/)）。
- 11 月 30 日，Anthropic 又发了四篇格密码论文，给出一个理论上能加速攻击 ML-KEM 背后数学问题的量子算法（[Quartz](https://qz.com/anthropic-claude-post-quantum-encryption-theoretical-crack-120126)）。

去年 12 月，Weishu 写过一篇[《AI 时代，何以自处？》](https://weishu.me/2025/12/08/How-should-we-position-ourselves-in-the-AI-era/)。他认为人还握着品味、非线性的上下文知识和共情这几样东西。

一年后再看，AI 的边界又往外推了一大截。这篇算是我的续写：在一台越来越像许愿机器的 AI 面前，一个普通开发者该怎么站。

## AI 已经走到哪一步：可信与理解开始分家

现代密码学的安全，很大一部分建立在一个经验证据上：聪明人攻了很多年，没攻下来。现在，攻击者里多了 AI。

HAWK 是个很好的例子。人类专家审了两年多，Mythos Preview 花了约 60 小时、大约 10 万美元的 API 费用，就找到了更强的攻击（[The Decoder](https://the-decoder.com/anthropic-says-its-mythos-model-found-vulnerabilities-in-cryptographic-algorithms-that-secure-the-internet/)）。几个月后，HAWK 退出了 NIST 的评选。

11 月底那篇格密码论文要冷静看。它是量子算法，加速只在维度变大时出现；在 ML-KEM-512 这样的实际参数下，外部审查组估计连 2^1000 次量子运算都不够（[Hive Security](https://hivesecurity.gitlab.io/blog/anthropic-lattice-papers-ml-kem-margin-2026/)）。现役系统没事，但大家对结构化格的长期信心被敲了一下。

RSA-896 则是工程上的胜利，不是算法突破。从 896 位到 2048 位，工作量还要再乘大约 350 亿倍；但按 Cognition 的 Eric Lu 估算，超大规模云厂商分解 RSA-1024 的成本约 3000 万美元。RSA-1024 已经从“理论上不安全”变成了“有钱就能做”。

至于我的那个直觉，修正后应该是：RSA 和 ECC 被量子计算破掉，是“什么时候”的问题；而几年之内更可能先出事的，是某个新方案被 AI 找到漏洞。

黎曼猜想那件事更让我在意。证明最初是 175,187 个 Lean 文件、约 1700 万行代码，宣布第二天，Lean FRO 和 Mathlib Initiative 就确认陈述和证明都正确（[Wikipedia](https://en.wikipedia.org/wiki/Alp%C3%B6ge%27s_proof_of_the_Riemann_hypothesis)）。五天后，Luke Sernau 把它压到约 7.6 万行。

但到今天，期刊上还没有一份完整、人能读的版本。Clay 研究所也还没决定要不要颁奖，所长说奖项规则是在没有 AI 的年代定的（[BBC 报道摘要](https://www.resultsense.com/news/2026-12-02-clay-institute-riemann-prize-ai-proof/)）。

以前也有电脑辅助证明。四色定理靠电脑穷举，开普勒猜想靠形式化验证，但关键想法都是人想的。这次不一样：一部分关键想法来自 AI，而人类还没消化。

**我们第一次大规模地拥有了一个“机器担保正确、但人还没理解”的重大真理。**

## 概率机器凭什么这么强

大模型每一步输出的，确实是“下一个词”的概率分布。但说它“只是概率机器”，问题出在“只是”两个字上。概率是它的输出格式，不是它内部在做的事。

要预测得准，就得理解这段文字是怎么来的。侦探小说最后一句“凶手就是\_\_\_”，想填对这个空，你得真的读懂整个案子。预测一份证明的下一行，也得明白这个证明在干什么。

可解释性研究也看到了内部结构。Anthropic 2025 年的工作发现，模型写押韵诗时会先想好行尾的韵脚，再组织整句；回答“达拉斯所在州的首府”时，内部会先出现“德克萨斯”，再得到“奥斯汀”。

真正让它强大的，是“概率机器 + 确定的检验器”这个组合。单次输出可能是错的，但它可以大量尝试，再交给 Lean 这样绝对严格的检查器去筛。8 月那次零点比例的研究，模型提出了 600 多个初始想法，调度了约 60 个子代理（[arXiv](https://arxiv.org/pdf/2609.35719)）。

**概率负责探索，逻辑负责把关**。黎曼猜想证明可信，不是因为 AI 大概是对的，而是因为 Lean 逐步检查过了。这也是 AI 在数学和写代码上进步最快的原因：这两个领域，对错能被自动判定。

反过来，“概率机器”也点中了它真实的弱点：它倾向于生成“看起来最合理”的东西，而合理不等于正确。我那次追问“你是不是搜得不够新”，就是一次人工检验。

## Scaling Law 不是下一个摩尔定律

人的努力未必有回报，AI 却有 Scaling Law：砸钱、喂数据，能力就涨。我一度觉得，这是下一个摩尔定律。

但 Scaling Law 是幂律。算力每翻 10 倍，误差才降一个固定的幅度；想要线性的进步，投入就得指数增长。

这几年也确实是这么砸的。按 [Epoch AI](https://epoch.ai/data/trends) 的统计，2020 年以来前沿模型的训练算力每年约为上一年的 5 倍，训练成本每年涨到 3.5 倍，用电需求每年翻一番。算法的改进同样重要：达到同样效果所需的算力，每年降到约三分之一。

关键区别在于方向。**摩尔定律说的是“同样的东西越来越便宜”**，靠的是晶体管还能缩小，它撑了大约 50 年。**Scaling Law 说的是“投入越多效果越好”**，它本身不让任何东西变便宜。

所以这个关系本身可能会长期成立，但“每年 5 倍投入”的趋势，不可能撑 50 年。没有哪个经济体能让一项支出每年翻几倍、连翻几十年。

先撞上的，是现实世界的三堵墙：

- **电力**：数据中心用电需求每年增长约 19%，电网只有约 2%（[Fortune](https://fortune.com/2026/11/22/ai-data-centers-power-grid-capacity/)）。钱可以很快到位，输电线不行。
- **数据**：Epoch 估算人类公开文本约 300 万亿 token，会在 2026 到 2032 年间被用完（[Epoch AI](https://epoch.ai/blog/will-we-run-out-of-data)）。合成数据目前只在数学、代码这类能自动验证的领域稳定有效。
- **资金**：成本每年乘 3.5，用不了几年，单次训练的账单连巨头也得掂量。

我的判断是：2030 年前后，单纯堆资源的增速会明显放缓。之后的进步会更多来自算法效率、检验器，以及 AI 帮忙做 AI 研究。

最大的变数是：如果 AI 强到能帮人造出更好的芯片、找到更便宜的能源，这些墙可能会被它自己推开。这一点，现在谁也说不准。

## 学习还低效吗

有一阵子，我越来越觉得学习是件低效的事。AI 连黎曼猜想都能做出来，它已经很像一台许愿机器。

后来我发现，恰恰是上面这些事，说明了许愿也需要本事。

**先得知道该许什么愿**。黎曼猜想那次，许愿的是 Alpöge，一个从学生时代起就把它当成几十年目标、把相关数学工具学遍了的人。是他定的方向，也是他看出了 Claude 提的 √X 链长有价值。

对比 8 月那次：一位没受过数学训练的员工让模型自己“认真试一下”，得到的是一个部分结果，不是证明。两次用的模型不同，不能全归因于人，但“谁在许愿”显然重要。

**还得看得出愿望有没有实现**。Lean 能保证证明没错，但“证的是不是黎曼猜想”，仍然要懂行的人去核对陈述。我追问“搜得不够新”，靠的也是自己听说过的一点消息。**你的知识，就是你的检验器**。

人的学习效率其实高得惊人。一个孩子到十岁左右，听到读到的词大概是一亿的量级；大模型训练用的是十万亿 token 以上。人脑功耗约 20 瓦，数据中心动辄吉瓦级。

变的是学什么。死记硬背的事实、语法细节、套公式的熟练度，AI 随叫随到；更值得学的是：

- **概念和直觉**：知道一个东西大概是怎么回事，才能判断 AI 的回答靠不靠谱。
- **提问**：同一个 AI，会问和不会问的人，拿到的东西差很远。
- **验证**：知道去哪里查、怎么测、怎么对答案。

Scaling Law 对人的启示也在这里：进步来自“大量练习 + 准确的反馈”。只埋头努力、没有反馈，回报确实很差；每一步都知道对不对，回报会很明显。AI 不是学习的替代品，是迄今为止最好的老师。

## 带着 AI 去工作

企业对 AI 的态度很分裂。Google 从 2026 年下半年起，在“代码理解”这一轮面试里开放自家的 Gemini（[Entrepreneur](https://www.entrepreneur.com/business-news/google-is-testing-a-new-rule-transform-job-interviews)）；但多数老牌大厂、量化公司和金融、国防类雇主，面试仍然不让用 AI（[techinterview.org](https://www.techinterview.org/post/3233474910/using-ai-tools-tech-interviews-2026-canon/)）。

亚洲企业尤其偏爱手写和笔试。我想到的原因有这几层：

1. **考试文化**：同一张卷子、同样的时间，被默认为最公平。台湾有些公司的笔试甚至会考排列组合、二元一次方程这类国高中数学（[GoodJob 面经](https://www.goodjob.life/job-titles/軟體工程師/interview-experiences?p=63)）。
2. **规模**：校招动辄几万人，考卷是最便宜、最好比较的筛子。
3. **防作弊**：戴耳机让 AI 实时听题、生成答案，已经让电话面试几乎失去意义（[36氪](https://www.36kr.com/p/3876467286293384)）。
4. **招潜力，进来再培养**：考的是基础和学习能力，而不是作品。
5. **产业和保密**：半导体、硬件和嵌入式对基础要求高，代码也往往不能发给外部 AI。

但“手写”本身也在变。Codility 今年 10 月推出的面试功能，会在候选人的 AI 工具里埋一条看不见的指令，让它故意写错，再看你有没有检查出来（[凤凰网](https://i.ifeng.com/c/8xAMd0UvpSK)）。考点正在从“你能不能写”，变成“你能不能判断 AI 写得对不对”。

更大的趋势是：用得越来越多，信任却没跟上。Stack Overflow 2026 年的调查里，将近一半开发者只在能轻松验证时才信 AI 的输出，敢把重要决定交给它的只有 6.6%（[IT Brief](https://itbrief.com.au/story/stack-overflow-survey-shows-developers-trust-ai-with-caveats)）。美国公众里，担忧多过期待的占 52%（[Pew](https://www.pewresearch.org/short-reads/2026/08/18/young-adults-in-the-us-are-increasingly-wary-of-ai-concerned-it-will-take-jobs.md)）。

所以接纳会按“能不能验证”分层：写代码、做数学这类能自动验证的事接纳得最快；医疗、法律、招聘这类验证成本高、出错代价大的事，会慢得多，也会带上规则和问责。

这让我更确定一种做法：**会用、会验证、会披露**。我给 LLVM 提的第一个 PR 就是这么做的：写明用了 AI 辅助，配上修复前失败、修复后通过的测试，当天就被代码负责人合并了（[#247947](https://github.com/llvm/llvm-project/pull/247947)）。规则收紧时它合规，规则放宽时它高效。

## 结语：何以自处

Weishu 说人还剩品味、非线性知识和共情。这一年的事让我想再加一条：**检验**。AI 越强，“判断它对不对”就越值钱。

给自己定几条原则：

1. **把 AI 当生成器，把自己当检验器**。它负责多想、多写，我负责测试、核对和拍板。
2. **学概念、学提问、学验证，而不是背答案**。答案 AI 随叫随到，判断力不会。
3. **留在“理解”这一环里**。机器能担保一件事是对的，不代表我懂了它为什么对。离开 AI，我要能讲清自己代码里的每一个关键决定。
4. **用了 AI，就说出来**。披露不丢人，藏着才会在规则收紧时变成问题。
5. **保持怀疑**。对 AI、对新闻，也对这篇文章。最有价值的那句话，往往是“你是不是搜得不够新”。

如果有一天，AI 既能许愿，又能验收，人还剩下什么？

**我暂时的答案是：决定许什么愿，以及弄懂它为什么实现了。**

## 参考

- Weishu，[《AI 时代，何以自处？》](https://weishu.me/2025/12/08/How-should-we-position-ourselves-in-the-AI-era/)
- Anthropic，[Discovering cryptographic weaknesses with Claude](https://www.anthropic.com/research/discovering-cryptographic-weaknesses)
- Hive Security，[Anthropic's Lattice Papers: A Smaller Margin Under ML-KEM and ML-DSA](https://hivesecurity.gitlab.io/blog/anthropic-lattice-papers-ml-kem-margin-2026/)
- PostQuantum，[RSA-896 Factored With Claude on Spare GPUs](https://postquantum.com/security-pqc/rsa-896-factored-claude-gpus/)
- Physics World，[New findings shorten the road to cryptographically relevant quantum computers](https://physicsworld.com/?p=128422)
- Wikipedia，[Alpöge's proof of the Riemann hypothesis](https://en.wikipedia.org/wiki/Alp%C3%B6ge%27s_proof_of_the_Riemann_hypothesis)
- Michael Rubinstein，[Alpöge/Claude proof of the Generalized Riemann Hypothesis](https://www.math.uwaterloo.ca/~mrubinst/alpoge_claude_grh/)
- Epoch AI，[Trends in AI](https://epoch.ai/data/trends)、[Will we run out of data?](https://epoch.ai/blog/will-we-run-out-of-data)
- Fortune，[Data center power demand is growing 19% a year. The grid is growing 2%](https://fortune.com/2026/11/22/ai-data-centers-power-grid-capacity/)
- Stack Overflow，[2026 Developer Survey](https://stackoverflow.blog/2026/10/06/the-results-of-the-2026-developer-survey-are-here/)
- Gallup，[Americans cool toward AI](https://news.gallup.com/poll/712751/americans-cool-toward-ai.aspx)
