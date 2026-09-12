const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// 统一错误协议：异常转成 { success:false, error } 返回。
// 注意：单个索引创建失败不抛错，会记进 results 的 status:'error'，便于一次建完全部。
exports.main = async () => {
  try {
    return await handle()
  } catch (e) {
    return { success: false, error: e.message || '建索引失败' }
  }
}

async function handle() {
  const db = cloud.database()
  const results = []

  async function createIndex(collection, name, keys) {
    try {
      const r = await db.createIndexes(collection, [{
        name: name,
        keys: keys.map(function (k) { return { name: k, direction: '1' } })
      }])
      results.push({ collection: collection, name: name, status: 'ok', result: r })
    } catch (e) {
      results.push({ collection: collection, name: name, status: 'error', message: e.message })
    }
  }

  await createIndex('tools', 'idx_status', ['status'])
  await createIndex('orders', 'idx_status', ['status'])
  await createIndex('orders', 'idx_status_created', ['status', 'created_at'])
  // 批次 2-c：按订单号定位订单（import_orders 查重、worker_submission 提交/审批定位、重复订单排查）
  await createIndex('orders', 'idx_order_no', ['order_no'])
  await createIndex('worker_submissions', 'idx_status_openid', ['status', '_openid'])
  await createIndex('worker_submissions', 'idx_openid_created', ['_openid', 'created_at'])
  await createIndex('worker_submissions', 'idx_openid_date', ['_openid', 'submit_date'])
  await createIndex('worker_submissions', 'idx_submit_date', ['submit_date'])
  // 批次 2-b：按订单号 + 状态统计已通过合格数（进度回退扫描 / 进度重建要按这个顺序翻页）
  await createIndex('worker_submissions', 'idx_order_status', ['order_no', 'status'])
  await createIndex('leaves', 'idx_openid_created', ['_openid', 'created_at'])
  await createIndex('leaves', 'idx_status_created', ['status', 'created_at'])
  await createIndex('tool_claims', 'idx_openid_created', ['_openid', 'createdAt'])
  await createIndex('tool_claims', 'idx_status_created', ['status', 'createdAt'])
  await createIndex('tool_claims', 'idx_type_return', ['type', 'returnStatus'])
  await createIndex('instrument_records', 'idx_openid_created', ['_openid', 'createdAt'])
  await createIndex('instrument_records', 'idx_status_return', ['status', 'returnStatus'])

  return { success: true, results: results }
}
