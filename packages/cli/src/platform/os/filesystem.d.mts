/** Synchronize a containing directory using the existing platform-specific durability contract. */
export function syncDirectory(directory: string): void;
/** Return the executable-mode component used by source identity checks. */
export function executableModeFingerprint(file: string, platform?: NodeJS.Platform): string;
/** Compare an observable working-tree executable bit with Git mode. */
export function matchesGitExecutableMode(file: string, gitMode: string, platform?: NodeJS.Platform): boolean;
