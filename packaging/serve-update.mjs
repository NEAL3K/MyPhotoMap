// 发布前验证更新用：把打包输出目录当作本机更新源，让旧版本实际更新一次。
// 只在返回清单时把下载地址改成本机，磁盘上的文件不动，下载到的就是要上传的那个更新包。
// 只依赖 Node，可以用已安装版本自带的 runtime\node.exe 运行。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const dir = path.resolve(process.argv[2] ?? 'packaging/dist')
const port = Number(process.argv[3] ?? 18080)
const base = `http://127.0.0.1:${port}`
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'update-manifest.json'), 'utf8'))
const zipName = manifest.update.fileName
manifest.update.url = `${base}/${zipName}`

http
  .createServer((req, res) => {
    if (req.url === '/update-manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(manifest))
    } else if (req.url === `/${zipName}`) {
      const file = path.join(dir, zipName)
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': fs.statSync(file).size })
      fs.createReadStream(file).pipe(res)
    } else {
      res.writeHead(404).end()
    }
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`更新源（版本 ${manifest.version}）：${base}/update-manifest.json`)
  })
