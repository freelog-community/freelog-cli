export {
  buildCreatePresentableBody,
  buildFormDefaults,
  validateExhibitFields,
} from './domain/resource-to-node/form.js';
export {
  defaultExhibitNameFromResourceName,
  exhibitNameInputHasIllegalCharacters,
  normalizeExhibitName,
  normalizeExhibitTitle,
} from './domain/resource-to-node/normalize.js';
export { AuthCliError } from './errors.js';
export type { AuthCliErrorCode } from './errors.js';
export type { HttpClient } from './http/client.js';
export { isAuthEnv, resolveApiBaseUrl } from './http/env.js';
export { AUTH_MODULE_PROTOCOL } from './module/contract.js';
export type {
  AccountScope,
  AuthCommandHost,
  AuthRuntime,
  JournalSnapshot,
  OperationJournal,
} from './module/contract.js';
export { AuthCommandError } from './module/error.js';
export type { AuthFailureCategory } from './module/error.js';
export { registerAuthCommands } from './module/register.js';
export { createAuthSession } from './session.js';
export type { AuthSession, CreateAuthSessionInternalOptions } from './session.js';
export {
  AUTH_SCENES,
  type AuthEnv,
  type AuthScene,
  type CreateAuthSessionOptions,
  type CreatePresentableBody,
  type ResourceInfo,
  type ResourcePolicy,
  type ResourceToNodeParams,
  type ResourceToNodeResult,
  type SceneRunParams,
  type SceneRunResult,
} from './types.js';
export type { AuthPrompts, PromptChoice } from './ui/prompts.js';
