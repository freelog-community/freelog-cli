import type { AuthFailureCategory } from '@freelog-cli/auth-cli';

/** Public failure semantics only. Domains still own write phases, journals and recovery. */
export type FailureCategory = AuthFailureCategory;
export type FailureOutcome = 'error' | 'unknown' | 'pending' | 'cancelled';
export type FailureMetadata = { category: FailureCategory; outcome: FailureOutcome; exitCode: number };

const semantics: Record<FailureCategory, FailureMetadata> = {
  other: { category: 'other', outcome: 'error', exitCode: 1 },
  input: { category: 'input', outcome: 'error', exitCode: 2 },
  auth: { category: 'auth', outcome: 'error', exitCode: 3 },
  not_found: { category: 'not_found', outcome: 'error', exitCode: 4 },
  rejected: { category: 'rejected', outcome: 'error', exitCode: 5 },
  result_unknown: { category: 'result_unknown', outcome: 'unknown', exitCode: 6 },
  processing: { category: 'processing', outcome: 'pending', exitCode: 7 },
  cancelled: { category: 'cancelled', outcome: 'cancelled', exitCode: 8 },
};

/** Explicit registration avoids treating unknown attributes or invalid backend DTOs as uncertain writes/input. */
const codes: Partial<Record<FailureCategory, readonly string[]>> = {
  input: [
    'CLI_ARGUMENT_MISSING',
    'CLI_OPTION_VALUE_MISSING',
    'CLI_OPTION_REQUIRED',
    'CLI_UNKNOWN_OPTION',
    'CLI_UNKNOWN_COMMAND',
    'CLI_ARGUMENT_INVALID',
    'CLI_ARGUMENTS_EXCESS',
    'CLI_OPTION_CONFLICT',
    'CLI_PARSE_ERROR',
    'AUTH_ENV_UNSUPPORTED',
    'ENV_INVALID',
    'NODE_VERSION_UNSUPPORTED',
    'LOGIN_PHONE_INVALID',
    'LOGIN_EMAIL_INVALID',
    'TYPE_CODE_REQUIRED',
    'NODE_RESOURCE_SELECTOR_UNSUPPORTED',
    'NODE_PAGE_INVALID',
    'EXHIBIT_RESOURCE_SELECTOR_UNSUPPORTED',
    'RESOURCE_INFO_TARGET_CONFLICT',
    'RESOURCE_INFO_TARGET_REQUIRED',
    'UPDATE_TITLE_REQUIRED',
    'UPDATE_TITLE_LONG',
    'IDENTITY_RESOURCE_REQUIRED',
    'RESOURCE_SELECTOR_INVALID',
    'RESOURCE_SELECTOR_EMPTY',
    'IDENTITY_CONFLICT',
    'DRAFT_DESTRUCTIVE_NEED_YES',
    'FORM_NEED_YES',
    'ARTIFACT_SOURCE_CONFLICT',
    'VERSION_REQUIRED',
    'VERSION_INVALID',
    'VERSION_BUMP_INVALID',
    'ONLINE_NO_VERSION',
    'ONLINE_NO_POLICY',
    'RESOURCE_VISIBILITY_INVALID',
    'COLLECTION_ONLINE_NO_VERSION',
    'COLLECTION_ONLINE_NO_POLICY',
    'COLLECTION_ITEM_RECOVERY_ID_REQUIRED',
  ],
  auth: [
    'AUTH_REQUIRED',
    'AUTH_INVALID',
    'AUTH_CREDENTIAL_INVALID',
    'AUTH_CREDENTIAL_MISSING',
    'AUTH_ENV_MISMATCH',
    'AUTH_LEGACY_RELOGIN',
    'PLATFORM_UNAUTHORIZED',
    'PLATFORM_FORBIDDEN',
    'LOGIN_ACCOUNT_NOT_FOUND',
    'RESOURCE_NOT_OWNER',
    'RESOURCE_INFO_NOT_OWNER',
    'BIND_NOT_OWNER',
    'RECOVER_NOT_OWNER',
    'COLLECTION_NOT_OWNER',
    'DEP_CURRENT_NOT_OWNER',
    'EXHIBIT_AUTH_REQUIRED',
    'EXHIBIT_THEME_AUTH_REQUIRED',
  ],
  not_found: [
    'RESOURCE_NOT_FOUND',
    'SHELF_OPERATION_NOT_FOUND',
    'COLLECTION_NOT_FOUND',
    'VERSION_NOT_FOUND',
    'IDENTITY_NOT_FOUND',
    'IDENTITY_RESOURCE_NOT_FOUND',
    'TYPE_NOT_FOUND',
    'TEMPLATE_NOT_FOUND',
    'POLICY_NOT_FOUND',
    'STORAGE_FILE_NOT_FOUND',
    'DEP_NOT_FOUND',
    'OPTION_NOT_FOUND',
    'ATTR_NOT_FOUND',
    'COLLECTION_ITEM_NOT_FOUND',
  ],
  rejected: [
    'PLATFORM_REQUEST_REJECTED',
    'CREATE_REJECTED',
    'SUBMIT_FAILED',
    'UPDATE_FAILED',
    'DESCRIPTION_FAILED',
    'RESOURCE_FROZEN',
    'DEP_CURRENT_RESOURCE_FROZEN',
    'COLLECTION_FROZEN',
    'COLLECTION_POLICY_FROZEN',
    'NODE_CREATE_REJECTED',
    'NODE_DELETE_REJECTED',
    'NODE_WRITE_REJECTED',
    'NODE_ACCESS_REJECTED',
    'COLLECTION_CREATE_REJECTED',
    'COLLECTION_PUBLISH_REJECTED',
    'COLLECTION_ITEM_AUTH_REJECTED',
    'COLLECTION_ITEM_WRITE_REJECTED',
    'COLLECTION_LISTING_WRITE_REJECTED',
    'COLLECTION_RULES_WRITE_REJECTED',
    'COLLECTION_ITEM_ADD_PARTIAL',
    'EXHIBIT_AUTHORIZATION_REJECTED',
  ],
  result_unknown: [
    'CREATE_RESULT_UNKNOWN',
    'SUBMIT_RESULT_UNKNOWN',
    'SUBMIT_VERIFY_FAILED',
    'UPDATE_RESULT_UNKNOWN',
    'UPDATE_VERIFY_FAILED',
    'DESCRIPTION_RESULT_UNKNOWN',
    'DESCRIPTION_VERIFY_FAILED',
    'SHELF_RESULT_UNKNOWN',
    'SHELF_VERIFY_FAILED',
    'COLLECTION_CREATE_RESULT_UNKNOWN',
    'COLLECTION_ITEM_AUTH_UNKNOWN',
    'COLLECTION_ITEM_RESULT_UNKNOWN',
    'COLLECTION_LISTING_VERIFY_FAILED',
    'COLLECTION_POLICY_SET_VERIFY_FAILED',
    'COLLECTION_PUBLISH_PENDING',
    'COLLECTION_PUBLISH_RESULT_UNKNOWN',
    'COLLECTION_PUBLISH_VERIFY_FAILED',
    'COLLECTION_RULES_VERIFY_FAILED',
    'COLLECTION_SHELF_VERIFY_FAILED',
    'POLICY_CREATE_RESULT_UNKNOWN',
    'POLICY_SET_VERIFY_FAILED',
    'NODE_ACCESS_UNKNOWN',
    'NODE_CREATE_UNKNOWN',
    'NODE_DELETE_UNKNOWN',
    'NODE_THEME_UNKNOWN',
    'NODE_WRITE_UNKNOWN',
    'EXHIBIT_COLLECTION_CREATE_UNKNOWN',
    'EXHIBIT_COLLECTION_WRITE_UNKNOWN',
    'EXHIBIT_WRITE_UNKNOWN',
    'CONTRACT_SIGN_RESULT_UNKNOWN',
    'STORAGE_WRITE_UNKNOWN',
    'PENDING_OPERATION_EXISTS',
    'REMOTE_OPERATION_PENDING',
    'STORAGE_PENDING',
  ],
  processing: ['REMOTE_OPERATION_LOCAL_SYNC_PENDING'],
  cancelled: [
    'CANCELLED',
    'FORM_CANCELLED',
    'RESOURCE_SELECTION_CANCELLED',
    'CREATE_CANCELLED',
    'DESCRIPTION_CANCELLED',
    'SHOW_CANCELLED',
    'COLLECTION_ITEM_SELECTION_CANCELLED',
    'COLLECTION_SELECTION_CANCELLED',
    'COLLECTION_READ_CANCELLED',
  ],
};

