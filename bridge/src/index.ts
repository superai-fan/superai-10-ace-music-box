import { fileURLToPath } from 'node:url'
import { createBridge } from './server.js'

const server = createBridge({
  dataDir: fileURLToPath(new URL('../.data/', import.meta.url)),
  inputRoot: process.env.DEMUCS_INPUT_DIR,
})
server.listen(Number(process.env.PORT ?? 8787), '127.0.0.1', () => console.log('SonicBox bridge listening on loopback'))
process.once('SIGTERM', server.shutdown)
process.once('SIGINT', server.shutdown)
