import { Command } from 'commander';
import chalk from 'chalk';
import { requireClient } from '../client.js';
import { printRecord, printTable, isJsonMode } from '../format.js';

export function registryCommand(): Command {
  const cmd = new Command('registry').description('Trust registry operations');

  cmd
    .command('lookup <did>')
    .description('Look up an organization by DID in the trust registry')
    .action(async (did: string) => {
      const client = await requireClient();
      const res = await client.registry.lookupOrg(did);

      if (isJsonMode()) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }

      printRecord({
        organizationDID: res.organizationDID ?? did,
        name: res.name ?? '',
        trustLevel: res.trustLevel ?? '',
        verifiedAt: res.verifiedAt ?? '',
        domains: Array.isArray(res.domains) ? res.domains.join(', ') : '',
      });
    });

  cmd
    .command('orgs')
    .description('List organizations in the public trust registry')
    .option('--query <q>', 'Filter organizations by search query')
    .option('--verified', 'Only include verified organizations')
    .option('--limit <n>', 'Maximum number of organizations to return')
    .action(async (opts: { query?: string; verified?: boolean; limit?: string }) => {
      const client = await requireClient();
      const params: { q?: string; verified?: boolean; limit?: number } = {};
      if (opts.query) params.q = opts.query;
      if (opts.verified) params.verified = true;
      if (opts.limit !== undefined) params.limit = Number(opts.limit);
      const res = await client.registry.listOrgs(params);

      if (isJsonMode()) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }

      printTable(
        res.data.map((org) => ({
          DID: org.did,
          NAME: org.name ?? '—',
          LEVEL: org.verificationLevel,
          AGENTS: String(org.stats?.totalAgents ?? 0),
        })),
        ['DID', 'NAME', 'LEVEL', 'AGENTS'],
        res.data.map((org) => ({ ...org })),
      );
    });

  cmd
    .command('verify-dns <did>')
    .description('Trigger DNS TXT verification for a domain or did:web identifier')
    .action(async (did: string) => {
      const client = await requireClient();
      const res = await client.registry.verifyDns(did);

      if (isJsonMode()) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }

      if (res.verified) {
        console.log(chalk.green('\u2713') + ` DNS verified for ${did}`);
      } else {
        console.log(chalk.yellow('\u25CB') + ` DNS verification pending for ${did}`);
        if (res.instructions) {
          console.log(`  ${String(res.instructions)}`);
        }
      }
    });

  return cmd;
}
