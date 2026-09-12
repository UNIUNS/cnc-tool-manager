// utils/photo.js — 云存储 fileID 批量转临时链接（cloud:// 不能直接当 image src）
function collectFileIDs(list, key) {
  const fileIDs = []
  list.forEach((item) => {
    const ps = item[key] || []
    ps.forEach((p) => {
      if (typeof p === 'string' && p.indexOf('cloud://') === 0) fileIDs.push(p)
    })
  })
  return fileIDs
}

function applyMap(list, key, map) {
  return list.map((item) => {
    if (item[key] && item[key].length) {
      item[key] = item[key].map((p) => {
        if (map[p] !== undefined && map[p] !== p) return map[p]
        return p
      })
    }
    return item
  })
}

// 兜底：逐个下载到本地临时文件（文件确实不存在时返回空串，避免 500 刷屏）
function downloadFallback(fileIDs) {
  const tasks = fileIDs.map((fid) =>
    wx.cloud.downloadFile({ fileID: fid })
      .then((r) => ({ fid: fid, path: r.tempFilePath }))
      .catch(() => {
        console.warn('图片下载失败（文件可能不存在）:', fid)
        return { fid: fid, path: '' }
      })
  )
  return Promise.all(tasks).then((results) => {
    const map = {}
    results.forEach((r) => { map[r.fid] = r.path })
    return map
  })
}

function resolvePhotoUrls(list, field) {
  const key = field || 'photos'
  const fileIDs = collectFileIDs(list, key)
  if (fileIDs.length === 0) return Promise.resolve(list)

  return wx.cloud.getTempFileURL({ fileList: fileIDs }).then((res) => {
    const map = {}
    const failed = []
    ;(res.fileList || []).forEach((f) => {
      if (f.status === 0 && f.tempFileURL) map[f.fileID] = f.tempFileURL
      else {
        console.warn('图片转临时链接失败:', f.fileID, f.errMsg || '')
        failed.push(f.fileID)
      }
    })
    if (failed.length === 0) return applyMap(list, key, map)
    return downloadFallback(failed).then((dlMap) => applyMap(list, key, Object.assign(map, dlMap)))
  }).catch((err) => {
    console.warn('getTempFileURL 异常，改用下载兜底', err)
    return downloadFallback(fileIDs).then((dlMap) => applyMap(list, key, dlMap))
  })
}

module.exports = { resolvePhotoUrls }