/** 已登记码优先；新模块码仅接受受控错误的合法类别，非法值不能索引原型属性。 */
export function failureMetadata(code?: string, moduleCategory?: unknown): FailureMetadata {
  for (const [category, values] of Object.entries(codes)) {
    if (code && values.includes(code)) return semantics[category as FailureCategory];
  }
  return typeof moduleCategory === 'string' && Object.hasOwn(semantics, moduleCategory)
    ? semantics[moduleCategory as FailureCategory]
    : semantics.other;
}

/** One unresolved write dominates a batch; exit numbers do not themselves define priority. */
export function aggregateFailureMetadata(errorCodes: readonly (string | undefined)[]): FailureMetadata {
  const priorities: FailureCategory[] = [
    'result_unknown',
    'processing',
    'auth',
    'not_found',
    'rejected',
    'input',
    'cancelled',
    'other',
  ];
  const present = new Set(errorCodes.map((code) => failureMetadata(code).category));
  return semantics[priorities.find((category) => present.has(category)) ?? 'other'];
}

/** Scan raw flags only for bootstrap fallback. Normal parsing uses registered Option value consumption. */
export function hasJsonFlag(argv: readonly string[]): boolean {
  const end = argv.indexOf('--');
  return argv.slice(0, end < 0 ? undefined : end).includes('--json');
}
