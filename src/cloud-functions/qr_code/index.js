// 云函数：生成二维码（普通二维码，内容=id，车间打印后小程序内扫一扫跳转）
// 说明：小程序码(getUnlimited)在未发布正式版时 scene 真机传递不稳定，改用普通二维码方案
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const QRCode = require('qrcode')

// 统一错误协议：所有异常转成 { success:false, error } 返回，前端只读 error 字段。
// 包装层在公共层 _shared/protocol.js（母本 src/shared/protocol.js），所有云函数共用同一实现。
const { wrap } = require('./_shared/protocol')

exports.main = wrap(handle)


async function handle(event) {
  const action = event.action || 'create'
  if (action !== 'create') throw new Error('无效操作')

  const type = String(event.type || '')
  const id = String(event.id || '')
  if (!type || !id) throw new Error('参数无效')

  // 内容就是 id（24/32 位 hex），前端扫一扫识别后查库跳转
  const buffer = await QRCode.toBuffer(id, { width: 430, margin: 2, errorCorrectionLevel: 'M' })
  if (!buffer) throw new Error('二维码生成失败')

  const cloudPath = 'qr/' + type + '_' + id + '.png'
  const up = await cloud.uploadFile({ cloudPath: cloudPath, fileContent: buffer })
  const tmp = await cloud.getTempFileURL({ fileList: [up.fileID] })
  const f = (tmp.fileList || [])[0]
  return { success: true, fileID: up.fileID, url: (f && f.tempFileURL) || '' }
}
