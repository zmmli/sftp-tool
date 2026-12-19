import crypto from 'crypto'
import ssh2 from 'ssh2'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SshTerminalService } from '../src/main/services/sshTerminalService'
import { DEFAULT_SYNC_CONFIG, type ProjectConfig } from '../src/shared/types'

const { Server } = ssh2

async function startMockSshShellServer(expectedUser: string, expectedPass: string) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' }
  })

  const server = new Server({ hostKeys: [privateKey] }, (client) => {
    client.on('authentication', (ctx) => {
      if (
        ctx.method === 'password' &&
        ctx.username === expectedUser &&
        ctx.password === expectedPass
      ) {
        ctx.accept()
      } else {
        ctx.reject(['password'])
      }
    })

    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acceptPty) => {
          acceptPty?.()
        })
        session.on('window-change', () => {
          // accept resize
        })
        session.on('shell', (acceptShell) => {
          const stream = acceptShell()
          stream.write('MOCK-SSH-READY\r\n')
          stream.on('data', (chunk: Buffer) => {
            stream.write(`ECHO:${chunk.toString('utf8')}`)
          })
        })
      })
    })
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })

  const addr = server.address() as { port: number }
  return {
    port: addr.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
  }
}

async function waitFor(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('Timed out waiting for SSH condition')
}

describe('SshTerminalService interactive shell', () => {
  let mockServer: { port: number; close: () => Promise<void> }
  let service: SshTerminalService

  beforeAll(async () => {
    mockServer = await startMockSshShellServer('sshuser', 'sshpass')
    service = new SshTerminalService()
  })

  afterAll(async () => {
    service.disconnectAll()
    await mockServer.close()
  })

  it('connects, streams shell I/O, preserves history, resizes, and disconnects cleanly', async () => {
    const project: ProjectConfig = {
      id: 'proj-ssh-1',
      name: 'SSH Test',
      localPath: process.cwd(),
      remotePath: '/srv/app',
      sftp: {
        host: '127.0.0.1',
        port: mockServer.port,
        username: 'sshuser',
        authType: 'password',
        secret: 'sshpass'
      },
      sync: { ...DEFAULT_SYNC_CONFIG },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }

    let received = ''
    service.on('data', ({ projectId, data }) => {
      if (projectId === project.id) received += data
    })

    const st = await service.connect(project, 100, 30)
    expect(st.state).toBe('connected')

    await waitFor(() => received.includes('MOCK-SSH-READY'))

    service.resize(project.id, 120, 40)
    service.write(project.id, 'whoami\n')
    await waitFor(() => received.includes('ECHO:whoami'))

    const snapshot = service.getStatus(project.id)
    expect(snapshot.state).toBe('connected')
    expect(snapshot.history).toContain('ECHO:whoami')

    service.disconnect(project.id)
    expect(service.getStatus(project.id).state).toBe('disconnected')
  })
})
