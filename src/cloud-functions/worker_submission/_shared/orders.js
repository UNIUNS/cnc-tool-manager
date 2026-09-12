// ===========================================================================
// 公共层 · orders（分发副本）
//
// 本文件由 tools/sync-shared.js 生成，请勿手工编辑。
// 母本：src/shared/orders.js
// ===========================================================================

// ===========================================================================
// 订单进度统计（公共层母本）
//
// ⚠️ 改完这里运行：node tools/sync-shared.js
//
// 「某订单某工序已审核通过多少件」这个口径被提交校验、审批校验、进度页、
// 进度重建共用，必须是同一份实现 —— 各处口径不同会直接导致超额放行（P0-3）。
// ===========================================================================
const cloud = require('wx-server-sdk')
const { splitProcess } = require('./text')

const SUM_PAGE_SIZE = 100
const SUM_MAX_PAGES = 20   // 单页 100 条 → 最多核对 2000 条

// 统计订单各工序「已审核通过」的合格数合计。
//
// 注意：**不能**用 limit(1000) 一次拉取 —— 报工记录超过 1000 条后会静默少算，
// 使「已做数量」偏小，超额报工和超额审批都会被放行。改为分页累加，
// 超出安全上限时**明确报错**而不是静默截断。
async function sumApprovedByProcess(orderNo) {
  const db = cloud.database()
  const sums = {}
  for (let page = 0; page < SUM_MAX_PAGES; page++) {
    const res = await db.collection('worker_submissions')
      .where({ order_no: orderNo, status: 'approved' })
      .orderBy('_id', 'asc')      // 固定顺序，避免翻页时漏读/重读
      .skip(page * SUM_PAGE_SIZE)
      .limit(SUM_PAGE_SIZE)
      .get()
    const rows = res.data || []
    // 按工序累加已审核通过的合格数（"正面+反面"拆分计入两边）
    for (const r of rows) {
      for (const p of splitProcess(r.process)) sums[p] = (sums[p] || 0) + (r.good_qty || 0)
    }
    if (rows.length < SUM_PAGE_SIZE) return sums
  }
  throw new Error('该订单的报工记录超过 ' + (SUM_PAGE_SIZE * SUM_MAX_PAGES) + ' 条，无法一次核对，请联系管理员')
}

module.exports = { SUM_PAGE_SIZE, SUM_MAX_PAGES, sumApprovedByProcess }
