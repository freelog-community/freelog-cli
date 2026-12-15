/** Existing contracts for declaration/validation tests; new signing tests supply an explicit write fixture. */
export async function activeDependencyContracts(params: Record<string, unknown>) {
  if (typeof params.subjectIds !== 'string') throw new Error('Expected explicit contract subjects');
  return {
    ret: 0,
    errCode: 0,
    data: params.subjectIds.split(',').map((subjectId) => ({
      contractId: `contract_${subjectId}`,
      subjectId,
      subjectType: 1,
      licenseeId: params.licenseeId,
      licenseeIdentityType: params.licenseeIdentityType,
      policyId: 'existing_policy',
      status: 0,
      authStatus: 128,
    })),
  };
}
