# JD 采集器 v3.0 调试状态

## 更新时间
2026-03-19

## 当前结论
批量采集队列问题已经修复，剩余重点是商品详情页里两个字段的稳定性：
- `afterSales`
- `comments`

本轮已经在 `content-scripts/product-collector.js` 中补了一套新的 V2 采集链路，并且主流程已经切换过去。

## 本轮新增的 V2 逻辑
### 售后保障
- `ensureAfterSalesReadyV2()`
- `getAfterSalesV2()`

处理思路：
- 先滚动到售后保障区域附近
- 等待异步渲染
- 优先按真实结构解析标题和详情
- 失败时退化到整块文本兜底
- 如果动态面板仍未命中，再回退到 `promise-icon / summary-service / meta description`

### 评论
- `autoClickAndCollectAllCommentsV2(100)`
- `fetchCommentsByApiV2()`
- `mergeCommentsV2()`
- `pages/batch.js` 中新增 `collectPopupCommentsInMainWorld()`
- `pages/batch.js` 中新增 `enrichBatchResult()`

处理思路：
- 先点“全部评价”弹层
- 再滚动虚拟列表抓评论卡片
- 如果不足 100 条，再走评论 API 补量
- 最终统一去重，保留前 100 条
- 主页评论只在弹层和 API 都失败时才作为最后兜底
- 弹层评论现在带时间上限，避免单个商品拖满整个批量超时
- 如果内容脚本结果里仍只有主页 3 条评论，批量页会再用 `MAIN world` 二次补采一次

### CSV 导出
- 批量 CSV 已从“纯摘要表”升级为：
  - 摘要表
  - 逐商品详细展开块
- 详细块中包含主图、详情图、视频、属性、售后、评论及对应 JSON 展开字段

## 当前状态
- 代码已修改
- 语法已通过
- 尚未完成真实页面回归验证
- 批量页单商品超时阈值已从 3 分钟提高到 4 分钟
- 最新批量 JSON 已确认当前问题是“只有 3 条主页评论”
- 最新批量 CSV 已确认旧版确实只导出摘要列，本轮已补详细展开导出

## 实测时重点关注
- 控制台是否出现：
  - `[目标页面] 售后保障数量:`
  - `[目标页面] 弹窗评论数量:`
  - `[目标页面] 评论 API 第`
- 导出的 JSON 是否满足：
  - `afterSales.length > 0`
  - `comments.length >= 100` 或接近 100

## 推荐下一步
1. 重新加载扩展
2. 单独打开一个商品页验证
3. 再做批量回归
