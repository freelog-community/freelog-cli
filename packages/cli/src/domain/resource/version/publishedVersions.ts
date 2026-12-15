/** Shared published-version list validation and selection for read/show and description editing. */
import semver from 'semver';
import { CliError } from '../../../core/errors';
import { headlessPrompts } from '../../../core/headlessInteraction';
import type { PromptChannel, PromptPort } from '../../../ports/interaction';
import { assertSuccessfulResponse } from '../../../platform/unwrap';

type PublishedVersion = { version: string; filename?: string };
type Failure = () => CliError;

/** The platform returns data as an array; latest must be one unique published member. */
export function readPublishedVersionList(
  response: unknown,
  latestVersion: string,
  errors: {
    invalid: Failure;
    empty: Failure;
    inconsistent: Failure;
  },
): PublishedVersion[] {
  const invalid = errors.invalid();
  assertSuccessfulResponse(response, invalid.toJSON().code, invalid.message);
  const rows = (response as { data?: unknown }).data;
  if (
    !Array.isArray(rows) ||
    rows.some((row) => !row || typeof row !== 'object' || typeof row.version !== 'string' || !semver.valid(row.version))
  ) {
    throw errors.invalid();
  }
  const versions = rows as PublishedVersion[];
  if (!versions.length) throw errors.empty();
  if (
    !versions.some((row) => row.version === latestVersion) ||
    new Set(versions.map((row) => row.version)).size !== versions.length
  ) {
    throw errors.inconsistent();
  }
  return versions;
}

/** Explicit/noninteractive calls still require membership; menu cancellation never reads details. */
export async function selectPublishedVersion(input: {
  versions: PublishedVersion[];
  latestVersion: string;
  version?: string;
  interactive: boolean;
  output?: PromptChannel;
  prompts?: PromptPort;
  cancelled: Failure;
  missing: Failure;
}): Promise<string> {
  let version = input.version ?? input.latestVersion;
  if (!input.version && input.interactive) {
    const sorted = [...input.versions].sort((a, b) =>
      a.version === input.latestVersion
        ? -1
        : b.version === input.latestVersion
          ? 1
          : semver.rcompare(a.version, b.version),
    );
    try {
      version = await (input.prompts ?? headlessPrompts).selectQuestion(
        '选择已发行版本',
        sorted
          .map((row) => ({
            name: `${row.version}${row.version === input.latestVersion ? '（latest）' : ''}${row.filename ? ` ${row.filename}` : ''}`,
            value: row.version,
          }))
          .concat([{ name: '取消', value: '__cancel__' }]),
        input.output,
      );
    } catch {
      throw input.cancelled();
    }
    if (version === '__cancel__') throw input.cancelled();
  }
  if (!input.versions.some((row) => row.version === version)) throw input.missing();
  return version;
}
