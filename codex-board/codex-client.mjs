import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'
import { createInterface } from 'node:readline'

const bundledCodex = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
const clientInfo = { name: 'codex-board', title: 'Codex 前端看板', version: '1.0.0' }

const deniedRequests = new Map([
  ['item/commandExecution/requestApproval', { decision: 'decline' }],
  ['item/fileChange/requestApproval', { decision: 'decline' }],
  ['item/permissions/requestApproval', { permissions: {}, scope: 'turn' }],
  ['mcpServer/elicitation/request', { action: 'decline', content: null, _meta: null }],
  ['item/tool/requestUserInput', { answers: {} }],
  ['item/tool/call', { contentItems: [], success: false }],
  ['applyPatchApproval', { decision: 'abort' }],
  ['execCommandApproval', { decision: 'abort' }],
])

function textInput(text) {
  return [{ type: 'text', text, text_elements: [] }]
}

function rpcError(method, error) {
  const detail = typeof error?.message === 'string' ? error.message : '返回了未知错误'
  const failure = new Error(`Codex ${method}：${detail}`)
  failure.code = error?.code
  return failure
}

export class CodexClient extends EventEmitter {
  #child = null
  #lines = null
  #pending = new Map()
  #nextId = 1
  #connecting = null
  #writeScopes = new Map()

  constructor({ cwd, command } = {}) {
    super()
    this.cwd = cwd
    this.command = command || process.env.CODEX_BIN
      || (process.platform === 'darwin' && existsSync(bundledCodex) ? bundledCodex : 'codex')
  }

  connect() {
    if (!this.#connecting) {
      this.#connecting = this.#connect().finally(() => { this.#connecting = null })
    }
    return this.#connecting
  }

  async #connect() {
    if (!this.#child) {
      this.#spawn()
      try {
        await this.#request('initialize', {
          clientInfo,
          capabilities: { experimentalApi: false, requestAttestation: false },
        })
        await this.#write({ method: 'initialized' })
      } catch (error) {
        this.close()
        throw error
      }
    }

    const { account, requiresOpenaiAuth } = await this.#request('account/read', { refreshToken: false })
    if (!account && requiresOpenaiAuth !== false) {
      return { ready: false, message: 'Codex 尚未登录。请先登录 Codex，再重新连接。' }
    }
    return { ready: true, message: '已连接本机 Codex' }
  }

  async startThread({ cwd = this.cwd, write = false, useWorkspaceRoot = false } = {}) {
    if (write) {
      const scope = relative(this.cwd, cwd)
      if ((!scope && !useWorkspaceRoot) || scope === '..' || scope.startsWith('../') || isAbsolute(scope)) {
        throw new Error('前端实现必须限定在已选工作区内')
      }
    }
    const response = await this.#request('thread/start', {
      cwd,
      sandbox: write ? 'workspace-write' : 'read-only',
      approvalPolicy: 'never',
      ephemeral: true,
      config: { 'features.apps': false, mcp_servers: {}, web_search: 'disabled' },
    })
    const threadId = response.thread?.id
    if (!threadId) throw new Error('Codex 未返回 Agent 会话编号')
    if (write) this.#writeScopes.set(threadId, cwd)
    return threadId
  }

  async findSkill(name) {
    const { data } = await this.#request('skills/list', { cwds: [this.cwd], forceReload: true })
    const skills = (data ?? []).flatMap((entry) => entry.skills)
    const enabled = skills.filter((skill) => skill.name === name && skill.enabled === true
      && typeof skill.path === 'string' && isAbsolute(skill.path))
    const skill = enabled.find(({ scope }) => scope === 'user') ?? enabled[0]
    return skill ? { name: skill.name, path: skill.path } : null
  }

  async startTurn(threadId, text, skill = null) {
    const cwd = this.#writeScopes.get(threadId)
    const input = textInput(text)
    if (skill) input.push({ type: 'skill', ...skill })
    const response = await this.#request('turn/start', {
      threadId,
      input,
      ...(cwd ? {
        cwd, approvalPolicy: 'never',
        sandboxPolicy: { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false },
      } : {}),
    })
    const turnId = response.turn?.id
    if (!turnId) throw new Error('Codex 未返回运行编号')
    return turnId
  }

  async steer(threadId, turnId, text) {
    return this.#request('turn/steer', { threadId, expectedTurnId: turnId, input: textInput(text) })
  }

  async interrupt(threadId, turnId) {
    return this.#request('turn/interrupt', { threadId, turnId })
  }

  close() {
    if (this.#child) this.#stop(this.#child, new Error('已关闭 Codex 连接'), false)
  }

  #spawn() {
    const child = spawn(this.command, ['app-server', '--stdio'], {
      cwd: this.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    })
    this.#child = child

    let blocked = false
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => {
      if (/(?:^|\n)Error: (?:Operation not permitted|Permission denied)/i.test(chunk)) blocked = true
    })
    child.stdin.on('error', () => {})
    child.on('error', error => {
      const message = error.code === 'ENOENT'
        ? '没有找到 Codex。请安装 Codex，或设置 CODEX_BIN 指向本机 Codex。'
        : '本机 Codex 启动失败。请检查 Codex 是否能在终端启动。'
      this.#stop(child, new Error(message, { cause: error }))
    })
    child.on('close', code => {
      const message = blocked
        ? 'Codex 无法写入运行所需的本机状态。请从本机终端启动看板。'
        : `本机 Codex 已断开连接（退出代码 ${code ?? '未知'}）`
      this.#stop(child, new Error(message))
    })

    this.#lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    this.#lines.on('line', line => {
      if (this.#child === child) this.#receive(line)
    })
  }

  #stop(child, error, notify = true) {
    if (this.#child !== child) return
    this.#child = null
    this.#writeScopes.clear()
    this.#lines?.close()
    this.#lines = null
    child.stdin.destroy()
    child.kill()
    for (const { reject, timeout } of this.#pending.values()) {
      clearTimeout(timeout)
      reject(error)
    }
    this.#pending.clear()
    if (notify) this.emit('disconnect', error)
  }

  #write(payload) {
    return new Promise((resolve, reject) => {
      if (!this.#child?.stdin.writable) {
        reject(new Error('Codex 当前无可用连接'))
        return
      }
      this.#child.stdin.write(`${JSON.stringify(payload)}\n`, error => {
        if (error) reject(error)
        else resolve()
      })
    })
  }

  #request(method, params) {
    const id = this.#nextId++
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pending.delete(id)
        reject(new Error(`等待 Codex 响应超时（${method}）`))
      }, 30_000)
      this.#pending.set(id, { method, resolve, reject, timeout })
      this.#write({ id, method, params }).catch(error => {
        if (!this.#pending.delete(id)) return
        clearTimeout(timeout)
        reject(error)
      })
    })
  }

  #receive(line) {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (!message || typeof message !== 'object') return

    if (typeof message.method === 'string') {
      if (!Object.hasOwn(message, 'id')) {
        this.emit('notification', { method: message.method, params: message.params ?? {} })
        return
      }
      const result = deniedRequests.get(message.method)
      const reply = result
        ? { id: message.id, result }
        : { id: message.id, error: { code: -32601, message: 'Unsupported server request' } }
      this.#write(reply).catch(() => {})
      return
    }

    const pending = this.#pending.get(message.id)
    if (!pending) return
    this.#pending.delete(message.id)
    clearTimeout(pending.timeout)
    if (message.error) pending.reject(rpcError(pending.method, message.error))
    else pending.resolve(message.result)
  }
}
