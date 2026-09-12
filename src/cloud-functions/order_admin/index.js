const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

// ---- 公共层（母本在 src/shared/，由 tools/sync-shared.js 分发到 ./_shared/）----
const { canModule } = require('./_shared/auth')
const { splitProcess } = require('./_shared/text')
const { SUM_PAGE_SIZE, SUM_MAX_PAGES, sumApprovedByProcess } = require('./_shared/orders')

// 管理员订单状态操作：complete 标记完成 / close 关闭 / reopen 重新打开
// 状态机：active →(complete/close) completed/closed →(reopen) active
// 幂等：对已是目标状态的订单重复操作直接返回，不做多余写入
const RULES = {
  complete: { from: 'active', to: 'completed', stamp: 'completed_at', by: 'completed_by' },
  close: { from: 'active', to: 'closed', stamp: 'closed_at', by: 'closed_by' },
  reopen: { from: ['completed', 'closed'], to: 'active', stamp: '', by: 'reopened_by' }
}

// 统计订单「已审核通过」的合格数合计（**全部工序合计**）。
// 与按工序的 sumApprovedByProcess 口径不同（这里不拆工序），用于
// 「需求数量不能改小于已通过合格数」这条校验，两者不能互相替换。
// 注意：不能再用 limit(1000) 一次拉取后在内存求和——超过 1000 条会静默少算，
// 会让管理员把需求数量改到小于真实产量（P0-3）。改为分页累加，超出安全上限时**明确报错**而非静默截断。
async function sumApprovedGood(orderNo) {
  let sum = 0
  for (let page = 0; page < SUM_MAX_PAGES; page++) {
    const res = await db.collection('worker_submissions')
      .where({ order_no: orderNo, status: 'approved' })
      .orderBy('_id', 'asc')      // 固定顺序，避免翻页时漏读/重读
      .skip(page * SUM_PAGE_SIZE)
      .limit(SUM_PAGE_SIZE)
      .get()
    const rows = res.data || []
    rows.forEach(function (r) { sum += r.good_qty || 0 })
    if (rows.length < SUM_PAGE_SIZE) return sum
  }
  throw new Error('该订单的报工记录超过 ' + (SUM_PAGE_SIZE * SUM_MAX_PAGES) + ' 条，无法一次核对，请联系管理员')
}

// ★ 进度重建（批次 2-b）：按报工记录重新计算订单的 done_by_process 累计字段。
// 用途有两个：① 上线时给存量订单补字段（一次性迁移）；② 日后发现进度对不上时修复
// （例如管理员直接在云开发控制台删改过报工记录，累计字段就会与实际记录不一致）。
// 累计字段是派生的，随时可以从报工记录重算，因此这里以报工记录为唯一真相。
// 分页读取全部订单（固定 _id 升序，避免翻页漏读/重读）
async function readAllOrders() {
  const all = []
  for (let page = 0; page < SUM_MAX_PAGES; page++) {
    const r = await db.collection('orders').orderBy('_id', 'asc').skip(page * SUM_PAGE_SIZE).limit(SUM_PAGE_SIZE).get()
    const rows = r.data || []
    for (const o of rows) all.push(o)
    if (rows.length < SUM_PAGE_SIZE) return all
  }
  throw new Error('订单总数超过 ' + (SUM_PAGE_SIZE * SUM_MAX_PAGES) + ' 条，请分开核查')
}

// 找出 order_no 相同的多份订单文档，并给出「建议保留哪一份 / 删除哪些」。
// 保留规则：被报工记录 order_id 引用最多的那一份；并列则取最早创建（_id 升序第一个）。
async function groupDuplicates(allOrders) {
  const byNo = {}
  for (const o of allOrders) {
    const k = String(o.order_no || '')
    if (!byNo[k]) byNo[k] = []
    byNo[k].push(o)
  }
  const groups = []
  for (const no of Object.keys(byNo)) {
    const list = byNo[no]
    if (list.length < 2) continue
    const docs = []
    for (const o of list) {
      const refs = await db.collection('worker_submissions').where({ order_id: o._id }).count()
      docs.push({
        id: o._id,
        created_at: o.created_at || null,
        total_qty: o.total_qty || 0,
        done_by_process: o.done_by_process || {},
        // 字段名清单（不含 _id）：清理前用来比对副本字段集合是否一致，
        // 避免删掉「持有独有字段取值」的那一份（例如只有它手工补过 drawing_no）
        keys: Object.keys(o).filter(function (k) { return k !== '_id' }).sort(),
        refs: refs.total || 0,
        raw: o     // 内部用：合并时比对「同名字段的取值」；对外返回前会剥掉
      })
    }
    const submissions = await db.collection('worker_submissions').where({ order_no: no }).count()
    let keep = docs[0]
    for (const d of docs) if (d.refs > keep.refs) keep = d
    groups.push({
      orderNo: no,
      copies: list.length,
      submissions: submissions.total || 0,
      docs: docs,
      recommendKeep: keep.id,
      recommendDelete: docs.filter(function (d) { return d.id !== keep.id }).map(function (d) { return d.id })
    })
  }
  return groups
}

