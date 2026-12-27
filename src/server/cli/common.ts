import { readLiveFile, requireSettings, type Settings } from '../core/settings';

/** Runs a command, and says what went wrong in plain words. */
export async function command(run: (settings: Settings) => Promise<void>): Promise<void> {
  try {
    readLiveFile();
    await run(requireSettings());
  } catch (err) {
    console.error(`\n${(err as Error).message}`);
    process.exitCode = 1;
  }
}
/** What was typed after the command, without the switches. */
export const words = (): string[] => process.argv.slice(2).filter((a) => !a.startsWith('--'));
export const where = ({ databaseUrl, dataDir }: Settings): string => (databaseUrl ? `the live database at ${new URL(databaseUrl).host}` : dataDir);
