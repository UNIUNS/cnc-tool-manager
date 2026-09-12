const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// 通知精准化：只通知有该模块权限的普通管理员；老数据（无 modules 字段）视为全模块；模块无人负责时兜底通知超管
async function getModuleAdmins(mod) {
  const res = await db.collection('users').where(_.or([
    { role: 'admin', ['modules.' + mod]: true },
    { role: 'admin', modules: _.exists(false) }
  ])).limit(100).get()
  let admins = res.data
  if (admins.length === 0) {
    const supers = await db.collection('users').where({ role: 'super_admin' }).limit(20).get()
    admins = supers.data
  }
  return admins
}

const TYPES = ['claim', 'borrow', 'exchange']

// 订阅消息模板与 key（与 worker_submission 保持一致）
const TEMPLATE_ADMIN_NOTICE = 'xwURcVuaITAHPbsvS9ctOqfwmycXpDVkehEElvOp-Uc'
const KEY_ADMIN = { name: 'name1', thing: 'thing2', time: 'time15', status: 'phrase17', remark: 'thing5' }
const MINI_STATE = 'formal'

exports.main = async (event) => {
  try {
    return await handle(event)
  } catch (e) {
    return { success: false, error: e.message || '操作失败' }
  }
}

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

function pad2(n) { return String(n).padStart(2, '0') }

function nowTime() {
  const d = new Date(Date.now() + 8 * 3600 * 1000)
  return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}

function cut(v, n) { return String(v || '').slice(0, n) }

// 发送订阅消息：未授权/额度用完/格式问题都静默降级，不影响业务；formal 失败自动降级 trial
async function sendSubscribe(openid, templateId, data, page) {
  if (!openid || !templateId) return
  const states = MINI_STATE === 'formal' ? ['formal', 'trial'] : [MINI_STATE]
  let lastErr = null
  for (const state of states) {
    try {
      await cloud.openapi.subscribeMessage.send({
        touser: openid,
        templateId: templateId,
        page: page || 'pages/index/index',
        miniprogramState: state,
        data: data
      })
      return
    } catch (e) {
      lastErr = e
      console.warn('订阅消息发送失败', state, openid, templateId, e.errMsg || e.message || e)
    }
  }
  if (lastErr) throw lastErr
}
