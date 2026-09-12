const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

// 核心集合：全部导出，不存在的集合自动跳过
const COLLECTIONS = ['orders', 'tools', 'instruments', 'instrument_records', 'worker_submissions', 'tool_claims', 'leaves', 'users']

function todayStr() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0')
}

// 分批拉取一个集合的全量数据（每批 100 条，循环到拉完，不受单次上限影响）
async function fetchAll(collection) {
  const BATCH = 100
  const all = []
  let skip = 0
  while (true) {
    const res = await db.collection(collection).skip(skip).limit(BATCH).get()
    const data = res.data || []
    all.push.apply(all, data)
    if (data.length < BATCH) break
    skip += BATCH
  }
  return all
}

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 注意：定时触发器调用时不经过前端，返回结构保持一致即可。
exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (e) {
    return { success: false, error: e.message || '备份失败' }
  }
}

async function handle(event) {
  const { OPENID } = cloud.getWXContext()
  // 定时触发（定时器）时没有 OPENID，直接放行；手动调用校验管理员
  if (OPENID) {
    const userRes = await db.collection('users').where({ openid: OPENID }).get()
    const user = userRes.data[0]
    if (!user || user.role !== 'super_admin') throw new Error('只有超级管理员可以手动备份')
  }

  const date = todayStr()
  const results = []
  const failed = []
  for (const name of COLLECTIONS) {
    try {
      const list = await fetchAll(name)
      const lines = list.map(function (item) { return JSON.stringify(item) }).join('\n')
      const cloudPath = 'backups/' + date + '/' + name + '.json'
      await cloud.uploadFile({
        cloudPath: cloudPath,
        fileContent: Buffer.from(lines, 'utf-8')
      })
      results.push({ collection: name, count: list.length, cloudPath: cloudPath })
    } catch (e) {
      failed.push({ collection: name, error: e.message })
    }
  }

  return { success: true, date: date, results: results, failed: failed }
}
