#!/usr/bin/env node
import { request } from 'node:http'
import { Server, type JSONRPCMessage, type Tool } from '@modelcontextprotocol/server'
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import pkg from '../package.json' with { type: 'json' }
import { discover } from './lib/runtime.mjs'
import { inputs, MAX_INPUT_BYTES, MAX_RESULT_BYTES, parseCall, writes, type ToolName } from '../src/mcp/contract.ts'

const flags = process.argv.slice(2)
const allowWrites = flags.length === 1 && flags[0] === '--allow-album-writes'
if (flags.length && !allowWrites) {
  console.error('用法：photomap-mcp [--allow-album-writes]')
  process.exit(1)
}

const descriptions: Record<ToolName, string> = {
  photo_overview: '按年、月、日、国家、城市、相机或镜头统计。先看年，再用日期范围逐层缩小。省略 filter 查全库。',
  experiences: '按相册建议列出尚未收录、未忽略的经历。不同经历可能重叠。',
  folder_list: '已扫描文件夹及张数。ref 对应照片摘要的 folder，仅在本次软件运行期间有效，不返回目录名。',
  photo_query: '按拍摄时间分页查照片摘要。省略 filter 查全库。下一页用 nextOffset。',
  filter_preview: '预览筛选结果的张数、日期跨度和样例。',
  album_list: '按相册编号分页列出名称、张数和日期跨度。',
  album_detail: '查看相册的收录方式和实际成员，包含手动加入，排除手动移出。',
  album_propose: '只提议相册，试算名称和收录范围。不会保存，也不能用于执行。',
  album_create: '新建按条件收录的相册。先试算，经用户确认后再执行，预览五分钟内有效。',
  album_update: '改名或按字段修改相册条件。filterPatch 只替换指定字段。先试算，经用户确认后再执行，预览五分钟内有效。',
}

// 固定回环 IP 和两个请求。使用独立连接，忽略代理环境变量，不跟随重定向，不接受工具提供的 URL。
function local(port: number, post?: { token: string; body: string }) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port, agent: false,
      path: post ? '/api/assistant' : '/health', method: post ? 'POST' : 'GET',
      headers: post ? { Authorization: `Bearer ${post.token}`, 'Content-Type': 'application/json' } : {},
      signal: AbortSignal.timeout(post ? 30000 : 3000),
    }, res => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('error', reject)
      res.on('data', (data: Buffer) => {
        size += data.length
        if (size > MAX_RESULT_BYTES) res.destroy(new Error())
        else chunks.push(data)
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString() }))
    })
    req.on('error', reject)
    req.end(post?.body)
  })
}

const failure = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] })

function factory() {
  const server = new Server({ name: 'photomap', version: pkg.version }, { capabilities: { tools: {} } })
  const tools: Tool[] = (Object.keys(inputs) as ToolName[]).filter(name => allowWrites || !writes.has(name)).map(name => ({
    name, description: descriptions[name],
    inputSchema: z.toJSONSchema(inputs[name], { io: 'input' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: !writes.has(name), openWorldHint: false, destructiveHint: name === 'album_update' },
  }))
  server.setRequestHandler('tools/list', () => ({ tools }))
  // 用 SDK 底层处理器，在返回错误前屏蔽未知字段、参数值、运行目录和后端报错原文。
  server.setRequestHandler('tools/call', async ({ params }) => {
    const call = parseCall({ name: params.name, args: params.arguments ?? {} }, allowWrites)
    if (!call) return failure('工具不可用或参数无效。请核对字段、范围和执行选项。')
    const info = await discover(async (port: number) => {
      const { status, text } = await local(port)
      return { ok: status === 200, body: JSON.parse(text) }
    })
    if (!info.running) return failure('未找到正在运行的 MyPhotoMap。')
    try {
      const { status, text } = await local(info.port, { token: info.token, body: JSON.stringify(call) })
      if (status === 401 || status === 403) return failure('MyPhotoMap 身份验证失败。')
      if (status === 409) return failure('预览已失效或收录范围已变化。请重新试算。')
      if (status === 400 || status === 404) return failure('请核对相册、筛选条件和软件版本。')
      if (status === 200 && JSON.parse(text)?.kind === call.name) return { content: [{ type: 'text', text }] }
    } catch { /* 网络错误不回显，写入结果未知时不自动重试 */ }
    return failure('MyPhotoMap 请求失败。若已执行保存，请先核对相册。')
  })
  return server
}

// SDK 的协议错误也可能带入客户端文本。工具结果和工具清单均受整条消息上限保护。
class BoundedStdio extends StdioServerTransport {
  override start() {
    const receive = this.onmessage
    this.onmessage = message => {
      if ('id' in message && typeof message.id === 'string' && message.id.length > 256) {
        void this.send({ jsonrpc: '2.0', error: { code: -32600, message: '请求编号过长' } }).catch(() => {})
        return
      }
      // SDK 解析 tools/call 的参数字典时会丢弃 __proto__。在这之前拒绝它，防止空参数变成全库查询。
      if ('method' in message && message.method === 'tools/call') {
        const args = message.params?.arguments
        const misplaced = Object.keys(message.params ?? {}).some(k => !['name', 'arguments', '_meta'].includes(k))
        if (misplaced || (args && typeof args === 'object' && Object.hasOwn(args, '__proto__'))) {
          message.params = { ...message.params, arguments: { invalid: true } }
        }
      }
      receive?.(message)
    }
    return super.start()
  }

  override send(message: JSONRPCMessage) {
    if ('error' in message) {
      message = { jsonrpc: '2.0', id: message.id, error: { code: message.error.code, message: 'MCP 请求无效' } }
    }
    if (Buffer.byteLength(JSON.stringify(message)) > 64 * 1024) {
      return super.send({ jsonrpc: '2.0', error: { code: -32600, message: 'MCP 消息过长' } })
    }
    return super.send(message)
  }
}

serveStdio(factory, { transport: new BoundedStdio(process.stdin, process.stdout, { maxBufferSize: 2 * MAX_INPUT_BYTES }) })
