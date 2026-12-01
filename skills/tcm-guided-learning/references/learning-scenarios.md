# 学习场景详细设计

> 四个学习场景的完整交互设计：学生看到什么、AI 做什么、界面怎么动。

## 场景 A：认穴

### 学习闭环

```
看到穴名/不舒服 → 找到穴 → 看定位 → 看主治 → 看古籍依据 → 看下一个穴
```

### AI 行为序列

1. 学生说"合谷在哪" / "手背疼"
2. AI 调 `search_points(q="合谷")` → 拿到 code
3. AI 调 `query_point(code="LI4")` 取数据 → 再调 `show_point(point_code="LI4")` 挂载 3D 视图 + 选中该穴 + 打开卡片 + 聚焦
4. AI 口述：
   - 定位（从 `location.clause` 或 `locationRelations`）
   - 主治（从 `indicationsModern` 或 `keyIndications`）
   - 刺灸（从 `technique`，标出禁忌）
   - 古籍依据（从 `classics.byBook`，说"《甲乙经》卷三记载…"）
5. AI 建议："同经下一个穴是 LI5 阳溪，要看看吗？" 或 "要测一下合谷的位置吗？"

### 界面联动

- `show_point(point_code)` → 只有它带 `_meta.ui.resourceUri`（宿主才会挂载视图）→ `ontoolinput` 派发 `point_selected` → 卡片打开 + 3D 高亮 + 相机聚焦
- `query_point` 不带 meta，宿主不会给它开视图；纯查询绝不动画面
- 如果古籍抽屉已打开，自动滚动到该穴条文

### 收束标志

学生知道：穴在哪（3D + 定位文字）、治什么（主治）、凭什么（古籍/国标出处）。

---

## 场景 B：学一条经

### 学习闭环

```
想学这条经 → 听走向 → 看病候 → 跟着走一遍 → 测一测 → 答错纠正
```

### AI 行为序列

1. 学生说"我想学肺经"
2. AI 调 `query_by_meridian(meridian_id="LU")` 取数据（不开视图）
3. AI 调 `trace_meridian(meridian_id="LU")` → App 挂载视图 + 切到该经 + 播放循行动画
4. AI 口述：
   - 循行走向（从 `course.text`，古文 + 白话解释关键段落）
   - 是动/所生病（从 `channel.text`）
   - 络脉（从 `luo`，如有）
5. 动画结束后 AI 说："肺经 11 个穴，要测一下吗？"
6. AI 调 `start_quiz(topic="meridian", meridian_id="LU")` → App 出**第 1 题**（题池锁定肺经）；
   学生点「下一题」时 App 自己沿肺经继续出题，AI 不需要每答一题就再调一次
7. 学生答错 → 答题条有「看这个穴」可直接揭晓；AI 也可调 `show_point(point_code=target)` 讲解

### 界面联动

- `trace_meridian` → 经络卡弹出 + 循行动画
- `trace_meridian` → 循行动画（经线加粗 + 彗星推进）
- `start_quiz` → 自测模式（`ontoolresult` 消费 `structuredContent.quiz`）

### 收束标志

学生能按走向说出穴位序列、知道是动/所生病。

---

## 场景 C：从病找穴

### 学习闭环

```
有症状/病名 → 辨证（如能） → 查古方 → 查现代证据 → 看配穴原理 → 记住方
```

### AI 行为序列

1. 学生说"腰痛该扎哪"
2. AI 先问："腰痛是急性扭伤还是慢性劳损？有没有下肢放射痛？"（引导辨证，不直接给方）
3. AI 调 `get_combination(disease="腰痛")` → 查古方
4. AI 调 `query_guideline(disease="腰痛")` → 查现代循证指南
5. AI 调 `highlight_points(codes=[..., ...])` → 3D 批量点亮
6. AI 口述：
   - 古方出处（"《针灸大成》治症總要第 X 条：取…")
   - 现代指南推荐（"循证指南推荐取…，GRADE 2B 级证据"）
   - 配穴原理（引用 `principles/` 页面，如"四神聪+安眠属于局部取穴"）
7. AI 说："要点开看看这几个穴吗？"

### 界面联动

- `highlight_points` → 3D 批量高亮
- 学生点结果条里的穴位 → `point_selected`（结果条可点）

### 收束标志

学生记住一组穴和它的出处（古籍+现代指南）。

### 仍余

- 病名列表可搜索但未分组（143 个病名 / 149 方）

---

## 场景 D：复习

### 学习闭环

```
被考住 → 答错 → 看正确答案 → 理解为什么 → 再答对
```

### AI 行为序列

1. 学生说"考考我" 或 "复习一下"
2. AI 判断上下文：
   - 如果刚学完一条经 → 测这条经
   - 如果刚看过几个穴 → 测这几个穴
   - 如果无上下文 → 随机出题
3. AI 调 `start_quiz(topic=<题型>, meridian_id=<当前经> 或 codes=<刚看过的穴>)` → App 出**第 1 题**
   题型按目标选：`location` 练 3D 定位、`meridian` 练归经、`category` 练穴类（五输/原/络/郄）
4. 学生答错 → 答题条「看这个穴」揭晓；AI 也可调 `show_point(point_code=target)` 补充讲解
5. AI 解释："这个穴是 X 经第 N 穴，定位在…，主治…。为什么选这个穴：…"
6. 学生点「下一题」→ App 保持题型、沿该穴所属经络继续出题（AI 不必逐题调用）

### 界面联动

- `start_quiz` → 自测模式（答题条三种题型可切换：定位 / 归经 / 穴类）
- 答错后 `show_point(point_code)` / 「看这个穴」→ 揭晓卡片
- 自测池绑定上下文：AI 入口传 `meridian_id` / `codes`（App 记下题点，后续按该穴所属经络展开）；
  UI 入口用 `buildQuizPool`

### 收束标志

答对率提升、错题被纠正。
