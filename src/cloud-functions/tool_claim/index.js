const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// ---- 公共层（母本在 src/shared/，由 tools/sync-shared.js 分发到 ./_shared/）----
const { getModuleAdmins } = require('./_shared/auth')
const { sendSubscribe, TEMPLATE_ADMIN_NOTICE, KEY_ADMIN } = require('./_shared/notify')
const { nowTime } = require('./_shared/time')
const { cut } = require('./_shared/text')

const TYPES = ['claim', 'borrow', 'exchange']

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


async function handle(event) {
  const { toolId, toolName, toolCode, quantity, purpose, remark, type, oldToolModel, expectReturnDate, workerId, workerName } = event
  const { OPENID } = cloud.getWXContext()

  // 账号停用拦截（离职员工不能再申领/借用/以旧换新）
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (user && user.status === 'disabled') throw new Error('账号已停用，请联系管理员')

  const claimType = type || 'claim'
  if (!TYPES.includes(claimType)) throw new Error('未知的领用类型')

  // 检查刀具存在且支持该领用方式
  const toolRes = await db.collection('tools').doc(toolId).get()
  const tool = toolRes.data
  if (!tool || tool.status !== 'active') throw new Error('刀具不存在或已停用')
  const claimTypes = tool.claim_types || ['claim']
  if (!claimTypes.includes(claimType)) throw new Error('该刀具不支持此领用方式')

  // 检查库存
  if ((tool.stock || 0) < quantity) throw new Error('库存不足')

  // 以旧换新必须填写旧刀型号
  if (claimType === 'exchange' && !oldToolModel) throw new Error('以旧换新请填写旧刀型号')

  // 创建领用记录（带上 _openid，员工可查询自己的记录）
  const data = {
    _openid: OPENID,
    userId: workerId || OPENID,
    userName: workerName || '员工',
    toolId,
    toolName,
    toolCode,
    quantity,
    purpose,
    remark,
    type: claimType,
    status: 'pending',
    createdAt: db.serverDate()
  }

  if (claimType === 'exchange') {
    data.oldToolModel = oldToolModel || ''
  }
  if (claimType === 'borrow') {
    data.expectReturnDate = expectReturnDate || ''
    data.returnStatus = 'none'
  }

  await db.collection('tool_claims').add({ data })

  // 提醒管理员有新申领待审批（订阅消息：静默降级）
  try {
    const adminRes = await getModuleAdmins('tools')
    const typeName = { claim: '申领', borrow: '借用', exchange: '以旧换新' }[claimType] || '申领'
    for (const a of adminRes) {
      await sendSubscribe(a.openid, TEMPLATE_ADMIN_NOTICE, {
        [KEY_ADMIN.name]: { value: cut(workerName || '员工', 10) },
        [KEY_ADMIN.thing]: { value: cut('刀具' + typeName + '待审批：' + toolName, 20) },
        [KEY_ADMIN.time]: { value: nowTime() },
        [KEY_ADMIN.status]: { value: '待审核' },
        [KEY_ADMIN.remark]: { value: cut(typeName + ' ' + quantity + ' 把', 20) }
      }, 'pages/tools/approve/approve')
    }
  } catch (e) {
    console.warn('提醒管理员订阅消息失败', e.message || e)
  }

  return { success: true }
}
