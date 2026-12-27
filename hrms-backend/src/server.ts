import { createApp } from './app';
import { startWatchdog } from './lib/monitor';
import { env } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';

const server = createApp().listen(env.PORT, () => { logger.info({ port: env.PORT }, 'HRMS API listening'); startWatchdog(); });
server.requestTimeout = 30_000;
server.headersTimeout = 35_000;

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close(async () => { await prisma.$disconnect(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
