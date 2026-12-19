// Owned local test fixture used only while validating the installed plugin.
import { startFixtureServers } from '../tests/fixture-server.mjs'

const servers = await startFixtureServers({ aPort: 4173, bPort: 4174 })
console.log(JSON.stringify({ aOrigin: servers.aOrigin, bOrigin: servers.bOrigin, ready: true }))
const stop = async () => {
  await servers.close().catch(() => {})
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
await new Promise(() => {})
