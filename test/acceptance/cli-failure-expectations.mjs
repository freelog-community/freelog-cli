/**
 * Independent acceptance expectations for ARCHITECTURE/14, not an import of the CLI classifier.
 * Only this iteration’s agreed error-code semantics used by the fixed models are registered here; unfamiliar codes remain other/1.
 * Business models still own exact messages, requests, filesystem bytes and recovery observations.
 */
const categories = {
  // Input/authorization rules exercised by the fixed parser, management and parameter models.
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
    'ENV_INVALID',
    'TYPE_CODE_REQUIRED',
    'IDENTITY_RESOURCE_REQUIRED',
    'FORM_NEED_YES',
    'ONLINE_NO_VERSION',
    'ONLINE_NO_POLICY',
  ],
  auth: ['AUTH_REQUIRED', 'AUTH_INVALID', 'RESOURCE_NOT_OWNER', 'RECOVER_NOT_OWNER', 'COLLECTION_NOT_OWNER'],
  not_found: ['RESOURCE_NOT_FOUND', 'TYPE_NOT_FOUND', 'VERSION_NOT_FOUND', 'COLLECTION_ITEM_NOT_FOUND'],
  rejected: ['SUBMIT_FAILED', 'RESOURCE_FROZEN', 'COLLECTION_FROZEN', 'COLLECTION_ITEM_ADD_PARTIAL'],
  // Each code below belongs to an actual uncertain-write/verification case, not an UNKNOWN suffix rule.
  result_unknown: [
    'SUBMIT_RESULT_UNKNOWN',
    'UPDATE_RESULT_UNKNOWN',
    'UPDATE_VERIFY_FAILED',
    'SHELF_VERIFY_FAILED',
    'COLLECTION_CREATE_RESULT_UNKNOWN',
    'COLLECTION_ITEM_RESULT_UNKNOWN',
    'COLLECTION_LISTING_VERIFY_FAILED',
    'COLLECTION_PUBLISH_PENDING',
    'COLLECTION_PUBLISH_RESULT_UNKNOWN',
    'COLLECTION_RULES_VERIFY_FAILED',
  ],
  processing: ['REMOTE_OPERATION_LOCAL_SYNC_PENDING'],
  cancelled: [
    'CANCELLED',
    'FORM_CANCELLED',
    'COLLECTION_ITEM_SELECTION_CANCELLED',
    'COLLECTION_SELECTION_CANCELLED',
    'COLLECTION_READ_CANCELLED',
  ],
};
const outcomes = {
  input: ['error', 2],
  auth: ['error', 3],
  not_found: ['error', 4],
  rejected: ['error', 5],
  result_unknown: ['unknown', 6],
  processing: ['pending', 7],
  cancelled: ['cancelled', 8],
  other: ['error', 1],
};
const lookup = new Map();
for (const [category, codes] of Object.entries(categories)) {
  for (const code of codes) {
    if (lookup.has(code)) throw new Error('Duplicate independent failure expectation.');
    lookup.set(code, category);
  }
}

/** The caller supplies its independently fixed business message; do not derive it from actual output. */
export function expectedCliError(code, message) {
  const category = lookup.get(code) ?? 'other';
  return { code, message, category, outcome: outcomes[category][0] };
}

/** Process expectation, not the acceptance producer's own PASS/FAIL/BLOCKED exit status. */
export function expectedCliExit(code) {
  return outcomes[lookup.get(code) ?? 'other'][1];
}

/** Parser messages are fixed product wording, never copied from a live framework diagnostic. */
export function expectedParserError(commanderCode) {
  const known = {
    'commander.missingArgument': ['CLI_ARGUMENT_MISSING', '缺少必填位置参数，请使用 --help 查看命令用法'],
    'commander.optionMissingArgument': ['CLI_OPTION_VALUE_MISSING', '选项缺少必填值，请使用 --help 查看参数说明'],
    'commander.missingMandatoryOptionValue': ['CLI_OPTION_REQUIRED', '缺少必填选项，请使用 --help 查看参数说明'],
    'commander.unknownOption': ['CLI_UNKNOWN_OPTION', '存在不支持的选项，请使用 --help 查看当前命令支持的参数'],
    'commander.unknownCommand': ['CLI_UNKNOWN_COMMAND', '命令不存在，请使用 --help 查看可用命令'],
    'commander.invalidArgument': ['CLI_ARGUMENT_INVALID', '参数值无效，请使用 --help 查看允许的值'],
    'commander.excessArguments': ['CLI_ARGUMENTS_EXCESS', '位置参数过多，请使用 --help 查看命令用法'],
    'commander.conflictingOption': ['CLI_OPTION_CONFLICT', '参数不能同时使用，请使用 --help 查看参数说明'],
  };
  const [code, message] = known[commanderCode] ?? ['CLI_PARSE_ERROR', '参数解析失败，请使用 --help 查看命令用法'];
  return expectedCliError(code, message);
}
