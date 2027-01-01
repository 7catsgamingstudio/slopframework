import { parseArgs } from 'node:util';
import { DB } from './store.js';

/**
 * Runs a game server as a program, with the command line the Go servers have:
 *   node games/<name>/server/main.js --addr 127.0.0.1:8201 --db data/<name>.db --identity http://127.0.0.1:8100
 * (one dash works too). `create` gets a config with the database opened and returns the server.
 * @param {{name: string, port: number, create: (config: import('./server.js').ServerConfig) => import('./server.js').GameServer}} o
 */
export async function runServer({ name, port, create }) {
  const args = process.argv.slice(2).map((a) => a.replace(/^-(?=[a-z]{2})/, '--'));
  const { values } = parseArgs({
    args, options: {
      addr: { type: 'string', default: `127.0.0.1:${port}` },
      db: { type: 'string', default: `data/${name}.db` },
      identity: { type: 'string', default: 'http://127.0.0.1:8100' },
    },
  });
  const db = new DB(/** @type {string} */ (values.db));
  const srv = create({ name, db, identityURL: values.identity });
  // One forgotten await must not end everybody's matches.
  process.on('unhandledRejection', (e) => srv.log.error('unhandled rejection', { err: e }));
  const stop = () => { db.close(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  // cmd/dev holds our stdin open: when it goes away, so do we.
  if (process.env.SLOP_DEV) process.stdin.resume().on('end', stop);
  try { await srv.listen(/** @type {string} */ (values.addr)); } catch (e) { srv.log.error('cannot start', { err: e }); process.exit(1); }
  return srv;
}