// 比对「同名字段」的取值差异（只比两侧都存在的字段；单侧字段由 fieldDiff 覆盖）。
// 为什么需要：副本可能字段集合相同、但**取值不同** —— 最典型的是 status
// （一份 active、一份 closed）以及被单独点过「关闭/完成」后留下的 closed_at / completed_at。
// 删掉错的那一份会让订单状态**回退**（已关闭的变回进行中），所以必须把冲突报出来给人判断。
function valueDiffOf(keepRaw, otherRaw) {
  const fields = {}
  for (const k of Object.keys(keepRaw)) if (k !== '_id') fields[k] = true
  for (const k of Object.keys(otherRaw)) if (k !== '_id') fields[k] = true
  const out = []
  for (const k of Object.keys(fields)) {
    const hasKeep = Object.prototype.hasOwnProperty.call(keepRaw, k)
    const hasOther = Object.prototype.hasOwnProperty.call(otherRaw, k)
    if (!hasKeep || !hasOther) continue      // 单侧字段交给 fieldDiff，避免重复报告
    if (JSON.stringify(keepRaw[k]) !== JSON.stringify(otherRaw[k])) {
      out.push({ field: k, keep: keepRaw[k], removed: otherRaw[k] })
    }
  }
  return out
}

// 比较两个工序累计对象是否等价（用于判断是否需要写回，避免无意义写入）
function sameSums(a, b) {
  const clean = function (o) {
    const out = {}
    Object.keys(o || {}).forEach(function (k) {
      const v = Number(o[k]) || 0
      if (v !== 0) out[k] = v
    })
    return out
  }
  const ka = Object.keys(clean(a)).sort()
  const kb = Object.keys(clean(b)).sort()
  if (ka.length !== kb.length) return false
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return false
    if (clean(a)[ka[i]] !== clean(b)[kb[i]]) return false
  }
  return true
}

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


