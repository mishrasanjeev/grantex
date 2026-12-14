import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { defaultConfigPath, loadConfig, resolveConfig, saveConfig } from '../config.js';

function resolveApiKeyInput(opts: { key?: string; keyEnv?: string; keyStdin?: boolean }): string {
  if (opts.keyEnv) {
    const val = process.env[opts.keyEnv]?.trim();
    if (!val) throw new Error(`Environment variable ${opts.keyEnv} is not set or empty`);
    return val;
  }
  if (opts.keyStdin) {
    const val = readFileSync(0, 'utf8').trim();
    if (!val) throw new Error('No API key received on stdin');
    return val;
  }
  if (opts.key?.trim()) {
    return opts.key.trim();
  }
  throw new Error('Provide an API key via --key-env <name>, --key-stdin, or --key <api-key>');
}

export function configCommand(): Command {
  const cmd = new Command('config').description('Manage CLI configuration');

  cmd
    .command('set')
    .description('Set the Grantex server URL and API key')
    .requiredOption('--url <url>', 'Auth service base URL (e.g. http://localhost:3000)')
    .option('--key <api-key>', 'Developer API key (prefer --key-env or --key-stdin to avoid shell history)')
    .option('--key-env <name>', 'Read developer API key from an environment variable')
    .option('--key-stdin', 'Read developer API key from stdin')
    .action(async (opts: { url: string; key?: string; keyEnv?: string; keyStdin?: boolean }) => {
      let apiKey: string;
      try {
        apiKey = resolveApiKeyInput(opts);
      } catch (err) {
        console.error(chalk.red('\u2717') + ` ${(err as Error).message}`);
        process.exit(1);
        return;
      }
      const configPath = defaultConfigPath();
      await saveConfig(configPath, { baseUrl: opts.url, apiKey });
      console.log(chalk.green('✓') + ` Config saved to ${configPath}`);
    });

  cmd
    .command('show')
    .description('Print the current configuration')
    .action(async () => {
      const fileConfig = await loadConfig(defaultConfigPath());
      const config = resolveConfig(fileConfig);

      if (!config) {
        console.error(
          chalk.yellow('Not configured.') +
            ' Run: grantex config set --url <url> --key <api-key>',
        );
        process.exit(1);
      }

      console.log(`URL      ${config.baseUrl}`);
      const prefix = config.apiKey.startsWith('gx_test_') ? 'gx_test_' : 'gx_live_';
      console.log(`API key  ${prefix}${'*'.repeat(8)}`);

      if (process.env['GRANTEX_URL'] || process.env['GRANTEX_KEY']) {
        console.log(chalk.dim('(env vars take precedence over config file)'));
      }
    });

  return cmd;
}
