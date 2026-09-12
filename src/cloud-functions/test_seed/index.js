// ⚠️⚠️⚠️ 测试数据写入工具 —— 禁止部署到生产环境 ⚠️⚠️⚠️
// 本函数会向 worker_submissions / tool_claims / instrument_records 批量写入
// 伪造的测试记录，一旦在生产环境被调用会污染真实业务数据。
// 仅用于本地/测试环境造数联调；生产部署清单中必须排除本函数。
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const COLLECTIONS = ['worker_submissions', 'tool_claims', 'instrument_records']
const COUNT = 55

// ---- 公共层：工序表与机台表取自厂别配置（母本 src/shared/config.js）----
// 测试数据走同一份配置，换厂后造的测试数据与真实可选项一致，
// 不会出现"测试数据里有个工序，实际选项里没有"这种对不上的情况。
const config = require('./_shared/config')
// 组合工序（"正面+反面"）由前两道工序拼出，与线上的多工序规则一致（用 + 连接）
const PROCESSES = config.processes.concat(
  config.processes.length >= 2 ? [config.processes[0] + '+' + config.processes[1]] : []
)
const MACHINES = config.machines
const TOOLS = [
  { name: '硬质合金铣刀 D10', code: 'T010' },
  { name: '外圆车刀 90°', code: 'T021' },
  { name: '钻头 Φ8.5', code: 'T033' },
  { name: '数控刀片 CNMG', code: 'T105' }
]
const INSTRUMENTS = [
  { name: '数显卡尺 0-150mm', code: 'I001' },
  { name: '千分尺 25-50mm', code: 'I002' },
  { name: '百分表', code: 'I003' }
]

function fmtDate(d) {
  const p = n => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
}

function pick(arr, i) { return arr[i % arr.length] }
function num(min, max) { return min + Math.floor(Math.random() * (max - min + 1)) }

async function insertBatch(collection, docs) {
  for (let i = 0; i < docs.length; i += 20) {
    await Promise.all(docs.slice(i, i + 20).map(d => db.collection(collection).add({ data: d })))
  }
}

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


async function handle(event) {
  const { OPENID } = cloud.getWXContext()
  // 云端测试没有登录身份（OPENID 为空），必须从小程序内调用才能拿到身份
  if (!OPENID) throw new Error('请在开发者工具「调试器-Console」中调用本函数')
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (!user || user.role === 'worker') throw new Error('仅管理员可生成/清理测试数据')

  const action = event.action || 'seed'

  // 清空所有测试数据（按 testSeed 标记删除）
  if (action === 'clean') {
    let removed = 0
    for (const c of COLLECTIONS) {
      const res = await db.collection(c).where({ testSeed: true }).remove()
      removed += (res.stats && res.stats.removed) || 0
    }
    return { success: true, removed: removed }
  }

  if (action !== 'seed') throw new Error('未知操作')

  const name = user.name || user.nickName || '测试管理员'
  const now = Date.now()

  // worker_submissions：全部已审核（避免误点审批报错），时间错开便于看分页
  const subs = []
  for (let i = 0; i < COUNT; i++) {
    const t = new Date(now - i * 3 * 60000)
    subs.push({
      _openid: OPENID,
      order_id: 'seed_' + i,
      order_no: 'TEST-ORD-' + String(100 + i),
      part_name: '法兰盘' + (i % 5),
      process: pick(PROCESSES, i),
      machine_no: pick(MACHINES, i),
      total_qty: num(10, 200),
      scrap_qty: 0,
      good_qty: num(10, 200),
      work_hours: Math.round(num(2, 40) * 10) / 10,
      shift: i % 2 === 0 ? 'day' : 'night',
      photos: [],
      worker_id: OPENID,
      worker_name: name,
      submit_date: fmtDate(t),
      status: 'approved',
      created_at: t,
      testSeed: true
    })
  }
  await insertBatch('worker_submissions', subs)

  // tool_claims：已通过；借用已归还
  const claims = []
  for (let i = 0; i < COUNT; i++) {
    const t = new Date(now - i * 3 * 60000)
    const tool = pick(TOOLS, i)
    const type = i % 3 === 0 ? 'borrow' : (i % 3 === 1 ? 'exchange' : 'claim')
    const rec = {
      _openid: OPENID,
      userId: OPENID,
      userName: name,
      toolId: 'seed_tool_' + i,
      toolName: tool.name,
      toolCode: tool.code,
      quantity: num(1, 5),
      purpose: '批量件加工',
      remark: '测试数据',
      type: type,
      status: 'approved',
      createdAt: t,
      testSeed: true
    }
    if (type === 'exchange') rec.oldToolModel = '旧刀-' + (i % 3)
    if (type === 'borrow') rec.returnStatus = 'returned'
    claims.push(rec)
  }
  await insertBatch('tool_claims', claims)

  // instrument_records：已借出并已归还
  const insts = []
  for (let i = 0; i < COUNT; i++) {
    const t = new Date(now - i * 3 * 60000)
    const inst = pick(INSTRUMENTS, i)
    insts.push({
      _openid: OPENID,
      userId: OPENID,
      userName: name,
      instrumentId: 'seed_inst_' + i,
      instrumentName: inst.name,
      instrumentCode: inst.code,
      purpose: '检测用',
      status: 'approved',
      returnStatus: 'returned',
      borrowDate: t,
      returnDate: new Date(t.getTime() + 3600000),
      createdAt: t,
      testSeed: true
    })
  }
  await insertBatch('instrument_records', insts)


  return {
    success: true,
    seeded: {
      worker_submissions: COUNT,
      tool_claims: COUNT,
      instrument_records: COUNT
    }
  }
}