async function handle(event) {
  const { action, id } = event
  const { OPENID } = cloud.getWXContext()

  // 校验管理员身份
  const userRes = await db.collection('users').where({ openid: OPENID }).get()
  const user = userRes.data[0]
  if (!canModule(user, 'orders')) {
    throw new Error('无订单管理权限')
  }

  // 创建订单（服务端校验权限 + 查重，替代前端 orders.add 直写）
  if (action === 'createOrder') {
    const orderNo = String(event.orderNo || '').trim()
    const partName = String(event.partName || '').trim()
    if (!orderNo) throw new Error('请输入订单号')
    if (!partName) throw new Error('请输入工件名称')
    const totalQty = parseInt(event.totalQty, 10)
    if (!totalQty || totalQty < 1) throw new Error('请输入有效数量')

    // 工序：非空、去重、不能含 +（与 updateOrder 同规则）
    let processes = event.processes
    if (!Array.isArray(processes) || processes.length === 0) throw new Error('请至少选择一个工序')
    const clean = []
    for (const p of processes) {
      const name = String(p || '').trim()
      if (!name || name.indexOf('+') >= 0) continue
      if (clean.indexOf(name) === -1) clean.push(name)
    }
    if (clean.length === 0) throw new Error('工序无效')

    // 查重：同一订单号已存在则拒绝，避免重复创建（提示走导入/编辑）
    const dupRes = await db.collection('orders').where({ order_no: orderNo }).limit(1).get()
    if (dupRes.data.length > 0) throw new Error('订单号已存在：' + orderNo)

    const addRes = await db.collection('orders').add({
      data: {
        order_no: orderNo,
        part_name: partName,
        total_qty: totalQty,
        processes: clean,
        status: 'active',
        created_by: user.name || user.nickName || '管理员',
        created_at: db.serverDate()
      }
    })
    return { success: true, id: addRes._id }
  }

  // 批量设置订单工序（导入的订单没有 _openid，必须走云函数）
  if (action === 'setProcesses') {
    const { ids, processes } = event
    if (!Array.isArray(ids) || ids.length === 0) throw new Error('请选择订单')
    if (!Array.isArray(processes) || processes.length === 0) throw new Error('请选择工序')
    const clean = []
    for (const p of processes) {
      const name = String(p || '').trim()
      if (!name || name.indexOf('+') >= 0) continue
      if (clean.indexOf(name) === -1) clean.push(name)
    }
    if (clean.length === 0) throw new Error('工序无效')
    for (const id of ids) {
      await db.collection('orders').doc(id).update({ data: { processes: clean, processes_set_by: user.name || user.nickName || '管理员', processes_set_at: db.serverDate() } })
    }
    return { success: true, count: ids.length }
  }

  // 进度重建（批次 2-b）：从报工记录重算 done_by_process。
  //   { action:'rebuildProgress', id:'<订单id>' }        重建单个订单（订单管理员即可）
  //   { action:'rebuildProgress', all:true }             重建全部订单（仅超级管理员）
  //   { action:'rebuildProgress', dryRun:true }          只比对不写入（可与上两者组合）
  if (action === 'rebuildProgress') {
    const dryRun = !!event.dryRun
    let orders = []
    if (id) {
      const r = await db.collection('orders').doc(id).get()
      if (!r.data) throw new Error('订单不存在')
      orders = [r.data]
    } else {
      if (!event.all) throw new Error('请指定订单ID，或传 all:true 重建全部订单')
      if (user.role !== 'super_admin') throw new Error('批量重建全部订单仅超级管理员可操作')
      for (let page = 0; page < 100; page++) {
        const r = await db.collection('orders').orderBy('_id', 'asc').skip(page * 100).limit(100).get()
        const rows = r.data || []
        for (const o of rows) orders.push(o)
        if (rows.length < 100) break
      }
    }

    const changedDetail = []
    for (const o of orders) {
      const after = await sumApprovedByProcess(o.order_no)
      const before = o.done_by_process || {}
      if (sameSums(before, after)) continue
      changedDetail.push({ orderNo: o.order_no, before: before, after: after })
      if (!dryRun) {
        await db.collection('orders').doc(o._id).update({
          data: { done_by_process: after, progress_rebuilt_at: db.serverDate() }
        })
      }
    }
    return {
      success: true,
      dryRun: dryRun,
      scanned: orders.length,
      changed: changedDetail.length,
      detail: changedDetail.slice(0, 50)
    }
  }

  // 重复订单排查（只读）：order_no 本应是唯一键（import_orders 有查重），
  // 但通过控制台/脚本直接写入可能留下同号多份文档。这里只体检、不改数据。
  //   { action:'findDuplicateOrders' }   仅超级管理员
  if (action === 'findDuplicateOrders') {
    if (user.role !== 'super_admin') throw new Error('仅超级管理员可查看重复订单')
    const allOrders = await readAllOrders()
    const groups = await groupDuplicates(allOrders)
    return {
      success: true,
      scannedOrders: allOrders.length,
      duplicateGroups: groups.length,
      // keys / raw 是合并比对用的内部字段，对外剥掉，保持返回结构稳定可读
      groups: groups.map(function (g) {
        return {
          orderNo: g.orderNo,
          copies: g.copies,
          submissions: g.submissions,
          docs: g.docs.map(function (d) {
            return {
              id: d.id,
              created_at: d.created_at,
              total_qty: d.total_qty,
              done_by_process: d.done_by_process,
              refs: d.refs
            }
          }),
          recommendKeep: g.recommendKeep,
          recommendDelete: g.recommendDelete
        }
      })
    }
  }

  // 清理同号重复订单：保留「被报工引用最多」的那一份（并列取 _id 升序第一个），其余删除。
  // 默认只干跑；真正删除必须显式传 confirm:'DELETE_DUPLICATE_ORDERS'。
  // 安全性：进度按 order_no 统计；删除前会把指向待删副本的报工记录 order_id 改指到保留份，
  //        因此既不会丢进度，也不会留下悬空的 order_id。
  //   { action:'mergeDuplicateOrders' }                                 干跑，只看计划
  //   { action:'mergeDuplicateOrders', confirm:'DELETE_DUPLICATE_ORDERS' } 真正删除
  //   { action:'mergeDuplicateOrders', keep:{'订单号':'文档_id'} }        人工指定保留哪一份
  //       （默认按「被报工引用最多 → _id 升序」自动选；副本间取值冲突时用它定夺）
  if (action === 'mergeDuplicateOrders') {
    if (user.role !== 'super_admin') throw new Error('仅超级管理员可清理重复订单')
    const CONFIRM = 'DELETE_DUPLICATE_ORDERS'
    const reallyDelete = event.confirm === CONFIRM
    const keepMap = (event.keep && typeof event.keep === 'object' && !Array.isArray(event.keep)) ? event.keep : {}
    const allOrders = await readAllOrders()
    const groups = await groupDuplicates(allOrders)
    // keepMap 里出现不存在的订单号 → 直接报错，避免拼错单号后"以为生效了"
    for (const no of Object.keys(keepMap)) {
      if (!groups.some(function (g) { return g.orderNo === no })) {
        throw new Error('keep 里的订单号「' + no + '」不在重复清单中，请先用 findDuplicateOrders 核对')
      }
    }
    const planned = groups.map(function (g) {
      const find = function (id) { return g.docs.filter(function (d) { return d.id === id })[0] || {} }
      // 保留份：默认按规则自动选；传了 keep 则按人工指定（必须属于本组）
      let keepId = g.recommendKeep
      if (keepMap[g.orderNo]) {
        if (!g.docs.some(function (d) { return d.id === keepMap[g.orderNo] })) {
          throw new Error('keep 指定的文档不属于订单「' + g.orderNo + '」：' + keepMap[g.orderNo])
        }
        keepId = keepMap[g.orderNo]
      }
      const removeIds = g.docs.filter(function (d) { return d.id !== keepId }).map(function (d) { return d.id })
      const keepKeys = find(keepId).keys || []
      const keepRaw = find(keepId).raw || {}
      const fieldDiff = []
      const valueDiff = []
      for (const id of removeIds) {
        const d = find(id)
        // ① 字段集合差异：只有一侧存在的字段 —— 删除会连这些字段的取值一起丢掉
        const keys = d.keys || []
        const onlyInRemoved = keys.filter(function (k) { return keepKeys.indexOf(k) === -1 })
        const onlyInKeep = keepKeys.filter(function (k) { return keys.indexOf(k) === -1 })
        if (onlyInRemoved.length || onlyInKeep.length) {
          fieldDiff.push({ id: id, onlyInRemoved: onlyInRemoved, onlyInKeep: onlyInKeep })
        }
        // ② 取值差异：同名字段但取值不同 —— 如 status 一份 active 一份 closed，
        //    删错那一份会让订单状态回退
        const vd = valueDiffOf(keepRaw, d.raw || {})
        if (vd.length) valueDiff.push({ id: id, fields: vd })
      }
      return { orderNo: g.orderNo, keep: keepId, remove: removeIds, fieldDiff: fieldDiff, valueDiff: valueDiff }
    })
    const risky = planned.filter(function (p) { return p.fieldDiff.length > 0 })
    const conflicted = planned.filter(function (p) { return p.valueDiff.length > 0 })
    const removed = []
    const repointed = []
    if (reallyDelete) {
      for (const g of planned) {
        // 先把「指向待删副本」的报工记录改指到保留的那一份，再删订单。
        // 跳过这一步不会报错（审批时有按订单号兜底定位），但会留下悬空的 order_id：
        // 后续每次审批都要走兜底路径，也无法再保证「读进度」和「写进度」落在同一份文档上。
        const rp = await db.collection('worker_submissions')
          .where({ order_id: _.in(g.remove) })
          .update({ data: { order_id: g.keep } })
        const rpN = (rp && rp.stats && typeof rp.stats.updated === 'number') ? rp.stats.updated : 0
        if (rpN > 0) repointed.push({ orderNo: g.orderNo, keep: g.keep, count: rpN })
        for (const docId of g.remove) {
          await db.collection('orders').doc(docId).remove()
          removed.push(docId)
        }
      }
    }
    return {
      success: true,
      dryRun: !reallyDelete,
      duplicateGroups: planned.length,
      planned: planned,
      removed: removed,
      repointed: repointed,
      hasFieldDiff: risky.length > 0,
      hasValueDiff: conflicted.length > 0,
      hint: reallyDelete
        ? ((risky.length || conflicted.length)
          ? '已清理完成；但副本间本就有字段/取值差异，请按 planned[].fieldDiff / valueDiff 复核是否有状态被回退'
          : '已清理完成')
        : ((risky.length || conflicted.length)
          ? '⚠️ 副本间不一致：fieldDiff=会丢掉的字段，valueDiff=同名字段的取值冲突（典型是 status）。'
            + '请先核对，必要时用 keep:{"订单号":"要保留的文档_id"} 指定保留份后重新干跑'
          : '未做任何改动；确认计划无误后传 confirm:\'' + CONFIRM + '\' 再执行')
    }
  }

  // 走到这里，还剩「改订单状态」一族动作（RULES 表）与 updateOrder，它们都需要 id。
  // 必须先判「动作是否存在」再判「id 是否缺失」：
  // 否则传了未知动作（**最常见的原因就是云函数没重新部署到最新版本**）会被下面的
  // 「缺少订单ID」截胡，给出误导性报错，而真正的「未知操作」提示永远到不了。
  const restActions = ['updateOrder'].concat(Object.keys(RULES))
  if (action && restActions.indexOf(action) === -1) {
    throw new Error('未知操作「' + String(action) + '」：请确认 order_admin 云函数已重新部署为最新版本')
  }
  if (!id) throw new Error('缺少订单ID')

  // 修改单个订单信息（订单号 order_no 锁死不可改；留痕 updated_by/updated_at）
  if (action === 'updateOrder') {
    if (!id) throw new Error('缺少订单ID')
    const recRes = await db.collection('orders').doc(id).get()
    const rec = recRes.data
    if (!rec) throw new Error('订单不存在')

    const data = {}
    const allowed = ['part_name', 'drawing_no', 'total_qty', 'unit', 'process_requirement', 'processes', 'due_date', 'remark', 'customer_code']
    for (const k of allowed) {
      if (event[k] !== undefined) data[k] = event[k]
    }
    if (Object.keys(data).length === 0) throw new Error('没有需要修改的字段')

    // 需求数量：>=1 且 >= 已通过合格数（防改小把已做的产量改没了）
    if (data.total_qty !== undefined) {
      const t = parseInt(data.total_qty, 10)
      if (!t || t < 1) throw new Error('需求数量无效')
      const approvedGood = await sumApprovedGood(rec.order_no)
      if (t < approvedGood) throw new Error('需求数量不能小于已审核通过的合格数（' + approvedGood + ' 件），请先核实')
      data.total_qty = t
    }

    // 工序：非空、去重、不能含 +（与批量设置同规则）
    if (data.processes !== undefined) {
      if (!Array.isArray(data.processes) || data.processes.length === 0) throw new Error('请至少设置一个工序')
      const clean = []
      for (const p of data.processes) {
        const name = String(p || '').trim()
        if (!name || name.indexOf('+') >= 0) continue
        if (clean.indexOf(name) === -1) clean.push(name)
      }
      if (clean.length === 0) throw new Error('工序无效')
      data.processes = clean
    }

    data.updated_by = user.name || user.nickName || '管理员'
    data.updated_at = db.serverDate()
    await db.collection('orders').doc(id).update({ data: data })
    return { success: true }
  }


  const rule = RULES[action]
  if (!rule) throw new Error('未知操作')

  const recRes = await db.collection('orders').doc(id).get()
  const rec = recRes.data
  if (!rec) throw new Error('订单不存在')

  const fromList = Array.isArray(rule.from) ? rule.from : [rule.from]
  if (rec.status === rule.to) return { success: true, already: true }
  if (fromList.indexOf(rec.status) === -1) {
    throw new Error('订单当前状态不允许该操作')
  }

  const data = { status: rule.to }
  if (rule.stamp) data[rule.stamp] = db.serverDate()
  if (rule.by) data[rule.by] = user.name || user.nickName || '管理员'
  await db.collection('orders').doc(id).update({ data: data })
  return { success: true, status: rule.to }
}
