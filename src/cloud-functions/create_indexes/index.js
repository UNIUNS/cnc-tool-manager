const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = async () => {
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
  await createIndex('worker_submissions', 'idx_status_openid', ['status', '_openid'])
  await createIndex('worker_submissions', 'idx_openid_created', ['_openid', 'created_at'])
  await createIndex('worker_submissions', 'idx_openid_date', ['_openid', 'submit_date'])
  await createIndex('worker_submissions', 'idx_submit_date', ['submit_date'])
  await createIndex('leaves', 'idx_openid_created', ['_openid', 'created_at'])
  await createIndex('leaves', 'idx_status_created', ['status', 'created_at'])
  await createIndex('tool_claims', 'idx_openid_created', ['_openid', 'createdAt'])
  await createIndex('tool_claims', 'idx_status_created', ['status', 'createdAt'])
  await createIndex('tool_claims', 'idx_type_return', ['type', 'returnStatus'])
  await createIndex('instrument_records', 'idx_openid_created', ['_openid', 'createdAt'])
  await createIndex('instrument_records', 'idx_status_return', ['status', 'returnStatus'])

  return { results: results }
}
