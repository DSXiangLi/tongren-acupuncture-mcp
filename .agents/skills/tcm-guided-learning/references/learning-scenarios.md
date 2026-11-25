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
3. AI 调 `query_point(code="LI4", present=true)` → App 打开卡片 + 3D 聚焦
4. AI 口述：
   - 定位（从 `location.clause` 或 `locationRelations`）
   - 主治（从 `indicationsModern` 或 `keyIndications`）
   - 刺灸（从 `technique`，标出禁忌）
   - 古籍依据（从 `classics.byBook`，说"《甲乙经》卷三记载…"）
5. AI 建议："同经下一个穴是 LI5 阳溪，要看看吗？" 或 "要测一下合谷的位置吗？"

### 界面联动

- `query_point(present=true)` → `ontoolinput` 的 `point_selected` → 卡片打开 + 3D 高亮 + 相机聚焦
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
2. AI 调 `query_by_meridian(meridian_id="LU", present=true)` → App 打开经络卡
3. AI 调 `trace_meridian(meridian_id="LU")` → App 播放循行动画
4. AI 口述：
   - 循行走向（从 `course.text`，古文 + 白话解释关键段落）
   - 是动/所生病（从 `channel.text`）
   - 络脉（从 `luo`，如有）
5. 动画结束后 AI 说："肺经 11 个穴，要测一下吗？"
6. AI 调 `start_quiz(topic="meridian")` → App 出题
7. 学生答错 → AI 调 `query_point(code=target, present=true)` → App 揭晓 + AI 解释

### 界面联动

- `query_by_meridian(present=true)` → 经络卡弹出
- `trace_meridian` → 循行动画（经线加粗 + 彗星推进）
- `start_quiz` → 自测模式（需要前端 I9 修复：ontoolinput 补 case）

### 收束标志

学生能按走向说出穴位序列、知道是动/所生病。

### 当前断点（需 I9/I10 修复）

- `start_quiz` 前端不消费（I9）→ Prompt 出题后界面不动
- 循行不能单步/暂停续播（I10）→ 学生想停在某个穴想一想，只能重头

---

## 场景 C：从病找穴

### 学习闭环

```
有症状/病名 → 辨证（如能） → 查古方 → 查现代证据 → 看配穴原理 → 记住方
```

### AI 行为序列

1. 学生说"失眠该扎哪"
2. AI 先问："失眠是什么情况？入睡困难还是早醒？"（引导辨证，不直接给方）
3. AI 调 `get_combination(disease="失眠")` → 查古方
4. AI 调 `query_guideline(disease="失眠")` → 查现代循证指南
5. AI 调 `highlight_points(codes=[..., ...])` → 3D 批量点亮
6. AI 口述：
   - 古方出处（"《针灸大成》治症總要第 X 条：取…")
   - 现代指南推荐（"循证指南推荐取…，GRADE 2B 级证据"）
   - 配穴原理（引用 `principles/` 页面，如"四神聪+安眠属于局部取穴"）
7. AI 说："要点开看看这几个穴吗？"

### 界面联动

- `highlight_points` → 3D 批量高亮（当前已工作）
- 学生点结果条里的穴位 → `point_selected`（需 I11 修复：结果条可点）

### 收束标志

学生记住一组穴和它的出处（古籍+现代指南）。

### 当前断点（需 I11/I15/I18 修复）

- AI 结果条不可点（I11）→ 说了 4 个穴，学生找不到是哪 4 个
- 病名 149 条平铺不可搜（I15）→ 学生在浏览里找不到目标病名
- 配伍穴点击替换卡片、整方高亮丢失（I18）→ 点进去看一个穴，方没了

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
3. AI 调 `start_quiz(topic=<context>)` → App 出题
4. 学生答错 → AI 调 `query_point(code=target, present=true)` → App 揭晓
5. AI 解释："这个穴是 X 经第 N 穴，定位在…，主治…。为什么选这个穴：…"
6. AI 说："继续下一题吗？"

### 界面联动

- `start_quiz` → 自测模式（需 I9 修复）
- 答错后 `query_point(present=true)` → 揭晓卡片（需 I3 修复：答错有纠正）
- 自测池绑定上下文（需 I2 修复：不固定 30 穴）

### 收束标志

答对率提升、错题被纠正。

### 当前断点（需 I2/I3/I9/I17 修复）

- 自测池固定 30 穴（I2）→ 学完肺经无法只测肺经
- 答错无纠正（I3）→ 不知道对的位置在哪
- start_quiz 前端不消费（I9）→ AI 出题界面不动
- 点空白算答错（I17）→ 手滑被扣分
